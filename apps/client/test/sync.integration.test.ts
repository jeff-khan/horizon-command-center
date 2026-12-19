/**
 * Runs the real Supabase client and sync engine against a real PostgREST +
 * PostgreSQL with Horizon's migrations applied (see docs/sync-setup.md,
 * "Testing sync locally"). Skipped unless HZ_PGRST_URL and HZ_JWT_SECRET are set.
 */
import "fake-indexeddb/auto";
import crypto from "node:crypto";
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { HorizonDB, Store, SyncEngine } from "@horizon/data";
import { supabaseTransport } from "../src/lib/sync.js";

const PGRST = process.env.HZ_PGRST_URL;
const SECRET = process.env.HZ_JWT_SECRET;
const ME = "44444444-4444-4444-4444-444444444444";
const OTHER = "55555555-5555-5555-5555-555555555555";

const b64 = (o: object | Buffer) => Buffer.from(o instanceof Buffer ? o : JSON.stringify(o)).toString("base64url");
function jwt(claims: object) {
  const head = b64({ alg: "HS256", typ: "JWT" }), body = b64({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 });
  return `${head}.${body}.${b64(crypto.createHmac("sha256", SECRET!).update(`${head}.${body}`).digest())}`;
}

describe.skipIf(!PGRST || !SECRET)("sync through the Supabase client and real PostgREST", () => {
  let proxy: http.Server;
  let base = "";
  beforeAll(async () => {
    // Supabase serves PostgREST under /rest/v1.
    proxy = http.createServer((req, res) => {
      const u = new URL(PGRST!);
      const p = http.request({ host: u.hostname, port: u.port, path: req.url!.replace(/^\/rest\/v1/, ""), method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
      req.pipe(p);
    });
    await new Promise<void>((ok) => proxy.listen(0, ok));
    base = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  });
  afterAll(() => proxy?.close());

  let n = 0;
  const device = (user: string) => {
    const sb = createClient(base, jwt({ role: "anon" }), { accessToken: async () => jwt({ role: "authenticated", sub: user }) });
    const db = new HorizonDB(`it-${Date.now()}-${++n}`);
    const store = new Store(db, { now: () => Date.now(), timeZone: () => "Asia/Dhaka" });
    return { sb, db, store, engine: new SyncEngine(db, supabaseTransport(sb)) };
  };

  it("phone → server → PC, conflicts merge, and other accounts see nothing", async () => {
    const phone = device(ME), pc = device(ME), stranger = device(OTHER);
    await phone.store.ensureDefaults();
    await pc.store.ensureDefaults();
    const t = await phone.store.createTask({ title: "Lab report", deadlineAt: Date.now() + 86400_000 });
    const b = await phone.store.createBlock({ title: "Gym", startAt: Date.now(), endAt: Date.now() + 3600_000, recurrence: { freq: "daily" } });
    await phone.store.editOccurrence(b.id, b.startAt + 86400_000, { title: "Gym (late)" });
    const h = await phone.store.saveHabit({ name: "Read", schedule: { kind: "daily" } });
    await phone.store.setHabitDone(h.id, "2026-12-21", true);
    const r1 = await phone.engine.sync();
    expect(r1.failed).toBe(0);
    expect(await phone.db.outbox.count()).toBe(0);

    await pc.engine.sync();
    expect((await pc.db.tasks.get(t.id))?.deadlineAt).toBe(t.deadlineAt);
    expect((await pc.store.blocks()).filter((x) => x.id === b.id || x.seriesId === b.id).length).toBe(2);
    expect((await pc.store.categories()).length).toBe((await phone.store.categories()).length);

    // Both edit offline: notes on the phone, deadline on the PC.
    await phone.store.updateTask(t.id, { notes: "from phone" });
    await new Promise((r) => setTimeout(r, 5));
    const later = Date.now() + 2 * 86400_000;
    await pc.store.updateTask(t.id, { deadlineAt: later });
    await phone.engine.sync();
    await pc.engine.sync();
    await phone.engine.sync();
    for (const d of [phone, pc]) {
      const x = await d.db.tasks.get(t.id);
      expect([x?.notes, x?.deadlineAt]).toEqual(["from phone", later]);
    }

    // Row Level Security: another account pulls nothing.
    await stranger.engine.sync();
    expect(await stranger.store.allTasks()).toEqual([]);
    expect((await stranger.sb.from("tasks").select("id")).data).toEqual([]);
  }, 30_000);
});

describe.skipIf(!PGRST || !SECRET)("study groups through PostgREST", () => {
  let proxy: http.Server;
  let base = "";
  beforeAll(async () => {
    proxy = http.createServer((req, res) => {
      const u = new URL(PGRST!);
      const p = http.request({ host: u.hostname, port: u.port, path: req.url!.replace(/^\/rest\/v1/, ""), method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
      req.pipe(p);
    });
    await new Promise<void>((ok) => proxy.listen(0, ok));
    base = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  });
  afterAll(() => proxy?.close());
  const as = (user: string) => createClient(base, jwt({ role: "anon" }), { accessToken: async () => jwt({ role: "authenticated", sub: user }) });

  it("create, join by code, see totals and live status, leave", async () => {
    const me = as(ME), other = as(OTHER);
    const g = await me.rpc("hz_create_group", { group_name: "Finals crew", display_name: "Jim" });
    expect(g.error).toBeNull();
    const code = (g.data as { invite_code: string }).invite_code;
    await me.from("study_status").upsert({ user_id: ME, today_date: "2026-12-21", today_ms: 5400000, week_start: "2026-12-21", week_ms: 5400000, studying_since: new Date().toISOString() });
    expect((await other.from("study_status").select("*").eq("user_id", ME)).data).toEqual([]);
    const bad = await other.rpc("hz_join_group", { code: "ZZZZZZZZ", display_name: "Ana" });
    expect(bad.error?.code).toBe("P0002");
    const j = await other.rpc("hz_join_group", { code: code.toLowerCase(), display_name: "Ana" });
    expect(j.error).toBeNull();
    const seen = await other.from("study_status").select("today_ms,studying_since").eq("user_id", ME).single();
    expect(seen.data?.today_ms).toBe(5400000);
    expect(seen.data?.studying_since).not.toBeNull();
    expect((await other.from("study_group_members").select("display_name").eq("group_id", (g.data as { id: string }).id)).data?.map((m) => m.display_name).sort()).toEqual(["Ana", "Jim"]);
    expect((await other.from("tasks").select("id")).data).toEqual([]);
    await other.from("study_group_members").delete().eq("user_id", OTHER).eq("group_id", (g.data as { id: string }).id);
    expect((await other.from("study_status").select("*").eq("user_id", ME)).data).toEqual([]);
  });
});
