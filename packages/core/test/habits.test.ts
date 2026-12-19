import { describe, expect, it } from "vitest";
import { newTask, type Task } from "../src/model.js";
import { describeSchedule, goalProgress, habitStats, isScheduledOn, type Goal, type Habit, type HabitLog } from "../src/habits.js";
import { dailyActivity, dailyBriefing, estimateAccuracy, periodSummary, timeByCategory } from "../src/analytics.js";
import { fromZoned } from "../src/zone.js";

const meta = { createdAt: 0, updatedAt: 0, version: 1, deviceId: "d", deletedAt: null };
const habit = (schedule: Habit["schedule"]): Habit => ({ ...meta, id: "h", name: "Read", schedule, color: null, archived: false, sort: 0 });
const logs = (...dates: string[]): HabitLog[] => dates.map((d) => ({ ...meta, id: d, habitId: "h", onDate: d, done: true }));
// 2026-12-21 is a Monday
describe("habits", () => {
  it("daily streak counts back from yesterday when today isn't done yet", () => {
    const s = habitStats(habit({ kind: "daily" }), logs("2026-12-18", "2026-12-19", "2026-12-20"), "2026-12-21");
    expect([s.current, s.best, s.doneToday]).toEqual([3, 3, false]);
    expect(s.message).toBe("Keep your 3-day streak going.");
  });
  it("a missed day ends the streak but keeps the best", () => {
    const s = habitStats(habit({ kind: "daily" }), logs("2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-20", "2026-12-21"), "2026-12-21");
    expect([s.current, s.best]).toEqual([2, 4]);
  });
  it("rest days don't break a specific-days streak", () => {
    const h = habit({ kind: "days", days: [1, 3, 5] }); // Mon Wed Fri
    expect(isScheduledOn(h, "2026-12-20")).toBe(false);
    const s = habitStats(h, logs("2026-12-14", "2026-12-16", "2026-12-18", "2026-12-21"), "2026-12-21");
    expect(s.current).toBe(4);
    expect(habitStats(h, [], "2026-12-20").message).toBe("Rest day.");
    expect(describeSchedule(h.schedule)).toBe("Mon, Wed, Fri");
  });
  it("weekly targets count weeks", () => {
    const h = habit({ kind: "weekly", times: 2 });
    const s = habitStats(h, logs("2026-12-08", "2026-12-10", "2026-12-15", "2026-12-17", "2026-12-21"), "2026-12-21");
    expect([s.current, s.thisWeek, s.unit]).toEqual([2, 1, "week"]);
    expect(s.message).toBe("1 of 2 this week; 1 to go.");
  });
  it("last 7 days and 30-day rate", () => {
    const s = habitStats(habit({ kind: "daily" }), logs("2026-12-21", "2026-12-19"), "2026-12-21");
    expect(s.last7.map((d) => d.done)).toEqual([false, false, false, false, true, false, true]);
    // counted from the first check-in (19th): 19 ✓, 20 ✗, 21 ✓
    expect(s.rate30).toBeCloseTo(2 / 3);
  });
});

describe("goals", () => {
  it("progress from milestones and linked tasks", () => {
    const t: Task = { ...newTask({ title: "Write ch.1" }, 0, "d"), status: "done" };
    const g: Goal = { ...meta, id: "g", title: "Thesis", why: null, targetDate: "2027-01-31", archived: false, milestones: [
      { id: "a", title: "Ch 1", done: false, taskId: t.id }, { id: "b", title: "Ch 2", done: false, taskId: null }, { id: "c", title: "Proposal", done: true, taskId: null },
    ] };
    const p = goalProgress(g, [t], "2026-12-21");
    expect([p.done, p.total, p.daysLeft, p.next?.title]).toEqual([2, 3, 41, "Ch 2"]);
  });
});

describe("analytics", () => {
  const TZ = "Asia/Dhaka";
  const at = (d: number, h: number) => fromZoned({ year: 2026, month: 12, day: d, hour: h, minute: 0 }, TZ);
  const done = (p: Partial<Task> & { title: string }) => ({ ...newTask(p, 0, "d"), status: "done" as const, ...p });
  const tasks = [
    done({ title: "a", completedAt: at(20, 10), deadlineAt: at(20, 12), categoryId: "uni", estimateMin: 60, actualMin: 90 }),
    done({ title: "b", completedAt: at(21, 10), deadlineAt: at(20, 12), categoryId: "uni", estimateMin: 30, actualMin: 45 }),
    done({ title: "c", completedAt: at(21, 11), categoryId: "uni", estimateMin: 30, actualMin: 45 }),
    done({ title: "d", completedAt: at(21, 12), categoryId: "home" }),
  ];
  const sessions = [{ taskId: tasks[0]!.id, endedAt: at(20, 10), minutes: 50 }, { taskId: null, endedAt: at(21, 9), minutes: 25 }];
  it("daily activity", () => {
    expect(dailyActivity(tasks, sessions, ["2026-12-20", "2026-12-21"], TZ)).toEqual([{ date: "2026-12-20", completed: 1, focusMin: 50 }, { date: "2026-12-21", completed: 3, focusMin: 25 }]);
  });
  it("time by category", () => {
    const r = timeByCategory(tasks, sessions, at(1, 0), at(31, 0));
    expect(r.map((c) => [c.categoryId, c.minutes, c.completed])).toEqual([["uni", 50, 3], [null, 25, 0], ["home", 0, 1]]);
  });
  it("estimate accuracy needs 3 tasks", () => {
    const r = estimateAccuracy(tasks);
    expect(r.map((x) => [x.categoryId, x.factor])).toEqual([["uni", 1.5]]);
  });
  it("summary", () => {
    const s = periodSummary(tasks, sessions, at(1, 0), at(31, 0), at(22, 0), TZ);
    expect([s.completed, s.onTime, s.withDeadline, s.focusMin, s.activeDays]).toEqual([4, 1, 2, 75, 2]);
  });
  it("briefing", () => {
    const b = dailyBriefing({ now: at(21, 8), tz: TZ, greeting: "Good morning", freeMin: 240, habitsDue: 2, tasks: [], items: [
      { key: "x", source: "block", refId: "x", rowId: "x", occurrenceAt: null, recurring: false, title: "Lecture", fixed: true, kind: "fixed", categoryId: null, done: false, location: null, start: at(21, 9), end: at(21, 10) },
      { key: "d", source: "deadline", refId: "d", rowId: "d", occurrenceAt: null, recurring: false, title: "Essay", fixed: true, kind: "deadline", categoryId: null, done: false, location: null, start: at(21, 17), end: at(21, 17) },
    ] });
    expect(b.lines).toEqual(["1 thing on your schedule; first, Lecture at 9:00 AM.", "Due today: Essay at 5:00 PM.", "About 4 h of free time left today.", "2 habits to tick off."]);
    expect(b.spoken.startsWith("Good morning. 1 thing")).toBe(true);
  });
});
