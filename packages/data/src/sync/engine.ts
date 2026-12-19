/**
 * Cross-device sync (Phase 8).
 *
 * Local-first: every change is saved on the device and queued in the outbox.
 * A sync pass pulls what changed on the server since last time, merges it with
 * anything still waiting here, then pushes the outbox. The server keeps a
 * version per row; a push only succeeds against the version this device last
 * saw, so two devices can never silently overwrite each other: on a mismatch
 * the row is merged field by field (see merge3) and pushed again.
 */
import { newId } from "@horizon/core";
import type { ConflictRow, HorizonDB, OutboxEntry, SyncStateRow } from "../db.js";
import { SERVER_TABLE, SYNC_TABLES, fromServer, merge3, naturalKey, toServer, type LocalRow, type ServerRow, type SyncedTable } from "./mapping.js";

export class SyncError extends Error {
  constructor(message: string, readonly permanent: boolean, readonly code?: string) {
    super(message);
  }
}

/** What the engine needs from a server. The Supabase transport and the test fake both implement it. */
export interface SyncTransport {
  /** Rows of `table` after the given (updated_at, id) position, ordered by updated_at then id. ts null = from the start. */
  pull(table: string, after: PullAfter, limit: number): Promise<ServerRow[]>;
  /** Insert; returns the stored row, or null if a row with that id already exists. */
  insert(table: string, row: Record<string, unknown>): Promise<ServerRow | null>;
  /** Update only if the server still has `baseVersion`; returns the stored row, or null on a mismatch. */
  update(table: string, id: string, baseVersion: number, row: Record<string, unknown>): Promise<ServerRow | null>;
  get(table: string, id: string): Promise<ServerRow | null>;
}

export interface PullAfter { ts: string | null; id: string }

export interface SyncResult {
  pulled: number;
  pushed: number;
  merged: number;
  conflicts: number;
  failed: number;
}

export interface SyncFailure { table: string; rowId: string; message: string; at: number }

const PAGE = 500;
/** Re-read this much before the cursor, in case a slow transaction committed late. */
const OVERLAP_MS = 60_000;
const isSynced = (t: string): t is SyncedTable => (SYNC_TABLES as readonly string[]).includes(t);
const skey = (t: string, id: string) => `${t}:${id}`;

export class SyncEngine {
  private running: Promise<SyncResult> | null = null;

  constructor(readonly db: HorizonDB, private readonly transport: SyncTransport, private readonly opts: { now: () => number } = { now: Date.now }) {}

  /** One full pass. Calls made while a pass is running share it. */
  sync(): Promise<SyncResult> {
    if (!this.running) this.running = this.pass().finally(() => (this.running = null));
    return this.running;
  }

  private async pass(): Promise<SyncResult> {
    const r: SyncResult = { pulled: 0, pushed: 0, merged: 0, conflicts: 0, failed: 0 };
    try {
      await this.pull(r);
      await this.push(r);
      await this.db.meta.put({ key: "sync.lastAt", value: this.opts.now() });
      await this.db.meta.delete("sync.lastError");
    } catch (e) {
      await this.db.meta.put({ key: "sync.lastError", value: e instanceof Error ? e.message : String(e) });
      throw e;
    }
    return r;
  }

  // ---------- pull ----------

  async pull(r: SyncResult = { pulled: 0, pushed: 0, merged: 0, conflicts: 0, failed: 0 }): Promise<SyncResult> {
    for (const t of SYNC_TABLES) {
      const ckey = `sync.cursor.${t}`;
      const cursor = ((await this.db.meta.get(ckey))?.value as string | undefined) ?? null;
      // Start a little before the cursor, then page by (updated_at, id) so nothing is skipped or read twice in this pass.
      let after: PullAfter = { ts: cursor ? new Date(Date.parse(cursor) - OVERLAP_MS).toISOString() : null, id: "" };
      let newest = cursor;
      for (;;) {
        const rows = await this.transport.pull(SERVER_TABLE[t], after, PAGE);
        for (const row of rows) await this.applyRemote(t, row, r);
        const last = rows[rows.length - 1];
        if (last) {
          after = { ts: last.updated_at, id: last.id };
          if (!newest || Date.parse(last.updated_at) > Date.parse(newest)) newest = last.updated_at;
        }
        if (rows.length < PAGE) break;
      }
      if (newest) await this.db.meta.put({ key: ckey, value: newest });
      await this.dedupe(t);
    }
    return r;
  }

