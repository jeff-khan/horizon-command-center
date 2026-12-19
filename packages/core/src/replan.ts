/**
 * Re-planning. Everything here returns PROPOSALS; nothing is applied until the
 * user approves. Deadlines are never changed: only planned start times move.
 */
import { isMissed } from "./calendar.js";
import type { Task } from "./model.js";
import { DEFAULT_DAY, formatMinutes, freeSlots, mergeIntervals, remainingWorkMin, type DayWindow, type Interval } from "./schedule.js";
import { blockers, isOpen, priorityOf } from "./tasks.js";
import { MINUTE } from "./time.js";

export interface MoveProposal {
  taskId: string;
  title: string;
  /** Current planned start (null = not scheduled yet). */
  fromStart: number | null;
  toStart: number;
  minutes: number;
  reason: string;
}

export interface Unplaced {
  taskId: string;
  title: string;
  minutes: number;
  reason: string;
}

export interface PlanResult {
  moves: MoveProposal[];
  unplaced: Unplaced[];
}

export interface PlanOptions {
  day?: DayWindow;
  bufferFor?: (t: Task) => number;
  /** Gap kept between planned items, minutes. Default 5. */
  gapMin?: number;
  /** Only plan tasks with these ids (e.g. the carry-forward list). */
  only?: Set<string>;
  /** Include open tasks that have no deadline and no start. Default true. */
  includeUndated?: boolean;
  /** Most tasks to plan. Default 12. */
  max?: number;
}

/** Open tasks whose planned time passed without being done. */
export function missedTasks(tasks: Task[], now: number): Task[] {
  return tasks.filter((t) => t.deletedAt == null && isMissed(t, now));
}

/**
 * Place unscheduled (and missed) tasks into free time between `from` and `until`,
 * highest priority first, each before its deadline minus its safety buffer.
 * `busy` must NOT include the tasks being planned.
 */
export function planTasks(tasks: Task[], busy: Interval[], from: number, until: number, tz: string, opts: PlanOptions = {}): PlanResult {
  const day = opts.day ?? DEFAULT_DAY;
  const gap = (opts.gapMin ?? 5) * MINUTE;
  const buffer = opts.bufferFor ?? (() => 0);
  const live = tasks.filter((t) => t.deletedAt == null);
  const candidates = live
    .filter((t) => isOpen(t) && t.status !== "active" && t.status !== "waiting" && t.status !== "parked")
    .filter((t) => t.flexibility !== "fixed")
    .filter((t) => (opts.only ? opts.only.has(t.id) : t.startAt == null || isMissed(t, from)))
    .filter((t) => opts.includeUndated !== false || t.deadlineAt != null || opts.only?.has(t.id))
    .filter((t) => blockers(t, live).length === 0)
    .filter((t) => remainingWorkMin(t).minutes > 0)
    .map((t) => ({ t, p: priorityOf(t, live, from) }))
    .sort((a, b) => b.p.score - a.p.score || (a.t.deadlineAt ?? Infinity) - (b.t.deadlineAt ?? Infinity))
    .slice(0, opts.max ?? 12);

  const taken: Interval[] = busy.map((b) => ({ start: b.start, end: b.end }));
  const moves: MoveProposal[] = [];
  const unplaced: Unplaced[] = [];
  for (const { t, p } of candidates) {
    const minutes = remainingWorkMin(t).minutes;
    const latestEnd = t.deadlineAt != null ? Math.min(until, t.deadlineAt - buffer(t) * MINUTE) : until;
    const slots = freeSlots(mergeIntervals(taken), from, until, tz, day, 1);
    const slot = slots.find((s) => s.start + minutes * MINUTE <= Math.min(s.end, latestEnd));
    const missed = isMissed(t, from);
    if (!slot) {
      const before = slots.filter((s) => s.start < latestEnd).map((s) => Math.floor((Math.min(s.end, latestEnd) - s.start) / MINUTE));
      const biggest = before.length ? Math.max(...before) : 0;
      unplaced.push({
        taskId: t.id,
        title: t.title,
        minutes,
        reason:
          biggest > 0
            ? `Needs ${formatMinutes(minutes)}; the biggest gap ${t.deadlineAt != null ? "before its deadline" : "in this period"} is ${formatMinutes(biggest)}. Split it into steps or free up time.`
            : `No free time ${t.deadlineAt != null ? "before its deadline" : "in this period"}.`,
      });
      continue;
    }
    const start = slot.start;
    taken.push({ start, end: start + minutes * MINUTE + gap });
    moves.push({
      taskId: t.id,
      title: t.title,
      fromStart: t.startAt,
      toStart: start,
      minutes,
      reason: missed ? `Missed earlier; next free ${formatMinutes(minutes)}.` : p.level === "critical" || p.level === "high" ? `${cap(p.level)} priority.` : t.deadlineAt != null ? "Fits before its deadline." : "Fits in a free gap.",
    });
  }
  return { moves, unplaced };
}

