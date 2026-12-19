import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { HorizonDB } from "../src/db.js";
import { Store } from "../src/store.js";
import { SyncEngine, fromServer, toServer, type LocalRow } from "../src/sync/index.js";
import { FakeServer } from "./fake-server.js";

let n = 0;
let clock = Date.parse("2026-12-21T03:00:00Z");
const tick = (ms = 1000) => (clock += ms);

function device(server: FakeServer, opts: Parameters<FakeServer["transport"]>[0] = {}) {
  const db = new HorizonDB(`sync-${++n}`);
  const store = new Store(db, { now: () => clock, timeZone: () => "Asia/Dhaka" });
  const engine = new SyncEngine(db, server.transport(opts), { now: () => clock });
  return { db, store, engine };
}

const live = <T extends { deletedAt: number | null }>(xs: T[]) => xs.filter((x) => x.deletedAt == null);

describe("sync between two devices", () => {
  let server: FakeServer;
  let phone: ReturnType<typeof device>;
  let pc: ReturnType<typeof device>;
  beforeEach(async () => {
    server = new FakeServer();
    phone = device(server);
    pc = device(server);
    await phone.store.ensureDefaults();
    await pc.store.ensureDefaults();
  });

  it("a task made on the phone appears on the PC, and the queue empties", async () => {
    const t = await phone.store.createTask({ title: "Lab report", deadlineAt: clock + 86400_000 });
    await phone.engine.sync();
    expect(await phone.db.outbox.count()).toBe(0);
    await pc.engine.sync();
    const got = await pc.db.tasks.get(t.id);
    expect(got?.title).toBe("Lab report");
    expect(got?.deadlineAt).toBe(t.deadlineAt);
    expect(await pc.db.outbox.count()).toBe(0);
  });

  it("both devices' default categories merge into one set, and tasks follow", async () => {
    const pcCats = await pc.store.categories();
    const uni = pcCats.find((c) => c.name === "University")!;
    const t = await pc.store.createTask({ title: "Essay", categoryId: uni.id });
    await phone.engine.sync();
    await pc.engine.sync();
    await phone.engine.sync();
    const a = (await phone.store.categories()).map((c) => c.id).sort();
    const b = (await pc.store.categories()).map((c) => c.id).sort();
    expect(a).toEqual(b);
    expect(a.length).toBe(pcCats.length);
    const task = await phone.db.tasks.get(t.id);
    expect(a).toContain(task!.categoryId);
    expect(live(server.rows("categories") as never as { deletedAt: number | null; deleted_at: string | null }[]).length).toBeGreaterThan(0);
    expect(server.rows("categories").filter((r) => r.deleted_at == null).length).toBe(pcCats.length);
  });

  it("edits to different fields on each device both survive", async () => {
    const t = await phone.store.createTask({ title: "Read ch 4" });
    await phone.engine.sync();
    await pc.engine.sync();
    tick();
    await phone.store.updateTask(t.id, { notes: "pages 80-120" });
    tick();
    await pc.store.updateTask(t.id, { importance: 1 });
    await phone.engine.sync();
    await pc.engine.sync();
    await phone.engine.sync();
    for (const d of [phone, pc]) {
      const x = await d.db.tasks.get(t.id);
      expect([x?.notes, x?.importance]).toEqual(["pages 80-120", 1]);
      expect(await d.engine.conflicts()).toEqual([]);
    }
  });

  it("a deadline changed on both devices: the newer edit wins and the user is told", async () => {
    const t = await phone.store.createTask({ title: "Thesis draft", deadlineAt: clock + 5 * 86400_000 });
    await phone.engine.sync();
    await pc.engine.sync();
    tick();
    await phone.store.updateTask(t.id, { deadlineAt: clock + 6 * 86400_000 });
    tick();
    const newer = clock + 7 * 86400_000;
    await pc.store.updateTask(t.id, { deadlineAt: newer });
    await phone.engine.sync();
    await pc.engine.sync();
    await phone.engine.sync();
    expect((await phone.db.tasks.get(t.id))?.deadlineAt).toBe(newer);
    expect((await pc.db.tasks.get(t.id))?.deadlineAt).toBe(newer);
    const c = [...(await phone.engine.conflicts()), ...(await pc.engine.conflicts())];
    expect(c.length).toBe(1);
    expect(c[0]).toMatchObject({ field: "deadlineAt", kept: newer, title: "Thesis draft" });
  });

  it("deleted on one device while edited on the other: stays deleted, edit kept", async () => {
    const t = await phone.store.createTask({ title: "Old idea" });
    await phone.engine.sync();
    await pc.engine.sync();
    tick();
    await phone.store.deleteTask(t.id);
    tick();
    await pc.store.updateTask(t.id, { notes: "maybe not" });
    await pc.engine.sync();
    await phone.engine.sync();
    await pc.engine.sync();
    for (const d of [phone, pc]) {
      const x = await d.db.tasks.get(t.id);
      expect(x?.deletedAt).not.toBeNull();
      expect(x?.notes).toBe("maybe not");
    }
  });

  it("the same habit ticked on both devices offline ends up as one check-in", async () => {
    const h = await phone.store.saveHabit({ name: "Read", schedule: { kind: "daily" } });
    await phone.engine.sync();
    await pc.engine.sync();
    await phone.store.setHabitDone(h.id, "2026-12-21", true);
    await pc.store.setHabitDone(h.id, "2026-12-21", true);
    await phone.engine.sync();
    await pc.engine.sync();
    await phone.engine.sync();
    expect((await phone.store.habitLogs()).length).toBe(1);
    expect((await pc.store.habitLogs()).length).toBe(1);
    expect((await phone.store.habitLogs())[0]!.id).toBe((await pc.store.habitLogs())[0]!.id);
  });

  it("works offline and catches up later without losing changes", async () => {
    let offline = true;
    const off = device(server, { offline: () => offline });
    await off.store.createTask({ title: "Written on the bus" });
    await expect(off.engine.sync()).rejects.toThrow(/offline/);
    expect(await off.db.outbox.count()).toBeGreaterThan(0);
    expect((await off.db.meta.get("sync.lastError"))?.value).toMatch(/offline/);
    offline = false;
    await off.engine.sync();
    expect(await off.db.outbox.count()).toBe(0);
    await pc.engine.sync();
    expect((await pc.store.allTasks()).map((t) => t.title)).toContain("Written on the bus");
  });

  it("a lost answer after an insert doesn't create a duplicate", async () => {
    let lose = true;
    const flaky = device(server, { loseInsertAnswer: () => lose });
    const t = await flaky.store.createTask({ title: "Once only" });
    await expect(flaky.engine.sync()).rejects.toThrow();
    lose = false;
    await flaky.engine.sync();
    expect(server.rows("tasks").filter((r) => r.id === t.id).length).toBe(1);
    expect(await flaky.db.outbox.count()).toBe(0);
  });

  it("a change the server refuses is set aside and the rest still sync", async () => {
    server.rules.push((table, row) => (table === "tasks" && row.title === "bad" ? "Title not allowed" : null));
    await phone.store.createTask({ title: "bad" });
    await phone.store.createTask({ title: "good" });
    const r = await phone.engine.sync();
    expect(r.failed).toBe(1);
    expect(await phone.db.outbox.count()).toBe(0);
    expect((await phone.engine.failures())[0]?.message).toMatch(/not allowed/);
    expect(server.rows("tasks").map((x) => x.title)).toEqual(["good"]);
  });

  it("pulls everything even when many rows share one server timestamp", async () => {
    await phone.engine.sync();
    server.freezeClock = true;
    for (let i = 0; i < 1203; i++) await phone.store.createTask({ title: `T${i}` });
    await phone.engine.sync();
    server.freezeClock = false;
    await pc.engine.sync();
    expect((await pc.store.allTasks()).length).toBe(1203);
  }, 60_000);

  it("other tables sync too: blocks, routine, timers, habits, goals, brain dump", async () => {
    const b = await phone.store.createBlock({ title: "Gym", startAt: clock, endAt: clock + 3600_000, recurrence: { freq: "daily" } });
    await phone.store.editOccurrence(b.id, clock + 86400_000, { title: "Gym (late)" });
    const tpl = await phone.store.createTemplate("Uni day");
    await phone.store.assignWeekday(1, tpl.id);
    await phone.store.setOverride("2026-12-25", null);
    const tm = await phone.store.startTimer("stopwatch");
    tick(60_000);
    await phone.store.stopTimer(tm.id);
    await phone.store.saveGoal({ title: "Pass finals", targetDate: "2027-01-20" });
    await phone.store.capture("call mum");
    await phone.engine.sync();
    await pc.engine.sync();
    expect((await pc.store.blocks()).map((x) => x.title).sort()).toEqual(["Gym", "Gym (late)"]);
    const r = await pc.store.routine();
    expect(r.templates.map((x) => x.name)).toEqual(["Uni day"]);
    expect(r.assignments.find((a) => a.onDate === "2026-12-25")?.templateId).toBeNull();
    expect((await pc.store.timerHistory())[0]?.accumulatedMs).toBe(60_000);
    expect((await pc.store.goals())[0]?.targetDate).toBe("2027-01-20");
    expect((await pc.store.brainDump()).map((x) => x.text)).toEqual(["call mum"]);
  });
});

describe("row mapping", () => {
  it("round-trips a task exactly", async () => {
    const s = new Store(new HorizonDB(`map-${++n}`), { now: () => clock, timeZone: () => "Asia/Dhaka" });
    const t = await s.createTask({ title: "x", deadlineAt: clock + 1234, startAt: clock, tags: ["a"], subtasks: [{ id: "s", title: "s", done: false }] as never });
    const server = { ...toServer("tasks", t as unknown as LocalRow), user_id: "u", version: 3, updated_at: "2026-12-21T03:00:00.123456+00:00" };
    expect(server).toMatchObject({ deadline_at: new Date(clock + 1234).toISOString(), client_updated_at: t.updatedAt, tags: ["a"] });
    expect(server).not.toHaveProperty("version", t.version);
    const back = fromServer("tasks", server);
    expect({ ...back, version: t.version }).toEqual(t);
  });
});
