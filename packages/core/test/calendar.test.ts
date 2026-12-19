import { describe, expect, it } from "vitest";
import { newTask, type Task } from "../src/model.js";
import {
  busyFromItems,
  expandBlocks,
  findConflicts,
  layoutLanes,
  monthGrid,
  routineItems,
  taskItems,
  weekDates,
  type TimeBlock,
} from "../src/calendar.js";
import { checkActivities, expandRoutine, templateFor, type RoutineActivity, type RoutineAssignment, type RoutineTemplate } from "../src/routine.js";
import { emergencyReset, missedTasks, planTasks, postponementInsights, weekPlan, weekReview } from "../src/replan.js";
import { freeSlots } from "../src/schedule.js";
import { fromZoned, toZoned } from "../src/zone.js";

const TZ = "Asia/Dhaka";
const at = (h: number, m = 0, day = 21, month = 12) => fromZoned({ year: 2026, month, day, hour: h, minute: m }, TZ);
const MIN = 60_000;
const meta = { createdAt: 0, updatedAt: 0, version: 1, deviceId: "d", deletedAt: null };
const mk = (p: Partial<Task> & { title: string }) => newTask(p, at(6), "d");
const block = (p: Partial<TimeBlock> & { id: string; startAt: number; endAt: number }): TimeBlock => ({
  ...meta,
  kind: "fixed",
  title: p.id,
  taskId: null,
  categoryId: null,
  timeZone: TZ,
  recurrence: null,
  seriesId: null,
  overridesOccurrenceAt: null,
  location: null,
  description: null,
  reminders: [],
  ...p,
});

describe("routine", () => {
  const tpl: RoutineTemplate[] = [{ ...meta, id: "uni", name: "University day", color: null }, { ...meta, id: "wk", name: "Weekend", color: null }];
  const act = (id: string, templateId: string, s: number, e: number, isFixed = true): RoutineActivity => ({
    ...meta, id, templateId, title: id, categoryId: null, startMin: s, endMin: e, location: null, description: null, isFixed, reminders: [], sort: 0,
  });
  const acts = [act("class", "uni", 540, 780), act("lunch", "uni", 780, 840, false), act("sleep", "uni", 1410, 420), act("brunch", "wk", 600, 660)];
  const asg = (id: string, templateId: string | null, weekday: number | null, onDate: string | null = null): RoutineAssignment => ({ ...meta, id, templateId, weekday, onDate });
  // Mon-Thu university, Fri/Sat weekend (21 Dec 2026 is a Monday)
  const assignments = [1, 2, 3, 4].map((d) => asg(`a${d}`, "uni", d)).concat([asg("a5", "wk", 5), asg("a6", "wk", 6)]);

  it("applies the weekday template", () => {
    const occ = expandRoutine(tpl, acts, assignments, at(0), at(0, 0, 22), TZ);
    const titles = occ.filter((o) => o.start >= at(0)).map((o) => o.title);
    expect(titles).toEqual(["class", "lunch", "sleep"]);
    const cls = occ.find((o) => o.title === "class")!;
    expect([cls.start, cls.end]).toEqual([at(9), at(13)]);
  });
  it("an activity that crosses midnight ends the next day, and Sunday's sleep is not invented", () => {
    const occ = expandRoutine(tpl, acts, assignments, at(0), at(0, 0, 22), TZ);
    const sleep = occ.find((o) => o.title === "sleep" && o.start >= at(0))!;
    expect(sleep.end).toBe(at(7, 0, 22));
    // Sunday 20th has no template, so nothing from the 20th spills into the 21st
    expect(occ.some((o) => o.start < at(0))).toBe(false);
  });
  it("a one-day override wins over the weekday rule, and null means no routine", () => {
    const withOverride = [...assignments, asg("o1", "wk", null, "2026-12-22"), asg("o2", null, null, "2026-12-23")];
    expect(templateFor("2026-12-22", 2, withOverride)).toEqual({ templateId: "wk", override: true });
    const tue = expandRoutine(tpl, acts, withOverride, at(0, 0, 22), at(0, 0, 23), TZ).filter((o) => o.date === "2026-12-22");
    expect(tue.map((o) => o.title)).toEqual(["brunch"]);
    const wed = expandRoutine(tpl, acts, withOverride, at(0, 0, 23), at(0, 0, 24), TZ).filter((o) => o.date === "2026-12-23");
    expect(wed).toEqual([]);
  });
  it("keeps local wall-clock time across a DST change", () => {
    const NY = "America/New_York";
    const a = [act("gym", "uni", 420, 480)];
    const all = [0, 1, 2, 3, 4, 5, 6].map((d) => asg(`x${d}`, "uni", d));
    const from = fromZoned({ year: 2026, month: 3, day: 7, hour: 0, minute: 0 }, NY);
    const occ = expandRoutine(tpl, a, all, from, from + 3 * 86400_000, NY);
    expect(occ.map((o) => toZoned(o.start, NY).hour)).toEqual([7, 7, 7]);
  });
  it("flags overlapping fixed activities and bad times", () => {
    const probs = checkActivities([act("a", "uni", 540, 600), act("b", "uni", 570, 630), act("c", "uni", 700, 700)]);
    expect(probs.map((p) => p.activityId).sort()).toEqual(["b", "c"]);
  });
  it("routine time is busy time for the free-time engine", () => {
    const occ = expandRoutine(tpl, acts, assignments, at(7), at(23), TZ);
    const slots = freeSlots(busyFromItems(routineItems(occ)), at(7), at(23), TZ);
    expect(slots.map((s) => [toZoned(s.start, TZ).hour, toZoned(s.end, TZ).hour])).toEqual([[7, 9], [14, 23]]);
  });
});