export interface ResetResult {
  /** Must-do today: fixed, critical, or due within the day. */
  keep: Task[];
  /** Flexible work moved to later days. */
  moves: MoveProposal[];
  /** Work that still cannot fit anywhere before its deadline. */
  unplaced: Unplaced[];
  freedMin: number;
}

/**
 * Emergency reset for an overloaded day: keep what must happen today, and
 * propose moving everything else that is planned for today to later free time.
 */
export function emergencyReset(tasks: Task[], busyWithoutTasks: Interval[], now: number, todayEnd: number, tz: string, opts: PlanOptions & { horizonDays?: number } = {}): ResetResult {
  const live = tasks.filter((t) => t.deletedAt == null && isOpen(t));
  const plannedToday = live.filter((t) => t.startAt != null && t.startAt < todayEnd && (t.startAt >= now || isMissed(t, now)));
  const mustDo = (t: Task) =>
    t.flexibility === "fixed" ||
    t.deadlineCriticality === "high" ||
    t.importance === 1 ||
    (t.deadlineAt != null && t.deadlineAt <= todayEnd + 12 * 60 * MINUTE) ||
    t.status === "active";
  const keep = plannedToday.filter(mustDo);
  const move = plannedToday.filter((t) => !mustDo(t));
  const keepBusy = keep
    .filter((t) => t.startAt != null)
    .map((t) => ({ start: t.startAt!, end: t.startAt! + remainingWorkMin(t).minutes * MINUTE }));
  const until = todayEnd + (opts.horizonDays ?? 7) * 24 * 60 * MINUTE;
  const plan = planTasks(live, [...busyWithoutTasks, ...keepBusy], todayEnd, until, tz, { ...opts, only: new Set(move.map((t) => t.id)), max: 50 });
  for (const m of plan.moves) m.reason = "Moved off today to make room.";
  return { keep, moves: plan.moves, unplaced: plan.unplaced, freedMin: move.reduce((n, t) => n + remainingWorkMin(t).minutes, 0) };
}

export interface PostponeInsight {
  task: Task;
  count: number;
  advice: string;
}

/** Tasks the user keeps postponing, with one concrete suggestion each. */
export function postponementInsights(tasks: Task[], min = 3): PostponeInsight[] {
  return tasks
    .filter((t) => t.deletedAt == null && isOpen(t) && t.postponeCount >= min)
    .sort((a, b) => b.postponeCount - a.postponeCount)
    .map((t) => {
      let advice: string;
      if ((t.estimateMin ?? 0) >= 120 && t.subtasks.length === 0) advice = "It may feel too big. Break it into steps of under an hour.";
      else if (t.estimateMin == null) advice = "Add an estimate so it can be fitted into a free gap.";
      else if (t.deadlineAt == null) advice = "With no deadline it keeps slipping. Give it one, or decide to drop it.";
      else if (t.startAt == null) advice = "Book a fixed time for it in the calendar.";
      else advice = "Try doing it first thing, before anything else.";
      return { task: t, count: t.postponeCount, advice };
    });
}

