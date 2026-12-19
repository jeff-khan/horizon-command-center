/**
 * Busy/free time detection and deadline safety. Pure, deterministic.
 * Busy time comes from scheduled tasks now, and from calendar blocks and
 * weekly routines once those exist (Phase 5) — same Interval type.
 */
import { MINUTE } from "./time.js";
import { addLocalDays, fromZoned, toZoned } from "./zone.js";
import { isOpen } from "./tasks.js";
import type { Task } from "./model.js";

export interface Interval {
  start: number;
  end: number;
}

export interface BusyBlock extends Interval {
  title: string;
  /** fixed = never overlap; flexible = could move; task = time reserved for a task. */
  kind: "fixed" | "flexible" | "task" | "break";
  sourceId?: string;
}

export interface DayWindow {
  /** Minutes after local midnight the usable day starts/ends, e.g. 7:00 → 420. */
  startMin: number;
  endMin: number;
}

export const DEFAULT_DAY: DayWindow = { startMin: 7 * 60, endMin: 23 * 60 };

/** Remaining work on a task in minutes (estimate minus time already spent). */
export function remainingWorkMin(t: Task, defaultMin = 30): { minutes: number; assumed: boolean } {
  if (t.estimateMin == null) return { minutes: Math.max(0, defaultMin - t.actualMin), assumed: true };
  return { minutes: Math.max(0, t.estimateMin - t.actualMin), assumed: false };
}

/** Time a task occupies on the timeline, if it is scheduled. */
export function busyFromTasks(tasks: Task[]): BusyBlock[] {
  const out: BusyBlock[] = [];
  for (const t of tasks) {
    if (!isOpen(t) || t.startAt == null) continue;
    const end = t.flexibility === "fixed" && t.deadlineAt != null ? t.deadlineAt : t.startAt + (t.estimateMin ?? (t.deadlineAt != null ? (t.deadlineAt - t.startAt) / MINUTE : 30)) * MINUTE;
    if (end > t.startAt) out.push({ start: t.startAt, end, title: t.title, kind: t.flexibility === "fixed" ? "fixed" : "task", sourceId: t.id });
  }
  return out;
}

/** Merge overlapping or touching intervals. */
export function mergeIntervals<T extends Interval>(xs: T[]): Interval[] {
  const s = [...xs].sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const x of s) {
    const last = out[out.length - 1];
    if (last && x.start <= last.end) last.end = Math.max(last.end, x.end);
    else out.push({ start: x.start, end: x.end });
  }
  return out;
}

/** The usable-day windows (as instants) that intersect [from, to). */
export function dayWindows(from: number, to: number, tz: string, day: DayWindow = DEFAULT_DAY): Interval[] {
  const out: Interval[] = [];
  let d = toZoned(from, tz);
  let local = { year: d.year, month: d.month, day: d.day, hour: 0, minute: 0 };
  for (let i = 0; i < 400; i++) {
    const s = fromZoned({ ...local, hour: Math.floor(day.startMin / 60), minute: day.startMin % 60 }, tz);
    const endDay = day.endMin >= 24 * 60 ? addLocalDays(local, 1) : local;
    const em = day.endMin % (24 * 60);
    const e = fromZoned({ ...endDay, hour: Math.floor(em / 60), minute: em % 60 }, tz);
    if (s >= to) break;
    const a = Math.max(s, from);
    const b = Math.min(e, to);
    if (b > a) out.push({ start: a, end: b });
    local = addLocalDays(local, 1);
  }
  return out;
}

export interface FreeSlot extends Interval {
  minutes: number;
}

/** Free gaps inside the usable day, at least `minMinutes` long. */
export function freeSlots(busy: Interval[], from: number, to: number, tz: string, day: DayWindow = DEFAULT_DAY, minMinutes = 10): FreeSlot[] {
  const merged = mergeIntervals(busy.filter((b) => b.end > from && b.start < to));
  const out: FreeSlot[] = [];
  for (const w of dayWindows(from, to, tz, day)) {
    let cursor = w.start;
    for (const b of merged) {
      if (b.end <= cursor || b.start >= w.end) continue;
      if (b.start > cursor) push(cursor, Math.min(b.start, w.end));
      cursor = Math.max(cursor, b.end);
    }
    if (cursor < w.end) push(cursor, w.end);
  }
  return out;
  function push(a: number, b: number) {
    const minutes = Math.floor((b - a) / MINUTE);
    if (minutes >= minMinutes) out.push({ start: a, end: b, minutes });
  }
}

