/**
 * Analytics and the daily briefing. Pure functions over local data.
 */
import type { CalendarItem } from "./calendar.js";
import type { Task } from "./model.js";
import { dateKey } from "./routine.js";
import { formatMinutes } from "./schedule.js";
import { isOpen } from "./tasks.js";
import { toZoned } from "./zone.js";

/** A finished focus session, reduced to what analytics needs. */
export interface FocusSession {
  taskId: string | null;
  endedAt: number;
  minutes: number;
}

export interface DayCount {
  date: string;
  completed: number;
  focusMin: number;
}

/** Completed tasks and focus minutes per local day for the given date keys. */
export function dailyActivity(tasks: Task[], sessions: FocusSession[], days: string[], tz: string): DayCount[] {
  const idx = new Map(days.map((d, i) => [d, i]));
  const out: DayCount[] = days.map((date) => ({ date, completed: 0, focusMin: 0 }));
  for (const t of tasks) {
    if (t.deletedAt != null || t.completedAt == null) continue;
    const i = idx.get(dateKey(toZoned(t.completedAt, tz)));
    if (i != null) out[i]!.completed++;
  }
  for (const s of sessions) {
    const i = idx.get(dateKey(toZoned(s.endedAt, tz)));
    if (i != null) out[i]!.focusMin += s.minutes;
  }
  for (const d of out) d.focusMin = Math.round(d.focusMin);
  return out;
}

export interface CategoryTime {
  categoryId: string | null;
  minutes: number;
  completed: number;
}

/** Focus minutes and completions per category in [from, to). */
export function timeByCategory(tasks: Task[], sessions: FocusSession[], from: number, to: number): CategoryTime[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const m = new Map<string | null, CategoryTime>();
  const get = (c: string | null) => m.get(c) ?? (m.set(c, { categoryId: c, minutes: 0, completed: 0 }), m.get(c)!);
  for (const s of sessions) {
    if (s.endedAt < from || s.endedAt >= to) continue;
    get(s.taskId ? (byId.get(s.taskId)?.categoryId ?? null) : null).minutes += s.minutes;
  }
  for (const t of tasks) if (t.deletedAt == null && t.completedAt != null && t.completedAt >= from && t.completedAt < to) get(t.categoryId).completed++;
  return [...m.values()].map((c) => ({ ...c, minutes: Math.round(c.minutes) })).sort((a, b) => b.minutes - a.minutes || b.completed - a.completed);
}

export interface EstimateAccuracy {
  categoryId: string | null;
  tasks: number;
  estimatedMin: number;
  actualMin: number;
  /** actual / estimated; 1.3 = takes 30% longer than planned. */
  factor: number;
}

/**
 * "Reality check": how long tasks really take versus the estimate, per
 * category. Needs at least `minTasks` finished tasks with both numbers.
 */
export function estimateAccuracy(tasks: Task[], minTasks = 3): EstimateAccuracy[] {
  const m = new Map<string | null, { n: number; e: number; a: number }>();
  for (const t of tasks) {
    if (t.deletedAt != null || t.status !== "done" || !t.estimateMin || t.actualMin <= 0) continue;
    const v = m.get(t.categoryId) ?? { n: 0, e: 0, a: 0 };
    v.n++; v.e += t.estimateMin; v.a += t.actualMin;
    m.set(t.categoryId, v);
  }
  return [...m]
    .filter(([, v]) => v.n >= minTasks)
    .map(([categoryId, v]) => ({ categoryId, tasks: v.n, estimatedMin: v.e, actualMin: v.a, factor: v.a / v.e }))
    .sort((a, b) => b.factor - a.factor);
}

export interface Summary {
  completed: number;
  onTime: number;
  withDeadline: number;
  overdueNow: number;
  focusMin: number;
  /** Days with at least one completion. */
  activeDays: number;
}

export function periodSummary(tasks: Task[], sessions: FocusSession[], from: number, to: number, now: number, tz: string): Summary {
  const done = tasks.filter((t) => t.deletedAt == null && t.completedAt != null && t.completedAt >= from && t.completedAt < to);
  const dl = done.filter((t) => t.deadlineAt != null);
  return {
    completed: done.length,
    onTime: dl.filter((t) => t.completedAt! <= t.deadlineAt!).length,
    withDeadline: dl.length,
    overdueNow: tasks.filter((t) => isOpen(t) && t.deadlineAt != null && t.deadlineAt <= now).length,
    focusMin: Math.round(sessions.filter((s) => s.endedAt >= from && s.endedAt < to).reduce((n, s) => n + s.minutes, 0)),
    activeDays: new Set(done.map((t) => dateKey(toZoned(t.completedAt!, tz)))).size,
  };
}

export interface Briefing {
  /** Short lines for the screen. */
  lines: string[];
  /** One paragraph to read aloud. */
  spoken: string;
}

/**
 * Morning (or any time) briefing: what's happening today, what's due,
 * what's overdue, and how much free time there is.
 */
export function dailyBriefing(o: {
  now: number;
  tz: string;
  greeting: string;
  items: CalendarItem[];
  tasks: Task[];
  freeMin: number;
  habitsDue: number;
}): Briefing {
  const { now, tz } = o;
  const hm = (ms: number) => { const z = toZoned(ms, tz); const h = z.hour % 12 || 12; return `${h}:${String(z.minute).padStart(2, "0")} ${z.hour < 12 ? "AM" : "PM"}`; };
  const timed = o.items.filter((i) => i.source !== "deadline" && !i.done && i.end > now && i.source !== "routine");
  const fixedRoutine = o.items.filter((i) => i.source === "routine" && i.fixed && i.end > now);
  const due = o.items.filter((i) => i.source === "deadline" && i.start > now);
  const overdue = o.tasks.filter((t) => isOpen(t) && t.deadlineAt != null && t.deadlineAt <= now);
  const lines: string[] = [];
  const events = [...timed, ...fixedRoutine].sort((a, b) => a.start - b.start);
  if (events.length) {
    const first = events.find((e) => e.start > now) ?? events[0]!;
    lines.push(`${events.length} thing${events.length === 1 ? "" : "s"} on your schedule${first.start > now ? `; first, ${first.title} at ${hm(first.start)}` : `; now, ${first.title} until ${hm(first.end)}`}.`);
  } else lines.push("Nothing scheduled for the rest of today.");
  if (due.length) lines.push(`Due today: ${due.slice(0, 3).map((d) => `${d.title} at ${hm(d.start)}`).join(", ")}${due.length > 3 ? `, and ${due.length - 3} more` : ""}.`);
  if (overdue.length) lines.push(`${overdue.length} overdue: ${overdue.slice(0, 2).map((t) => t.title).join(", ")}${overdue.length > 2 ? "…" : ""}.`);
  lines.push(o.freeMin > 0 ? `About ${formatMinutes(o.freeMin)} of free time left today.` : "No free time left in today's window.");
  if (o.habitsDue > 0) lines.push(`${o.habitsDue} habit${o.habitsDue === 1 ? "" : "s"} to tick off.`);
  return { lines, spoken: `${o.greeting}. ${lines.join(" ")}` };
}
