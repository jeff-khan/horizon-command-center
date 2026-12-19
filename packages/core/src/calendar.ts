/**
 * Calendar: time blocks (one-off or repeating), merged with scheduled tasks,
 * deadlines and weekly-routine activities into one list of items. Also the
 * pieces the views need: conflicts, side-by-side lanes, and date grids.
 */
import type { ReminderConfig, SyncMeta, Task } from "./model.js";
import { expandOccurrences, type RecurrenceRule } from "./recurrence.js";
import type { RoutineOccurrence } from "./routine.js";
import { dateKey } from "./routine.js";
import type { BusyBlock, Interval } from "./schedule.js";
import { isOpen } from "./tasks.js";
import { MINUTE } from "./time.js";
import { addLocalDays, daysInMonth, fromZoned, localWeekday, toZoned, type LocalDateTime } from "./zone.js";

export type BlockKind = "fixed" | "flexible" | "break" | "focus" | "task";

export interface TimeBlock extends SyncMeta {
  kind: BlockKind;
  title: string;
  taskId: string | null;
  categoryId: string | null;
  startAt: number;
  endAt: number;
  /** Zone the block was created in; repeats keep their wall-clock time there. */
  timeZone: string;
  recurrence: RecurrenceRule | null;
  /** On an exception row: the repeating block it belongs to. */
  seriesId: string | null;
  /** On an exception row: which occurrence (original start instant) it replaces. */
  overridesOccurrenceAt: number | null;
  location: string | null;
  description: string | null;
  reminders: ReminderConfig[];
}

export type ItemSource = "task" | "block" | "routine" | "deadline";

export interface CalendarItem extends Interval {
  /** Unique per occurrence. */
  key: string;
  source: ItemSource;
  /** Task id, block id (the series for a repeating block) or routine activity id. */
  refId: string;
  /** The stored row this item comes from (an exception row for a changed occurrence). */
  rowId: string;
  /** For an occurrence of a repeating block: its original start. */
  occurrenceAt: number | null;
  recurring: boolean;
  title: string;
  fixed: boolean;
  kind: BlockKind | "routine" | "deadline";
  categoryId: string | null;
  done: boolean;
  location: string | null;
}

/** Occurrences of time blocks in [from, to), applying exceptions. */
export function expandBlocks(blocks: TimeBlock[], from: number, to: number, tz: string): CalendarItem[] {
  const live = blocks.filter((b) => b.deletedAt == null);
  const overrides = new Map<string, Set<number>>();
  for (const b of live)
    if (b.seriesId && b.overridesOccurrenceAt != null) {
      const s = overrides.get(b.seriesId) ?? new Set<number>();
      s.add(b.overridesOccurrenceAt);
      overrides.set(b.seriesId, s);
    }
  const out: CalendarItem[] = [];
  for (const b of live) {
    const dur = b.endAt - b.startAt;
    if (dur <= 0) continue;
    const base = {
      source: "block" as const,
      title: b.title,
      fixed: b.kind === "fixed",
      kind: b.kind,
      categoryId: b.categoryId,
      done: false,
      location: b.location,
    };
    if (b.recurrence && !b.seriesId) {
      const skip = overrides.get(b.id);
      for (const occ of expandOccurrences(b.recurrence, b.startAt, b.timeZone || tz, from - dur, to)) {
        if (skip?.has(occ)) continue;
        if (occ + dur <= from) continue;
        out.push({ ...base, key: `b:${b.id}:${occ}`, refId: b.id, rowId: b.id, occurrenceAt: occ, recurring: true, start: occ, end: occ + dur });
      }
    } else if (b.endAt > from && b.startAt < to) {
      out.push({
        ...base,
        key: `b:${b.id}`,
        refId: b.seriesId ?? b.id,
        rowId: b.id,
        occurrenceAt: b.overridesOccurrenceAt,
        recurring: b.seriesId != null,
        start: b.startAt,
        end: b.endAt,
      });
    }
  }
  return out;
}

/** Scheduled tasks as items, plus a deadline marker for open tasks with a deadline. */
export function taskItems(tasks: Task[], from: number, to: number, opts: { includeDone?: boolean } = {}): CalendarItem[] {
  const out: CalendarItem[] = [];
  for (const t of tasks) {
    if (t.deletedAt != null || t.status === "archived") continue;
    const done = t.status === "done";
    if (done && !opts.includeDone) continue;
    if (t.startAt != null) {
      const end =
        t.flexibility === "fixed" && t.deadlineAt != null && t.deadlineAt > t.startAt
          ? t.deadlineAt
          : t.startAt + (t.estimateMin ?? 30) * MINUTE;
      if (end > from && t.startAt < to)
        out.push({ key: `t:${t.id}`, source: "task", refId: t.id, rowId: t.id, occurrenceAt: null, recurring: t.recurrence != null, title: t.title, fixed: t.flexibility === "fixed", kind: "task", categoryId: t.categoryId, done, location: null, start: t.startAt, end });
    }
    if (t.deadlineAt != null && !done && t.deadlineAt >= from && t.deadlineAt < to && !(t.flexibility === "fixed" && t.startAt != null))
      out.push({ key: `d:${t.id}`, source: "deadline", refId: t.id, rowId: t.id, occurrenceAt: null, recurring: false, title: t.title, fixed: true, kind: "deadline", categoryId: t.categoryId, done, location: null, start: t.deadlineAt, end: t.deadlineAt });
  }
  return out;
}

