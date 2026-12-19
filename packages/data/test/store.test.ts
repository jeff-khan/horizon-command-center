import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { HorizonDB } from "../src/db.js";
import { Store, ValidationFailed } from "../src/store.js";

let clock = Date.parse("2026-12-19T09:00:00Z");
let n = 0;
const makeStore = () => new Store(new HorizonDB(`test-${++n}`), { now: () => clock, timeZone: () => "Asia/Dhaka" });

describe("Store", () => {
  let s: Store;
  beforeEach(() => {
    s = makeStore();
  });

  it("keeps a stable device id", async () => {
    const a = await s.deviceId();
    expect(await s.deviceId()).toBe(a);
    expect(await new Store(s.db).deviceId()).toBe(a);
  });

  it("seeds default categories once", async () => {
    await s.ensureDefaults();
    await s.ensureDefaults();
    const cats = await s.categories();
    expect(cats.map((c) => c.name)).toEqual(["University", "Projects", "Programming", "Learning", "Personal", "Competitions", "Health and Routine", "Other"]);
  });

  it("creates, updates and records outbox entries", async () => {
    const t = await s.createTask({ title: "  EEE assignment ", importance: 2 });
    expect(t.title).toBe("EEE assignment");
    clock += 1000;
    const u = await s.updateTask(t.id, { estimateMin: 90 });
    expect(u.version).toBe(2);
    expect(u.updatedAt).toBe(clock);
    expect(u.createdAt).toBe(t.createdAt);
    expect(await s.pendingOutbox()).toBe(2);
  });

  it("rejects invalid tasks without writing", async () => {
    await expect(s.createTask({ title: "" })).rejects.toBeInstanceOf(ValidationFailed);
    expect(await s.allTasks()).toHaveLength(0);
  });

  it("completing a recurring task creates the next instance", async () => {
    const t = await s.createTask({ title: "Lab", deadlineAt: clock + 3600_000, recurrence: { freq: "daily" } });
    const { next } = await s.complete(t.id);
    const all = await s.allTasks();
    expect(all).toHaveLength(2);
    expect(next!.deadlineAt).toBe(t.deadlineAt! + 86400_000);
    expect((await s.getTask(t.id))!.status).toBe("done");
  });

  it("soft-deletes and cleans dependencies, and can restore", async () => {
    const a = await s.createTask({ title: "A" });
    const b = await s.createTask({ title: "B", dependsOn: [a.id] });
    await s.deleteTask(a.id);
    expect(await s.getTask(a.id)).toBeUndefined();
    expect((await s.getTask(b.id))!.dependsOn).toEqual([]);
    expect(await s.db.tasks.get(a.id)).toBeDefined(); // still stored for sync
    await s.restoreTask(a.id);
    expect(await s.getTask(a.id)).toBeDefined();
  });

  it("brain dump capture → convert keeps the original text", async () => {
    const item = await s.capture("buy resistors for lab");
    expect(await s.brainDump()).toHaveLength(1);
    const task = await s.convertToTask(item.id, { title: "Buy resistors" });
    expect(task.notes).toBe("buy resistors for lab");
    expect(await s.brainDump()).toHaveLength(0);
  });

  it("exports everything as JSON", async () => {
    await s.ensureDefaults();
    await s.createTask({ title: "X" });
    const data = JSON.parse(await s.exportJson());
    expect(data.format).toBe("horizon-export");
    expect(data.tasks).toHaveLength(1);
    expect(data.categories).toHaveLength(8);
  });
});

describe("timers", () => {
  it("one active timer; stop credits focused minutes to the task", async () => {
    const s = makeStore();
    const t = await s.createTask({ title: "Write essay" });
    const timer = await s.startTimer("stopwatch", { taskId: t.id });
    expect((await s.getTask(t.id))!.status).toBe("active");
    clock += 10 * 60_000;
    await s.pauseTimer(timer.id);
    clock += 60 * 60_000; // paused time is not counted
    await s.resumeTimer(timer.id);
    clock += 5 * 60_000;
    const { creditedMin } = await s.stopTimer(timer.id);
    expect(creditedMin).toBe(15);
    const after = (await s.getTask(t.id))!;
    expect(after.actualMin).toBe(15);
    expect(after.status).toBe("pending");
    expect(await s.activeTimer()).toBeUndefined();
    expect(await s.timerHistory()).toHaveLength(1);
  });
  it("starting a new timer stops the previous one", async () => {
    const s = makeStore();
    const a = await s.startTimer("countdown", { plannedMs: 60_000 });
    clock += 1000;
    const b = await s.startTimer("stopwatch");
    expect((await s.activeTimer())!.id).toBe(b.id);
    expect((await s.db.timers.get(a.id))!.endedAt).not.toBeNull();
  });
  it("active timer survives a reopen of the database (app restart)", async () => {
    const s = makeStore();
    const t = await s.startTimer("pomodoro");
    const s2 = new Store(new HorizonDB(s.db.name), { now: () => clock });
    expect((await s2.activeTimer())!.id).toBe(t.id);
  });
});