/** The busy block happening at `now`, if any. */
export function currentBlock<T extends Interval>(busy: T[], now: number): T | undefined {
  return busy.filter((b) => b.start <= now && b.end > now).sort((a, b) => a.end - b.end)[0];
}

// ---------------- deadline safety ----------------

export type RiskLevel = "none" | "on-track" | "start-soon" | "at-risk" | "overdue";

export interface DeadlineRisk {
  level: RiskLevel;
  /** Internal finish target = deadline − buffer. Never replaces the real deadline. */
  targetFinishAt: number | null;
  /** Latest time to start and still meet the target. */
  latestStartAt: number | null;
  remainingMin: number;
  estimateAssumed: boolean;
  bufferMin: number;
  message: string;
}

/**
 * How safe a deadline is, given remaining work and a safety buffer.
 * `historyFactor` (e.g. 1.4 if tasks like this usually take 40% longer) scales
 * the estimate; it comes from the Reality Check analytics when enough data exists.
 */
export function deadlineRisk(t: Task, now: number, bufferMin: number, historyFactor = 1): DeadlineRisk {
  const rw = remainingWorkMin(t);
  const remaining = Math.ceil(rw.minutes * Math.max(1, historyFactor));
  const base = { remainingMin: remaining, estimateAssumed: rw.assumed, bufferMin };
  if (!isOpen(t) || t.deadlineAt == null) return { ...base, level: "none", targetFinishAt: null, latestStartAt: null, message: "" };
  const target = t.deadlineAt - bufferMin * MINUTE;
  const latestStart = target - remaining * MINUTE;
  let level: RiskLevel;
  let message: string;
  if (t.deadlineAt <= now) {
    level = "overdue";
    message = "The deadline has passed.";
  } else if (now + remaining * MINUTE > t.deadlineAt) {
    level = "at-risk";
    message = `About ${fmtMin(remaining)} of work left, but only ${fmtMin((t.deadlineAt - now) / MINUTE)} until the deadline.`;
  } else if (latestStart <= now) {
    level = "at-risk";
    message = `Start now to finish ${fmtMin(bufferMin)} before the deadline.`;
  } else if (latestStart - now <= 24 * 60 * MINUTE) {
    level = "start-soon";
    message = `Start by ${clock(latestStart)} to finish with a ${fmtMin(bufferMin)} safety margin.`;
  } else {
    level = "on-track";
    message = "On track.";
  }
  if (rw.assumed && level !== "overdue") message += " (No estimate set, assuming 30 minutes.)";
  return { ...base, level, targetFinishAt: target, latestStartAt: latestStart, message };
}

export interface WorkloadCheck {
  /** Remaining work due in the window (minutes). */
  neededMin: number;
  /** Free time in the window (minutes). */
  freeMin: number;
  overloaded: boolean;
  tasks: number;
}

/** Is there enough free time before these deadlines to do the work? */
export function workloadCheck(tasks: Task[], busy: Interval[], now: number, until: number, tz: string, day: DayWindow = DEFAULT_DAY): WorkloadCheck {
  const due = tasks.filter((t) => isOpen(t) && t.deadlineAt != null && t.deadlineAt > now && t.deadlineAt <= until);
  const neededMin = due.reduce((n, t) => n + remainingWorkMin(t).minutes, 0);
  // Time reserved for these tasks themselves is not "busy" for this purpose.
  const ids = new Set(due.map((t) => t.id));
  const otherBusy = (busy as (Interval & { sourceId?: string })[]).filter((b) => !b.sourceId || !ids.has(b.sourceId));
  const freeMin = freeSlots(otherBusy, now, until, tz, day, 1).reduce((n, s) => n + s.minutes, 0);
  return { neededMin, freeMin, overloaded: neededMin > freeMin, tasks: due.length };
}

function fmtMin(m: number): string {
  m = Math.round(m);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

function clock(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(ms);
}

export { fmtMin as formatMinutes };
