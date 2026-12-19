import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { HorizonDB } from "../src/db.js";
import { Store, ValidationFailed } from "../src/store.js";

let clock = Date.parse("2026-12-19T09:00:00Z");
let n = 0;
const makeStore = () => new Store(new HorizonDB(`p9-${++n}`), { now: () => clock, timeZone: () => "Asia/Dhaka" });

describe("habits and goals", () => {
  let s: Store;
  beforeEach(() => (s = makeStore()));

  it("validates, saves, ticks and unticks a habit with one log row per day", async () => {
    await expect(s.saveHabit({ name: " ", schedule: { kind: "daily" } })).rejects.toBeInstanceOf(ValidationFailed);
    await expect(s.saveHabit({ name: "Read", schedule: { kind: "days", days: [] } })).rejects.toBeInstanceOf(ValidationFailed);
    const h = await s.saveHabit({ name: "Read", schedule: { kind: "daily" } });
    await s.setHabitDone(h.id, "2026-12-19", true);
    await s.setHabitDone(h.id, "2026-12-19", false);
    await s.setHabitDone(h.id, "2026-12-19", true);
    const logs = await s.habitLogs();
    expect(logs.length).toBe(1);
    expect(logs[0]?.done).toBe(true);
    expect(logs[0]?.version).toBe(3);
    const renamed = await s.saveHabit({ id: h.id, name: "Read 20 pages", schedule: { kind: "daily" } });
    expect(renamed.id).toBe(h.id);
    expect((await s.habits()).map((x) => x.name)).toEqual(["Read 20 pages"]);
    await s.deleteHabit(h.id);
    expect(await s.habits()).toEqual([]);
    await s.restoreHabit(h.id);
    expect((await s.habits()).length).toBe(1);
  });

  it("saves goals with milestones and soft-deletes them", async () => {
    const g = await s.saveGoal({ title: "Pass finals", targetDate: "2027-01-20", milestones: [{ id: "m1", title: "Notes", done: false, taskId: null }] });
    expect(g.id).toBeTruthy();
    await expect(s.saveGoal({ title: "X", targetDate: "soon" })).rejects.toBeInstanceOf(ValidationFailed);
    await s.saveGoal({ id: g.id, title: g.title, milestones: [{ id: "m1", title: "Notes", done: true, taskId: null }] });
    expect((await s.goals())[0]?.milestones[0]?.done).toBe(true);
    await s.deleteGoal(g.id);
    expect(await s.goals()).toEqual([]);
  });
});

describe("export and restore", () => {
  it("exports CSV with quoting and formula neutralising", async () => {
    const s = makeStore();
    await s.createTask({ title: '=HYPERLINK("x")' });
    await s.createTask({ title: "Essay, part 2" });
    const csv = await s.exportTasksCsv();
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toMatch(/^Title,Status/);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"Essay, part 2"`);
  });

  it("previews then restores into another device, never deleting and only replacing older rows", async () => {
    const a = makeStore();
    const t = await a.createTask({ title: "Backup me" });
    const h = await a.saveHabit({ name: "Walk", schedule: { kind: "daily" } });
    await a.setHabitDone(h.id, "2026-12-19", true);
    const json = await a.exportJson();

    const b = makeStore();
    const keep = await b.createTask({ title: "Only on B" });
    await expect(b.previewRestore("nope")).rejects.toThrow(/isn't/);
    await expect(b.previewRestore('{"format":"other"}')).rejects.toThrow(/isn't/);
    const plan = await b.previewRestore(json);
    expect(plan.add).toBe(3);
    expect(plan.update).toBe(0);
    expect(await b.allTasks()).toHaveLength(1); // preview changed nothing
    await b.restore(json);
    expect((await b.allTasks()).map((x) => x.title).sort()).toEqual(["Backup me", "Only on B"]);
    expect((await b.habitLogs()).length).toBe(1);
    expect((await b.allTasks()).find((x) => x.id === keep.id)).toBeTruthy();

    // B edits the task later; restoring the old backup must not overwrite it
    clock += 60_000;
    await b.updateTask(t.id, { title: "Edited on B" });
    const again = await b.previewRestore(json);
    expect(again.add + again.update).toBe(0);
    await b.restore(json);
    expect((await b.allTasks()).find((x) => x.id === t.id)?.title).toBe("Edited on B");
  });
});