export function routineItems(occ: RoutineOccurrence[]): CalendarItem[] {
  return occ.map((o) => ({
    key: `r:${o.activityId}:${o.start}`,
    source: "routine",
    refId: o.activityId,
    rowId: o.activityId,
    occurrenceAt: o.start,
    recurring: true,
    title: o.title,
    fixed: o.isFixed,
    kind: "routine",
    categoryId: o.categoryId,
    done: false,
    location: o.location,
    start: o.start,
    end: o.end,
  }));
}

/** Items that take up time, as busy blocks for the free-time engine. */
export function busyFromItems(items: CalendarItem[]): BusyBlock[] {
  return items
    .filter((i) => i.end > i.start && !i.done && i.source !== "deadline")
    .map((i) => ({
      start: i.start,
      end: i.end,
      title: i.title,
      kind: i.kind === "break" ? "break" : i.source === "task" ? (i.fixed ? "fixed" : "task") : i.fixed ? "fixed" : "flexible",
      sourceId: i.refId,
    }));
}

export interface Conflict {
  a: CalendarItem;
  b: CalendarItem;
  /** Both fixed: something has to give. Otherwise one of them can move. */
  severity: "hard" | "soft";
  overlapMin: number;
}

/** Overlapping items (deadline markers and breaks are ignored). */
export function findConflicts(items: CalendarItem[]): Conflict[] {
  const xs = items.filter((i) => i.end > i.start && !i.done && i.source !== "deadline" && i.kind !== "break").sort((a, b) => a.start - b.start);
  const out: Conflict[] = [];
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i]!;
    for (let j = i + 1; j < xs.length; j++) {
      const b = xs[j]!;
      if (b.start >= a.end) break;
      const overlap = Math.min(a.end, b.end) - b.start;
      if (overlap <= 0) continue;
      out.push({ a, b, severity: a.fixed && b.fixed ? "hard" : "soft", overlapMin: Math.round(overlap / MINUTE) });
    }
  }
  return out;
}

export interface Placed<T extends Interval> {
  item: T;
  lane: number;
  lanes: number;
}

/** Side-by-side columns for overlapping items in one day column. */
export function layoutLanes<T extends Interval>(items: T[]): Placed<T>[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Placed<T>[] = [];
  let cluster: Placed<T>[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const p of cluster) p.lanes = laneEnds.length;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };
  for (const it of sorted) {
    const end = Math.max(it.end, it.start + 15 * MINUTE);
    if (it.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((e) => e <= it.start);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else laneEnds[lane] = end;
    cluster.push({ item: it, lane, lanes: 0 });
    clusterEnd = Math.max(clusterEnd, end);
  }
  flush();
  return out;
}

export interface GridDay {
  year: number;
  month: number;
  day: number;
  key: string;
  inMonth: boolean;
  weekday: number;
}

/** 6×7 month grid starting on `weekStartsOn` (1 = Monday). */
export function monthGrid(year: number, month: number, weekStartsOn = 1): GridDay[] {
  const first = { year, month, day: 1, hour: 0, minute: 0 };
  const lead = (localWeekday(first) - weekStartsOn + 7) % 7;
  const start = addLocalDays(first, -lead);
  const out: GridDay[] = [];
  for (let i = 0; i < 42; i++) {
    const d = addLocalDays(start, i);
    out.push({ year: d.year, month: d.month, day: d.day, key: dateKey(d), inMonth: d.month === month, weekday: localWeekday(d) });
  }
  return out;
}

/** The 7 local dates of the week containing `ms`. */
export function weekDates(ms: number, tz: string, weekStartsOn = 1): LocalDateTime[] {
  const z = toZoned(ms, tz);
  const base = { year: z.year, month: z.month, day: z.day, hour: 0, minute: 0 };
  const lead = (localWeekday(base) - weekStartsOn + 7) % 7;
  const start = addLocalDays(base, -lead);
  return Array.from({ length: 7 }, (_, i) => addLocalDays(start, i));
}

/** Instant range [start, end) covering a local date. */
export function dayRange(l: Pick<LocalDateTime, "year" | "month" | "day">, tz: string): Interval {
  const d = { year: l.year, month: l.month, day: l.day, hour: 0, minute: 0 };
  return { start: fromZoned(d, tz), end: fromZoned(addLocalDays(d, 1), tz) };
}

export { daysInMonth };

/** Move an item by `deltaMs`, snapped to `snapMin` minutes in local time. */
export function snap(ms: number, snapMin = 15): number {
  const step = snapMin * MINUTE;
  return Math.round(ms / step) * step;
}

/** Whether a task's planned time is entirely in the past while it is still open. */
export function isMissed(t: Task, now: number): boolean {
  if (!isOpen(t) || t.startAt == null) return false;
  if (t.status === "active") return false;
  const end = t.startAt + (t.estimateMin ?? 30) * MINUTE;
  return end <= now;
}