describe("calendar blocks", () => {
  it("expands a weekly block and applies a moved occurrence and a cancelled one", () => {
    const master = block({ id: "lec", startAt: at(10), endAt: at(11), recurrence: { freq: "weekly", byWeekday: [1, 3], exdates: [at(10, 0, 28)] } });
    const moved = block({ id: "lec-moved", startAt: at(15, 0, 23), endAt: at(16, 0, 23), seriesId: "lec", overridesOccurrenceAt: at(10, 0, 23) });
    const items = expandBlocks([master, moved], at(0, 0, 21), at(0, 0, 31), TZ);
    const starts = items.map((i) => i.start).sort((a, b) => a - b);
    expect(starts).toEqual([at(10, 0, 21), at(15, 0, 23), at(10, 0, 30)]);
    expect(items.find((i) => i.start === at(15, 0, 23))!.refId).toBe("lec");
  });
  it("deleted blocks are ignored", () => {
    expect(expandBlocks([block({ id: "x", startAt: at(9), endAt: at(10), deletedAt: 1 })], at(0), at(23), TZ)).toEqual([]);
  });
  it("scheduled tasks and deadlines become items", () => {
    const a = mk({ title: "Study", startAt: at(14), estimateMin: 90 });
    const b = mk({ title: "Essay", deadlineAt: at(23, 59) });
    const items = taskItems([a, b], at(0), at(0, 0, 22));
    expect(items.map((i) => [i.source, i.end - i.start])).toEqual([["task", 90 * MIN], ["deadline", 0]]);
  });
  it("finds conflicts, hard when both are fixed", () => {
    const items = expandBlocks(
      [block({ id: "a", startAt: at(9), endAt: at(10) }), block({ id: "b", startAt: at(9, 30), endAt: at(11) }), block({ id: "c", kind: "flexible", startAt: at(10, 45), endAt: at(12) })],
      at(0), at(23), TZ,
    );
    const c = findConflicts(items).map((x) => [x.a.refId, x.b.refId, x.severity, x.overlapMin]);
    expect(c).toEqual([["a", "b", "hard", 30], ["b", "c", "soft", 15]]);
  });
  it("lays overlapping items side by side", () => {
    const xs = [{ start: 0, end: 60 * MIN }, { start: 30 * MIN, end: 90 * MIN }, { start: 60 * MIN, end: 120 * MIN }, { start: 200 * MIN, end: 260 * MIN }];
    const l = layoutLanes(xs).map((p) => [p.lane, p.lanes]);
    expect(l).toEqual([[0, 2], [1, 2], [0, 2], [0, 1]]);
  });
  it("month grid starts on Monday and has 42 days", () => {
    const g = monthGrid(2026, 12);
    expect(g.length).toBe(42);
    expect(g[0]!.key).toBe("2026-11-30");
    expect(g.filter((d) => d.inMonth).length).toBe(31);
  });
  it("week dates", () => {
    const w = weekDates(at(12, 0, 24), TZ);
    expect(w.map((d) => d.day)).toEqual([21, 22, 23, 24, 25, 26, 27]);
  });
});

