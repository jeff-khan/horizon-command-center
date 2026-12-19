import { describe, expect, it } from "vitest";
import { newTask, type Task } from "../src/model.js";
import { busyFromTasks, deadlineRisk, freeSlots, mergeIntervals, workloadCheck } from "../src/schedule.js";
import { suggestForSlot, whatNow } from "../src/recommend.js";
import { fromZoned } from "../src/zone.js";

const TZ = "Asia/Dhaka";
const at = (h: number, m = 0, day = 21) => fromZoned({ year: 2026, month: 12, day, hour: h, minute: m }, TZ);
const MIN = 60_000;
const mk = (p: Partial<Task> & { title: string }) => newTask(p, at(6), "d");

describe("free time", () => {
  it("finds the spec example: 10:00-11:00 free between commitments", () => {
    const busy = [
      { start: at(9), end: at(10), title: "University assignment", kind: "fixed" as const },
      { start: at(11), end: at(12, 30), title: "Project work", kind: "fixed" as const },
    ];
    const slots = freeSlots(busy, at(9), at(12, 30), TZ);
    expect(slots).toEqual([{ start: at(10), end: at(11), minutes: 60 }]);
  });
  it("respects the usable day and skips tiny gaps", () => {
    const busy = [{ start: at(8), end: at(8, 55), title: "a", kind: "fixed" as const }, { start: at(9), end: at(22), title: "b", kind: "fixed" as const }];
    const slots = freeSlots(busy, at(5), at(23, 59), TZ, { startMin: 420, endMin: 1380 });
    expect(slots.map((s) => s.minutes)).toEqual([60, 60]); // 7-8 and 22-23; 5-minute gap ignored
  });
  it("merges overlapping busy blocks", () => {
    expect(mergeIntervals([{ start: 1, end: 5 }, { start: 3, end: 8 }, { start: 8, end: 9 }, { start: 12, end: 13 }])).toEqual([{ start: 1, end: 9 }, { start: 12, end: 13 }]);
  });
  it("scheduled tasks become busy time", () => {
    const t = mk({ title: "Lab", startAt: at(14), estimateMin: 90 });
    expect(busyFromTasks([t])).toEqual([{ start: at(14), end: at(15, 30), title: "Lab", kind: "task", sourceId: t.id }]);
  });
});

describe("deadline safety", () => {
  it("computes target finish and latest start without changing the deadline", () => {
    const t = mk({ title: "Report", deadlineAt: at(20), estimateMin: 120 });
    const r = deadlineRisk(t, at(9), 60);
    expect(r.targetFinishAt).toBe(at(19));
    expect(r.latestStartAt).toBe(at(17));
    expect(r.level).toBe("start-soon");
    expect(t.deadlineAt).toBe(at(20));
  });
  it("flags at-risk when the work no longer fits", () => {
    expect(deadlineRisk(mk({ title: "x", deadlineAt: at(10), estimateMin: 120 }), at(9), 60).level).toBe("at-risk");
    expect(deadlineRisk(mk({ title: "x", deadlineAt: at(20), estimateMin: 120 }), at(17, 30), 60).level).toBe("at-risk");
  });
  it("history factor stretches the estimate", () => {
    const t = mk({ title: "Assignment", deadlineAt: at(20), estimateMin: 30 });
    expect(deadlineRisk(t, at(9), 60, 2.5).remainingMin).toBe(75);
  });
  it("detects an overloaded day", () => {
    const tasks = [mk({ title: "a", deadlineAt: at(18), estimateMin: 240 }), mk({ title: "b", deadlineAt: at(18), estimateMin: 240 })];
    const busy = [{ start: at(9), end: at(14), title: "classes", kind: "fixed" as const }];
    const w = workloadCheck(tasks, busy, at(8), at(18), TZ);
    expect(w.neededMin).toBe(480);
    expect(w.freeMin).toBe(300);
    expect(w.overloaded).toBe(true);
  });
});

describe("recommendations", () => {
  const tasks = [
    mk({ title: "Read lecture notes", estimateMin: 30, importance: 3, deadlineAt: at(9, 0, 23) }),
    mk({ title: "Practice programming", estimateMin: 45, importance: 3 }),
    mk({ title: "Review pending tasks", estimateMin: 15, importance: 4 }),
    mk({ title: "Thesis chapter", estimateMin: 300, importance: 1, deadlineAt: at(23, 0, 22) }),
    mk({ title: "Big but small slot", estimateMin: 70, importance: 2 }),
  ];
  it("never suggests a task that cannot fit, unless as a marked partial session", () => {
    const s = suggestForSlot(tasks, 60, at(10), { allowPartial: false });
    expect(s.every((x) => x.minutes <= 55)).toBe(true);
    expect(s.map((x) => x.title)).not.toContain("Thesis chapter");
    expect(s.map((x) => x.title)).not.toContain("Big but small slot");
  });
  it("offers a partial session on an important long task, clearly marked", () => {
    const s = suggestForSlot(tasks, 60, at(10));
    const thesis = s.find((x) => x.title === "Thesis chapter")!;
    expect(thesis.fit).toBe("partial");
    expect(thesis.minutes).toBe(55);
    expect(thesis.reason).toMatch(/session moves it forward/);
  });
  it("explains every suggestion", () => {
    for (const s of suggestForSlot(tasks, 60, at(10))) expect(s.reason.length).toBeGreaterThan(10);
  });
  it("skips blocked, waiting and rejected tasks", () => {
    const a = mk({ title: "A", estimateMin: 10 });
    const b = mk({ title: "B", estimateMin: 10, dependsOn: [a.id] });
    const c = { ...mk({ title: "C", estimateMin: 10 }), status: "waiting" as const };
    const s = suggestForSlot([a, b, c], 60, at(10), { exclude: new Set([a.id]) });
    expect(s.filter((x) => x.kind === "task")).toEqual([]);
    expect(s[0]!.kind).toBe("review");
  });
  it("does not suggest tasks already scheduled for later", () => {
    const later = mk({ title: "Later", estimateMin: 20, startAt: at(15) });
    expect(suggestForSlot([later], 60, at(10)).filter((x) => x.kind === "task")).toEqual([]);
    expect(suggestForSlot([later], 60, at(15, 5)).map((x) => x.title)).toContain("Later");
  });
  it("recommends a break after long focus or in a tiny gap", () => {
    expect(suggestForSlot(tasks, 60, at(10), { workedRecentlyMin: 120 })[0]!.kind).toBe("break");
    expect(suggestForSlot(tasks, 8, at(10))[0]!.kind).toBe("break");
  });
  it("whatNow: inside a fixed commitment, says so; otherwise picks for the gap", () => {
    const busy = [{ start: at(9), end: at(10), title: "Class", kind: "fixed" as const }, { start: at(11), end: at(12), title: "Lab", kind: "fixed" as const }];
    expect(whatNow(tasks, busy, at(9, 30), at(23)).current?.title).toBe("Class");
    const a = whatNow(tasks, busy, at(10), at(23));
    expect(a.freeMin).toBe(60);
    expect(a.nextBlock?.title).toBe("Lab");
    expect(a.top).not.toBeNull();
    expect(a.top!.minutes).toBeLessThanOrEqual(55);
  });
  it("is deterministic", () => {
    expect(suggestForSlot(tasks, 60, at(10))).toEqual(suggestForSlot(tasks, 60, at(10)));
  });
});