  /** Apply one server row. Returns false if this device already had it. */
  private async applyRemote(t: SyncedTable, row: ServerRow, r: SyncResult): Promise<boolean> {
    const key = skey(t, row.id);
    const st = await this.db.syncState.get(key);
    if (st && st.serverVersion >= row.version) return false;
    const remote = fromServer(t, row);
    const table = this.db.table(t);
    await this.db.transaction("rw", [table, this.db.syncState, this.db.outbox, this.db.conflicts], async () => {
      const local = (await table.get(row.id)) as LocalRow | undefined;
      const pending = await this.db.outbox.where("rowId").equals(row.id).filter((o) => o.table === t).toArray();
      if (!local || pending.length === 0) {
        await table.put(remote);
      } else {
        const m = merge3(t, (st?.base as LocalRow | undefined) ?? null, local, remote);
        await table.put(m.row);
        r.merged++;
        await this.recordConflicts(t, m.row, m.conflicts);
        r.conflicts += m.conflicts.length;
        // Nothing of ours left to send? Then the queued change is done.
        if (sameContent(m.row, remote)) await this.db.outbox.bulkDelete(pending.map((p) => p.seq!));
      }
      await this.db.syncState.put({ key, serverVersion: row.version, base: remote });
    });
    r.pulled++;
    return true;
  }

  // ---------- push ----------

  async push(r: SyncResult = { pulled: 0, pushed: 0, merged: 0, conflicts: 0, failed: 0 }): Promise<SyncResult> {
    const entries = await this.db.outbox.orderBy("seq").toArray();
    // Latest entry per row, grouped in table order (parents first).
    const byRow = new Map<string, OutboxEntry[]>();
    for (const e of entries) {
      if (!isSynced(e.table)) continue;
      const k = skey(e.table, e.rowId);
      byRow.set(k, [...(byRow.get(k) ?? []), e]);
    }
    const order = [...byRow.values()].sort((a, b) => SYNC_TABLES.indexOf(a[0]!.table as SyncedTable) - SYNC_TABLES.indexOf(b[0]!.table as SyncedTable));
    // Repeating blocks before their one-off exceptions.
    const rows = await Promise.all(order.map(async (es) => ({ es, row: (await this.db.table(es[0]!.table).get(es[0]!.rowId)) as LocalRow | undefined })));
    rows.sort((a, b) => {
      const ta = SYNC_TABLES.indexOf(a.es[0]!.table as SyncedTable), tb = SYNC_TABLES.indexOf(b.es[0]!.table as SyncedTable);
      if (ta !== tb) return ta - tb;
      return (a.row?.seriesId ? 1 : 0) - (b.row?.seriesId ? 1 : 0);
    });

    for (const { es, row: initial } of rows) {
      const t = es[0]!.table as SyncedTable;
      const done = () => this.db.outbox.bulkDelete(es.map((e) => e.seq!));
      if (!initial) { await done(); continue; }
      try {
        await this.pushRow(t, initial, r);
        await done();
        r.pushed++;
      } catch (e) {
        if (e instanceof SyncError && e.permanent) {
          // This change can't ever be accepted as is (for example, it breaks a rule on the server). Park it and carry on.
          await this.addFailure({ table: t, rowId: initial.id, message: e.message, at: this.opts.now() });
          await done();
          r.failed++;
        } else throw e; // offline or server trouble: keep the queue and try again later
      }
    }
    // Anything left over from tables that don't sync (none today) is dropped so the queue can't grow forever.
    for (const e of entries) if (!isSynced(e.table)) await this.db.outbox.delete(e.seq!);
    return r;
  }

  private async pushRow(t: SyncedTable, start: LocalRow, r: SyncResult): Promise<void> {
    const server = SERVER_TABLE[t];
    let local = start;
    for (let attempt = 0; attempt < 4; attempt++) {
      const st = await this.db.syncState.get(skey(t, local.id));
      let stored: ServerRow | null;
      if (!st) {
        stored = await this.transport.insert(server, toServer(t, local));
        if (!stored) {
          // Already there (an earlier push whose answer got lost, or a restore): merge with it.
          const remote = await this.transport.get(server, local.id);
          if (!remote) throw new SyncError("The server refused this item.", true);
          local = await this.mergeInto(t, null, local, remote, r);
          continue;
        }
      } else {
        stored = await this.transport.update(server, local.id, st.serverVersion, toServer(t, local));
        if (!stored) {
          const remote = await this.transport.get(server, local.id);
          if (!remote) {
            // Gone from the server: send it again as new.
            await this.db.syncState.delete(skey(t, local.id));
            continue;
          }
          local = await this.mergeInto(t, st.base as LocalRow, local, remote, r);
          continue;
        }
      }
      const base = fromServer(t, stored);
      await this.db.transaction("rw", [this.db.table(t), this.db.syncState], async () => {
        // Keep any edit made on this device while the push was in flight.
        const now = (await this.db.table(t).get(local.id)) as LocalRow | undefined;
        if (now && now.updatedAt <= local.updatedAt) await this.db.table(t).put({ ...now, version: stored!.version });
        await this.db.syncState.put({ key: skey(t, local.id), serverVersion: stored!.version, base });
      });
      return;
    }
    throw new SyncError("This item kept changing on another device; it will be tried again.", false);
  }