describe("re-planning", () => {
  const busy = [{ start: at(11), end: at(12, 30) }, { start: at(14), end: at(16) }];
  it("plans the highest priority first and only into gaps that fit, before deadline minus buffer", () => {
    const big = mk({ title: "Report", estimateMin: 90, deadlineAt: at(18), importance: 2 });
    const small = mk({ title: "Email", estimateMin: 20, importance: 4 });
    const r = planTasks([big, small], busy, at(10), at(23), TZ, { bufferFor: () => 30 });
    const m = Object.fromEntries(r.moves.map((x) => [x.title, toZoned(x.toStart, TZ)]));
    expect([m.Report!.hour, m.Report!.minute]).toEqual([12, 30]); // 10-11 is too short for 90 min
    expect([m.Email!.hour, m.Email!.minute]).toEqual([10, 0]);
    expect(r.unplaced).toEqual([]);
  });
  it("never moves fixed tasks or changes deadlines, and explains what cannot fit", () => {
    const fixed = mk({ title: "Exam", flexibility: "fixed", startAt: at(9), deadlineAt: at(11) });
    const huge = mk({ title: "Thesis", estimateMin: 300, deadlineAt: at(17) });
    const r = planTasks([fixed, huge], busy, at(10), at(23), TZ);
    expect(r.moves).toEqual([]);
    expect(r.unplaced[0]!.reason).toMatch(/Needs 5 h; the biggest gap before its deadline is 1 h 30 min/);
  });
  it("carries forward missed tasks", () => {
    const missed = mk({ title: "Read paper", startAt: at(8), estimateMin: 30 });
    expect(missedTasks([missed], at(10)).map((t) => t.title)).toEqual(["Read paper"]);
    const r = planTasks([missed], busy, at(10), at(23), TZ);
    expect(r.moves[0]!.reason).toMatch(/Missed/);
    expect(r.moves[0]!.fromStart).toBe(at(8));
    expect(r.moves[0]!.toStart).toBe(at(10));
  });
  it("emergency reset keeps must-do work and moves the rest to later days", () => {
    const must = mk({ title: "Submit form", startAt: at(15), estimateMin: 30, deadlineAt: at(18) });
    const later = mk({ title: "Clean desk", startAt: at(16), estimateMin: 60 });
    const r = emergencyReset([must, later], [], at(10), at(23), TZ);
    expect(r.keep.map((t) => t.title)).toEqual(["Submit form"]);
    expect(r.moves.map((m) => m.title)).toEqual(["Clean desk"]);
    expect(toZoned(r.moves[0]!.toStart, TZ).day).toBe(22);
    expect(r.freedMin).toBe(60);
  });
  it("postponement insights give advice", () => {
    const t = mk({ title: "Taxes", estimateMin: 180, postponeCount: 4, deadlineAt: at(10, 0, 30) });
    expect(postponementInsights([t])[0]!.advice).toMatch(/Break it into steps/);
  });
  it("week plan flags an overloaded day", () => {
    const due = mk({ title: "Big", estimateMin: 600, deadlineAt: at(20) });
    const days = [{ start: at(0), end: at(0, 0, 22) }, { start: at(0, 0, 22), end: at(0, 0, 23) }];
    const p = weekPlan([due], busy, days, TZ, at(10));
    expect(p[0]!.status).toBe("overloaded");
    expect(p[1]!.status).toBe("light");
  });
  it("week review counts on-time vs late and estimate accuracy", () => {
    const a = { ...mk({ title: "A", deadlineAt: at(12), estimateMin: 60 }), status: "done" as const, completedAt: at(11), actualMin: 90 };
    const b = { ...mk({ title: "B", deadlineAt: at(12) }), status: "done" as const, completedAt: at(13) };
    const r = weekReview([a, b], at(0), at(0, 0, 28), at(14));
    expect([r.completed, r.onTime, r.late]).toEqual([2, 1, 1]);
    expect(r.headline).toMatch(/50% longer/);
  });
});
