/**
 * Habits and goals. Streaks are encouraging, not punishing: a day only counts
 * as missed once it has ended, rest days are never "missed", and the best
 * streak and recent consistency are shown alongside the current streak.
 */
import type { SyncMeta, Task } from "./model.js";
import { dateKey, parseDateKey } from "./routine.js";
import { addLocalDays, localWeekday } from "./zone.js";

export type HabitSchedule =
  | { kind: "daily" }
  /** Specific weekdays, 0 = Sunday. */
  | { kind: "days"; days: number[] }
  /** Any N days per week (Monday–Sunday). */
  | { kind: "weekly"; times: number };

export interface Habit extends SyncMeta {
  name: string;
  schedule: HabitSchedule;
  color: string | null;
  archived: boolean;
  sort: number;
}

export interface HabitLog extends SyncMeta {
  habitId: string;
  /** Local date "YYYY-MM-DD". */
  onDate: string;
  done: boolean;
}

export interface Milestone {
  id: string;
  title: string;
  done: boolean;
  /** Optional linked task: the milestone is done when the task is done. */
  taskId: string | null;
}

export interface Goal extends SyncMeta {
  title: string;
  why: string | null;
  /** "YYYY-MM-DD" or null. */
  targetDate: string | null;
  milestones: Milestone[];
  archived: boolean;
}

const shift = (key: string, days: number) => dateKey(addLocalDays({ ...parseDateKey(key), hour: 0, minute: 0 }, days));
const weekday = (key: string) => localWeekday(parseDateKey(key));
/** Monday of the week containing `key`. */
const weekStart = (key: string) => shift(key, -((weekday(key) + 6) % 7));

export function isScheduledOn(h: Habit, key: string): boolean {
  if (h.schedule.kind === "daily") return true;
  if (h.schedule.kind === "days") return h.schedule.days.includes(weekday(key));
  return true; // weekly target: any day counts
}

export interface HabitStats {
  doneToday: boolean;
  dueToday: boolean;
  /** Consecutive scheduled days (or weeks, for weekly targets) completed. */
  current: number;
  best: number;
  unit: "day" | "week";
  /** Last 7 days, oldest first. */
  last7: { date: string; scheduled: boolean; done: boolean }[];
  /** Share of scheduled days done in the last 30 days (0–1), or null if none were scheduled. */
  rate30: number | null;
  /** Weekly target: done so far this week. */
  thisWeek: number;
  message: string;
}

export function habitStats(h: Habit, logs: HabitLog[], today: string): HabitStats {
  const done = new Set(logs.filter((l) => l.habitId === h.id && l.done && l.deletedAt == null).map((l) => l.onDate));
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const d = shift(today, i - 6);
    return { date: d, scheduled: isScheduledOn(h, d), done: done.has(d) };
  });
  const firstLog = [...done].sort()[0];
  let sched = 0, hit = 0;
  for (let i = 0; i < 30; i++) {
    const d = shift(today, -i);
    if (!firstLog || d < firstLog) break; // don't count days before the habit was started
    if (d === today && !done.has(d)) continue; // today isn't over
    if (isScheduledOn(h, d) && h.schedule.kind !== "weekly") { sched++; if (done.has(d)) hit++; }
  }

  if (h.schedule.kind === "weekly") {
    const target = Math.max(1, h.schedule.times);
    const countWeek = (ws: string) => Array.from({ length: 7 }, (_, i) => shift(ws, i)).filter((d) => done.has(d)).length;
    const thisWs = weekStart(today);
    const thisWeek = countWeek(thisWs);
    let run = 0;
    for (let w = 1; w < 520; w++) {
      const ws = shift(thisWs, -7 * w);
      if (!firstLog || ws < weekStart(firstLog)) break;
      if (countWeek(ws) >= target) run++;
      else break;
    }
    const current = run + (thisWeek >= target ? 1 : 0);
    let best = current, r = 0;
    if (firstLog) {
      for (let ws = weekStart(firstLog); ws <= thisWs; ws = shift(ws, 7)) {
        if (countWeek(ws) >= target) { r++; best = Math.max(best, r); } else if (ws !== thisWs) r = 0;
      }
    }
    const left = Math.max(0, target - thisWeek);
    return {
      doneToday: done.has(today), dueToday: left > 0, current, best, unit: "week", last7, rate30: null, thisWeek,
      message: left === 0 ? `Done ${thisWeek} of ${target} this week. Nice.` : `${thisWeek} of ${target} this week; ${left} to go.`,
    };
  }

  // Daily / specific days: walk back over scheduled days.
  let current = 0;
  for (let i = 0; i < 800; i++) {
    const d = shift(today, -i);
    if (firstLog && d < firstLog) break;
    if (!isScheduledOn(h, d)) continue;
    if (done.has(d)) current++;
    else if (d === today) continue; // still time today
    else break;
  }
  let best = 0, run = 0;
  if (firstLog) {
    for (let d = firstLog; d <= today; d = shift(d, 1)) {
      if (!isScheduledOn(h, d)) continue;
      if (done.has(d)) { run++; best = Math.max(best, run); } else if (d !== today) run = 0;
    }
  }
  const dueToday = isScheduledOn(h, today);
  const rate30 = sched ? hit / sched : null;
  let message: string;
  if (!dueToday) message = "Rest day.";
  else if (done.has(today)) message = current > 1 ? `${current} in a row.` : "Done today.";
  else if (current > 0) message = `Keep your ${current}-day streak going.`;
  else if (rate30 != null && rate30 >= 0.5) message = `Done ${Math.round(rate30 * 100)}% of the time this month. Today is a fresh start.`;
  else message = "Today is a fresh start.";
  return { doneToday: done.has(today), dueToday, current, best: Math.max(best, current), unit: "day", last7, rate30, thisWeek: 0, message };
}

export function describeSchedule(s: HabitSchedule): string {
  if (s.kind === "daily") return "Every day";
  if (s.kind === "weekly") return `${s.times}× a week`;
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const d = [...s.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (d.length === 5 && [1, 2, 3, 4, 5].every((x) => d.includes(x))) return "Weekdays";
  return d.map((x) => names[x]).join(", ");
}

export interface GoalProgress {
  done: number;
  total: number;
  ratio: number;
  /** Days until target date (negative = past), or null. */
  daysLeft: number | null;
  next: Milestone | null;
}

export function goalProgress(g: Goal, tasks: Task[], today: string): GoalProgress {
  const isDone = (m: Milestone) => {
    if (m.taskId) {
      const t = tasks.find((x) => x.id === m.taskId);
      if (t) return t.status === "done";
    }
    return m.done;
  };
  const total = g.milestones.length;
  const done = g.milestones.filter(isDone).length;
  let daysLeft: number | null = null;
  if (g.targetDate) {
    const a = parseDateKey(today), b = parseDateKey(g.targetDate);
    daysLeft = Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86400_000);
  }
  return { done, total, ratio: total ? done / total : 0, daysLeft, next: g.milestones.find((m) => !isDone(m)) ?? null };
}
