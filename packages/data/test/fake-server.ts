import { SyncError, type PullAfter, type ServerRow, type SyncTransport } from "../src/sync/index.js";

/**
 * In-memory stand-in for the Supabase tables, with the same rules as the real
 * database trigger: the server sets updated_at and counts versions.
 */
export class FakeServer {
  tables = new Map<string, Map<string, ServerRow>>();
  private tick = Date.parse("2026-12-19T00:00:00Z");
  /** Several rows can share one timestamp, like rows written in one transaction. */
  freezeClock = false;
  rules: ((table: string, row: Record<string, unknown>) => string | null)[] = [];

  private t(name: string) {
    if (!this.tables.has(name)) this.tables.set(name, new Map());
    return this.tables.get(name)!;
  }
  private stamp() {
    if (!this.freezeClock) this.tick += 1;
    return new Date(this.tick).toISOString().replace("Z", "000+00:00"); // microseconds, like Postgres
  }
  private check(table: string, row: Record<string, unknown>) {
    for (const r of this.rules) {
      const msg = r(table, row);
      if (msg) throw new SyncError(msg, true, "23514");
    }
  }
  rows(table: string) {
    return [...this.t(table).values()];
  }

  transport(opts: { offline?: () => boolean; loseInsertAnswer?: () => boolean } = {}): SyncTransport {
    const net = () => {
      if (opts.offline?.()) throw new SyncError("You're offline.", false);
    };
    return {
      pull: async (table: string, after: PullAfter, limit: number) => {
        net();
        const key = (r: ServerRow) => `${r.updated_at}|${r.id}`;
        const from = after.ts == null ? null : `${after.ts}|${after.id}`;
        return this.rows(table)
          .filter((r) => from == null || key(r) > from)
          .sort((a, b) => (key(a) < key(b) ? -1 : 1))
          .slice(0, limit)
          .map((r) => structuredClone(r));
      },
      insert: async (table, row) => {
        net();
        if (this.t(table).has(row.id as string)) return null;
        this.check(table, row);
        const stored = { ...structuredClone(row), user_id: "me", version: 1, updated_at: this.stamp() } as unknown as ServerRow;
        this.t(table).set(stored.id, stored);
        if (opts.loseInsertAnswer?.()) throw new SyncError("Connection lost.", false);
        return structuredClone(stored);
      },
      update: async (table, id, base, row) => {
        net();
        const cur = this.t(table).get(id);
        if (!cur || cur.version !== base) return null;
        const next = { ...cur, ...structuredClone(row), id, user_id: cur.user_id, created_at: cur.created_at, version: cur.version + 1, updated_at: this.stamp() } as ServerRow;
        this.check(table, next);
        this.t(table).set(id, next);
        return structuredClone(next);
      },
      get: async (table, id) => {
        net();
        const r = this.t(table).get(id);
        return r ? structuredClone(r) : null;
      },
    };
  }
}
