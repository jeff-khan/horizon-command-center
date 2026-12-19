/**
 * Time & countdown engine.
 *
 * All values are derived from authoritative timestamps (epoch ms, UTC).
 * Nothing here ever decrements a counter: callers pass the current time
 * (`now`) and get back a freshly computed state.
 */

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface DurationParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/**
 * How to turn a sub-second remainder into whole seconds.
 * - `ceil` for time REMAINING: shows 00:00:00 only once the target is reached.
 * - `floor` for time ELAPSED: a stopwatch shows 1 s only after a full second.
 */
export type Rounding = "floor" | "ceil";

/** Split a non-negative duration (ms) into whole D/H/M/S. */
export function splitDuration(ms: number, rounding: Rounding = "floor"): DurationParts {
  const secs = ms / SECOND;
  const total = Math.max(0, rounding === "ceil" ? Math.ceil(secs - 1e-9) : Math.floor(secs));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `02 Days : 05 Hours : 34 Minutes : 18 Seconds` — always all four units. */
export function formatLong(ms: number, rounding: Rounding = "floor"): string {
  const p = splitDuration(ms, rounding);
  return `${pad(p.days)} Days : ${pad(p.hours)} Hours : ${pad(p.minutes)} Minutes : ${pad(p.seconds)} Seconds`;
}

/** Compact variant `02d 05:34:18` — still shows days and seconds. */
export function formatCompact(ms: number, rounding: Rounding = "floor"): string {
  const p = splitDuration(ms, rounding);
  return `${pad(p.days)}d ${pad(p.hours)}:${pad(p.minutes)}:${pad(p.seconds)}`;
}

/** Screen-reader phrasing, e.g. "2 days, 5 hours, 34 minutes". Seconds omitted unless < 1 minute. */
export function formatSpoken(ms: number, rounding: Rounding = "floor"): string {
  const p = splitDuration(ms, rounding);
  const parts: string[] = [];
  const add = (n: number, unit: string) => {
    if (n > 0) parts.push(`${n} ${unit}${n === 1 ? "" : "s"}`);
  };
  add(p.days, "day");
  add(p.hours, "hour");
  add(p.minutes, "minute");
  if (parts.length === 0) add(p.seconds, "second");
  return parts.length ? parts.join(", ") : "0 seconds";
}

export type CountdownState =
  | "upcoming"
  | "starting-now"
  | "in-progress"
  | "overdue"
  | "completed";

export interface TimedItem {
  /** When the item starts (epoch ms). Optional for pure deadlines. */
  startAt?: number | null;
  /** When it ends / is due (epoch ms). */
  endAt?: number | null;
  /** Completion time (epoch ms) if completed. */
  completedAt?: number | null;
  /**
   * `event` = has a start and end (class, meeting, time block): after endAt it is simply past.
   * `deadline` = a task that must be done by endAt: after endAt it is overdue until completed.
   */
  kind: "event" | "deadline";
}

export interface CountdownOptions {
  /** Window before start in which the state is "starting-now". Default 60 s. */
  startingNowWindowMs?: number;
}

export interface CountdownView {
  state: CountdownState;
  /** Time until the next relevant boundary (start, or end/deadline). 0 if none. */
  remainingMs: number;
  /** Elapsed since start for in-progress items, or since deadline for overdue items. */
  elapsedMs: number;
  /** For in-progress items with a known end: total duration. */
  totalMs: number | null;
  /** 0..1 progress through the active window (in-progress only), else null. */
  progress: number | null;
  /** The timestamp the remaining time counts toward. */
  target: number | null;
  /** Past event that was never marked complete (event kind only). */
  ended: boolean;
}

/**
 * Compute the live countdown view of an item at `now`.
 * Pure function: same inputs → same output, on every device.
 */
export function countdown(item: TimedItem, now: number, opts: CountdownOptions = {}): CountdownView {
  const window = opts.startingNowWindowMs ?? MINUTE;
  const start = item.startAt ?? null;
  const end = item.endAt ?? null;
  const base: CountdownView = {
    state: "upcoming",
    remainingMs: 0,
    elapsedMs: 0,
    totalMs: start !== null && end !== null ? Math.max(0, end - start) : null,
    progress: null,
    target: null,
    ended: false,
  };

  if (item.completedAt != null) {
    return { ...base, state: "completed", target: item.completedAt };
  }

  // Before start.
  if (start !== null && now < start) {
    const remaining = start - now;
    return {
      ...base,
      state: remaining <= window ? "starting-now" : "upcoming",
      remainingMs: remaining,
      target: start,
    };
  }

  // Started (or no start) and before end.
  if (end !== null && now < end) {
    if (start !== null) {
      const total = Math.max(1, end - start);
      return {
        ...base,
        state: "in-progress",
        remainingMs: end - now,
        elapsedMs: now - start,
        progress: Math.min(1, Math.max(0, (now - start) / total)),
        target: end,
      };
    }
    return { ...base, state: "upcoming", remainingMs: end - now, target: end };
  }

  // Past the end.
  if (end !== null) {
    if (item.kind === "deadline") {
      return { ...base, state: "overdue", elapsedMs: now - end, target: end };
    }
    return { ...base, state: "completed", ended: true, target: end };
  }

  // Start only, already started, no end: in progress, count up.
  if (start !== null) {
    return { ...base, state: "in-progress", elapsedMs: now - start, target: null };
  }
  return base;
}
