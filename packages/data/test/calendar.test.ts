import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { ROUTINE_LIBRARY, expandBlocks, expandRoutine, fromZoned } from "@horizon/core";
import { HorizonDB } from "../src/db.js";
import { Store, ValidationFailed } from "../src/store.js";

const TZ = "Asia/Dhaka";
const at = (h: number, m = 0, day = 21) => fromZoned({ year: 2026, month: 12, day, hour: h, minute: m }, TZ);
let n = 0;
const makeStore = () => new Store(new HorizonDB(`cal-${++n}`), { now: () => at(8), timeZone: () => TZ });

describe("calendar blocks", () => {
  let s: Store;
  beforeEach(() => (s = makeStore()));

  it("creates a block, rejects end before start, and records the outbox", async () => {
    const b = await s.createBlock({ title: "Dentist", startAt: at(15), endAt: at(16) });
    expect(b.timeZone).toBe(TZ);
    await expect(s.createBlock({ title: "Bad", startAt: at(16), endAt: at(15) })).rejects.toBeInstanceOf(ValidationFailed);
    expect((await s.db.outbox.toArray()).filter((o) => o.table === "blocks").length).toBe(1);
  });

  it("moves one occurrence of a repeating block without touching the others, and cancels another", async () => {
    const m = await s.createBlock({ title: "Lecture", startAt: at(10), endAt: at(11), recurrence: { freq: "daily" } });
    await s.editOccurrence(m.id, at(10, 0, 22), { startAt: at(14, 0, 22), endAt: at(15, 0, 22) });
    // editing the same occurrence again updates the same exception row
    await s.editOccurrence(m.id, at(10, 0, 22), { startAt: at(14, 30, 22), endAt: at(15, 30, 22) });
    await s.cancelOccurrence(m.id, at(10, 0, 23));
    const items = expandBlocks(await s.blocks(), at(0), at(0, 0, 25), TZ);
    expect(items.map((i) => i.start).sort((a, b) => a - b)).toEqual([at(10), at(14, 30, 22), at(10, 0, 24)]);
    expect((await s.blocks()).length).toBe(2);
  });

  it("deleting a series removes its exceptions, and restore brings the series back", async () => {
    const m = await s.createBlock({ title: "Gym", startAt: at(18), endAt: at(19), recurrence: { freq: "daily" } });
    await s.editOccurrence(m.id, at(18, 0, 22), { title: "Gym (late)" });
    await s.deleteBlock(m.id);
    expect(await s.blocks()).toEqual([]);
    await s.restoreBlock(m.id);
    expect((await s.blocks()).map((b) => b.title)).toEqual(["Gym"]);
  });
});

describe("weekly routine", () => {
  let s: Store;
  beforeEach(async () => {
    s = makeStore();
    await s.ensureDefaults();
  });

  it("adds a library template, assigns weekdays, and expands", async () => {
    const t = await s.addTemplateFromSeed(ROUTINE_LIBRARY[0]!);
    const r = await s.routine();
    expect(r.activities.filter((a) => a.templateId === t.id).length).toBe(ROUTINE_LIBRARY[0]!.activities.length);
    expect(r.activities.find((a) => a.title === "Classes")!.categoryId).not.toBeNull(); // matched "University"
    for (const d of [1, 2, 3, 4]) await s.assignWeekday(d, t.id);
    await s.assignWeekday(1, t.id); // idempotent
    const r2 = await s.routine();
    expect(r2.assignments.length).toBe(4);
    const occ = expandRoutine(r2.templates, r2.activities, r2.assignments, at(0), at(0, 0, 22), TZ);
    expect(occ.find((o) => o.title === "Classes")!.start).toBe(at(8, 30));
  });

  it("one-day overrides replace and clear", async () => {
    const a = await s.createTemplate("Uni");
    const b = await s.createTemplate("Holiday");
    await s.assignWeekday(1, a.id);
    await s.setOverride("2026-12-21", b.id);
    await s.setOverride("2026-12-21", null); // no routine that day
    let r = await s.routine();
    expect(r.assignments.filter((x) => x.onDate === "2026-12-21").map((x) => x.templateId)).toEqual([null]);
    await s.clearOverride("2026-12-21");
    r = await s.routine();
    expect(r.assignments.map((x) => x.weekday)).toEqual([1]);
  });

  it("validates activities, duplicates and deletes templates with their parts", async () => {
    const t = await s.createTemplate("Work");
    await expect(s.upsertActivity({ templateId: t.id, title: "x", startMin: 600, endMin: 600 })).rejects.toBeInstanceOf(ValidationFailed);
    const act = await s.upsertActivity({ templateId: t.id, title: "Shift", startMin: 540, endMin: 1020, isFixed: true });
    await s.upsertActivity({ ...act, title: "Office shift" });
    await s.assignWeekday(2, t.id);
    const copy = await s.duplicateTemplate(t.id);
    let r = await s.routine();
    expect(r.activities.map((a) => [a.templateId === copy.id, a.title]).sort()).toEqual([[false, "Office shift"], [true, "Office shift"]]);
    await s.deleteTemplate(t.id);
    r = await s.routine();
    expect(r.templates.map((x) => x.name)).toEqual(["Work (copy)"]);
    expect(r.activities.length).toBe(1);
    expect(r.assignments.length).toBe(0);
  });
});

describe("plan approvals", () => {
  it("applies moves without touching deadlines, and undo restores starts", async () => {
    const s = makeStore();
    const t = await s.createTask({ title: "Essay", deadlineAt: at(20), estimateMin: 60 });
    const undo = await s.applyMoves([{ taskId: t.id, toStart: at(14) }]);
    let cur = await s.getTask(t.id);
    expect([cur!.startAt, cur!.deadlineAt]).toEqual([at(14), at(20)]);
    await s.applyMoves(undo);
    cur = await s.getTask(t.id);
    expect([cur!.startAt, cur!.deadlineAt]).toEqual([null, at(20)]);
  });
});

describe("reminder deliveries", () => {
  it("records a firing once, even if two tabs try", async () => {
    const s = makeStore();
    const d = { id: "k#0", instanceKey: "k", sourceKind: "task" as const, sourceId: "t", title: "x", attempt: 0, firedAt: at(9), mode: "notify" as const, action: null, snoozeUntil: null, text: "x" };
    const [a, b] = await Promise.all([s.recordFiring(d), s.recordFiring({ ...d })]);
    expect([a, b].filter(Boolean).length).toBe(1);
    await s.answerFiring("k#0", "snooze", at(9, 10));
    const all = await s.deliveries(at(0));
    expect(all.map((x) => [x.action, x.snoozeUntil])).toEqual([["snooze", at(9, 10)]]);
  });
});