  private async mergeInto(t: SyncedTable, base: LocalRow | null, local: LocalRow, remoteRow: ServerRow, r: SyncResult): Promise<LocalRow> {
    const remote = fromServer(t, remoteRow);
    const m = merge3(t, base, local, remote);
    await this.db.transaction("rw", [this.db.table(t), this.db.syncState, this.db.conflicts], async () => {
      await this.db.table(t).put(m.row);
      await this.db.syncState.put({ key: skey(t, local.id), serverVersion: remoteRow.version, base: remote });
      await this.recordConflicts(t, m.row, m.conflicts);
    });
    r.merged++;
    r.conflicts += m.conflicts.length;
    return m.row;
  }

  // ---------- duplicates made on two devices while offline ----------

  private async dedupe(t: SyncedTable): Promise<void> {
    const table = this.db.table(t);
    const all = (await table.toArray()) as LocalRow[];
    const groups = new Map<string, LocalRow[]>();
    for (const row of all) {
      const k = naturalKey(t, row);
      if (k) groups.set(k, [...(groups.get(k) ?? []), row]);
    }
    for (const rows of groups.values()) {
      if (rows.length < 2) continue;
      const known = await Promise.all(rows.map((x) => this.db.syncState.get(skey(t, x.id))));
      // Keep a row the server already has (the oldest one, so every device picks the same), newest values win.
      const order = rows.map((row, i) => ({ row, known: !!known[i] })).sort((a, b) => Number(b.known) - Number(a.known) || ((a.row.createdAt as number) ?? 0) - ((b.row.createdAt as number) ?? 0) || (a.row.id < b.row.id ? -1 : 1));
      const keep = order[0]!;
      const newest = rows.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
      const now = this.opts.now();
      await this.db.transaction("rw", [table, this.db.outbox, this.db.syncState, this.db.tasks, this.db.blocks, this.db.routineActivities], async () => {
        if (newest.id !== keep.row.id) {
          const { id: _i, createdAt: _c, version: _v, ...vals } = newest;
          await table.put({ ...keep.row, ...vals, updatedAt: now });
          await this.db.outbox.add({ table: t, rowId: keep.row.id, version: keep.row.version, at: now });
        }
        for (const { row, known: k } of order.slice(1)) {
          if (t === "categories") await this.remapCategory(row.id, keep.row.id, now);
          if (k) {
            await table.put({ ...row, deletedAt: now, updatedAt: now });
            await this.db.outbox.add({ table: t, rowId: row.id, version: row.version, at: now });
          } else {
            // Never reached the server: just drop it here.
            await table.delete(row.id);
            await this.db.outbox.where("rowId").equals(row.id).delete();
          }
        }
      });
    }
  }

  private async remapCategory(from: string, to: string, now: number) {
    for (const name of ["tasks", "blocks", "routineActivities"] as const) {
      const rows = ((await this.db.table(name).toArray()) as LocalRow[]).filter((x) => x.categoryId === from);
      for (const row of rows) {
        await this.db.table(name).put({ ...row, categoryId: to, updatedAt: now });
        await this.db.outbox.add({ table: name, rowId: row.id, version: row.version, at: now });
      }
    }
  }

  // ---------- conflicts and failures ----------

  private async recordConflicts(t: SyncedTable, row: LocalRow, cs: { field: string; kept: unknown; other: unknown }[]) {
    for (const c of cs) {
      const conflict: ConflictRow = { id: newId(), at: this.opts.now(), table: t, rowId: row.id, field: c.field, title: String(row.title ?? row.name ?? ""), kept: c.kept, other: c.other, resolved: false };
      await this.db.conflicts.put(conflict);
    }
  }

  async conflicts(): Promise<ConflictRow[]> {
    return (await this.db.conflicts.orderBy("at").reverse().toArray()).filter((c) => !c.resolved);
  }

  async failures(): Promise<SyncFailure[]> {
    return ((await this.db.meta.get("sync.failures"))?.value as SyncFailure[] | undefined) ?? [];
  }

  private async addFailure(f: SyncFailure) {
    const list = await this.failures();
    await this.db.meta.put({ key: "sync.failures", value: [...list.filter((x) => !(x.table === f.table && x.rowId === f.rowId)), f].slice(-50) });
  }

  async clearFailures() {
    await this.db.meta.delete("sync.failures");
  }

  /** Forget the server state (on sign-out). Local data and queued changes stay. */
  async reset() {
    await this.db.syncState.clear();
    const metas = await this.db.meta.toArray();
    await this.db.meta.bulkDelete(metas.filter((m) => m.key.startsWith("sync.")).map((m) => m.key));
  }
}

function sameContent(a: LocalRow, b: LocalRow): boolean {
  const strip = ({ version: _v, updatedAt: _u, deviceId: _d, ...rest }: LocalRow) => rest;
  return JSON.stringify(sortKeys(strip(a))) === JSON.stringify(sortKeys(strip(b)));
}
function sortKeys(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)));
}

export type { SyncStateRow };