export interface DayPlanSummary {
  start: number;
  end: number;
  freeMin: number;
  busyMin: number;
  /** Remaining work on tasks due that day. */
  dueMin: number;
  dueCount: number;
  status: "light" | "ok" | "heavy" | "overloaded";
}

/** Next days at a glance: free time vs work due. `days` are local-day ranges. */
export function weekPlan(tasks: Task[], busy: Interval[], days: Interval[], tz: string, now: number, day: DayWindow = DEFAULT_DAY): DayPlanSummary[] {
  const open = tasks.filter((t) => t.deletedAt == null && isOpen(t));
  return days.map((d) => {
    const from = Math.max(d.start, now);
    const windowMin = from < d.end ? freeSlots([], from, d.end, tz, day, 1).reduce((n, s) => n + s.minutes, 0) : 0;
    const freeMin = from < d.end ? freeSlots(busy, from, d.end, tz, day, 1).reduce((n, s) => n + s.minutes, 0) : 0;
    const due = open.filter((t) => t.deadlineAt != null && t.deadlineAt >= d.start && t.deadlineAt < d.end);
    const dueMin = due.reduce((n, t) => n + remainingWorkMin(t).minutes, 0);
    const ratio = freeMin === 0 ? (dueMin > 0 ? Infinity : 0) : dueMin / freeMin;
    const status = ratio > 1 ? "overloaded" : ratio > 0.7 ? "heavy" : windowMin > 0 && freeMin / windowMin < 0.25 ? "heavy" : ratio > 0.2 ? "ok" : "light";
    return { start: d.start, end: d.end, freeMin, busyMin: windowMin - freeMin, dueMin, dueCount: due.length, status };
  });
}

export interface WeekReview {
  completed: number;
  onTime: number;
  late: number;
  overdueNow: number;
  /** Over completed tasks that had an estimate. */
  estimatedMin: number;
  actualMin: number;
  postponedTasks: number;
  focusMin: number;
  byCategory: { categoryId: string | null; count: number }[];
  headline: string;
}

export function weekReview(tasks: Task[], from: number, to: number, now: number, focusMin = 0): WeekReview {
  const live = tasks.filter((t) => t.deletedAt == null);
  const done = live.filter((t) => t.completedAt != null && t.completedAt >= from && t.completedAt < to);
  const withDl = done.filter((t) => t.deadlineAt != null);
  const onTime = withDl.filter((t) => t.completedAt! <= t.deadlineAt!).length;
  const est = done.filter((t) => t.estimateMin != null && t.actualMin > 0);
  const estimatedMin = est.reduce((n, t) => n + t.estimateMin!, 0);
  const actualMin = est.reduce((n, t) => n + t.actualMin, 0);
  const cats = new Map<string | null, number>();
  for (const t of done) cats.set(t.categoryId, (cats.get(t.categoryId) ?? 0) + 1);
  const overdueNow = live.filter((t) => isOpen(t) && t.deadlineAt != null && t.deadlineAt <= now).length;
  const postponedTasks = live.filter((t) => t.postponeCount > 0 && t.updatedAt >= from && t.updatedAt < to).length;
  let headline = done.length === 0 ? "No tasks completed this week yet." : `${done.length} task${done.length === 1 ? "" : "s"} completed`;
  if (withDl.length) headline += `, ${onTime} of ${withDl.length} on time`;
  if (done.length) headline += ".";
  if (estimatedMin > 0 && actualMin > estimatedMin * 1.2) headline += ` Tasks took about ${Math.round((actualMin / estimatedMin - 1) * 100)}% longer than estimated.`;
  return {
    completed: done.length,
    onTime,
    late: withDl.length - onTime,
    overdueNow,
    estimatedMin,
    actualMin,
    postponedTasks,
    focusMin,
    byCategory: [...cats].map(([categoryId, count]) => ({ categoryId, count })).sort((a, b) => b.count - a.count),
    headline,
  };
}

function cap(s: string) {
  return s[0]!.toUpperCase() + s.slice(1);
}
