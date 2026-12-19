/**
 * Recurrence rules (subset of RFC 5545 RRULE semantics, expanded in the user's zone).
 */
import { addLocalDays, daysInMonth, fromZoned, localWeekday, toZoned, type LocalDateTime } from "./zone.js";

export type Freq = "daily" | "weekly" | "monthly" | "yearly";

export interface RecurrenceRule {
  freq: Freq;
  /** Every N units. Default 1. */
  interval?: number;
  /** Weekly: which weekdays (0=Sun..6=Sat). Default: weekday of the first occurrence. */
  byWeekday?: number[];
  /** Stop after this instant (inclusive). */
  until?: number | null;
  /** Stop after this many occurrences. */
  count?: number | null;
  /** Skip these occurrence instants. */
  exdates?: number[];
}

/** Human summary, e.g. "Every 2 weeks on Mon, Wed". */
export function describeRule(rule: RecurrenceRule): string {
  const n = rule.interval ?? 1;
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[rule.freq];
  let s = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (rule.freq === "daily" && n === 1) s = "Daily";
  if (rule.freq === "weekly" && rule.byWeekday?.length) {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const days = [...rule.byWeekday].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    s += ` on ${days.map((d) => names[d]).join(", ")}`;
  }
  if (rule.count) s += `, ${rule.count} times`;
  return s;
}

/**
 * Expand occurrences of a rule anchored at `dtstart` (an instant) in zone `tz`,
 * returning instants in [from, to). Wall-clock time is preserved across DST.
 */
export function expandOccurrences(
  rule: RecurrenceRule,
  dtstart: number,
  tz: string,
  from: number,
  to: number,
  limit = 1000,
): number[] {
  const interval = Math.max(1, rule.interval ?? 1);
  const start = toZoned(dtstart, tz);
  const time = { hour: start.hour, minute: start.minute, second: start.second };
  const ex = new Set(rule.exdates ?? []);
  const out: number[] = [];
  let produced = 0;

  const emit = (l: LocalDateTime): boolean => {
    const t = fromZoned({ ...l, ...time }, tz);
    if (t < dtstart) return true;
    if (rule.until != null && t > rule.until) return false;
    if (rule.count != null && produced >= rule.count) return false;
    produced++;
    if (!ex.has(t) && t >= from && t < to) out.push(t);
    if (t >= to || out.length >= limit) return false;
    return true;
  };

  const base: LocalDateTime = { year: start.year, month: start.month, day: start.day, ...time };

  // Safety bound on iterations.
  for (let i = 0; i < 100_000; i++) {
    if (rule.freq === "daily") {
      if (!emit(addLocalDays(base, i * interval))) break;
    } else if (rule.freq === "weekly") {
      const days = rule.byWeekday?.length ? rule.byWeekday : [localWeekday(base)];
      // Week starts Monday for grouping.
      const mondayOffset = (localWeekday(base) + 6) % 7;
      const weekStart = addLocalDays(base, -mondayOffset + i * 7 * interval);
      const sorted = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      let cont = true;
      for (const wd of sorted) {
        if (!emit(addLocalDays(weekStart, (wd + 6) % 7))) {
          cont = false;
          break;
        }
      }
      if (!cont) break;
    } else if (rule.freq === "monthly") {
      const mIndex = base.month - 1 + i * interval;
      const year = base.year + Math.floor(mIndex / 12);
      const month = (mIndex % 12) + 1;
      // Months without this day are skipped (RFC 5545 behaviour).
      if (base.day > daysInMonth(year, month)) continue;
      if (!emit({ ...base, year, month })) break;
    } else {
      const year = base.year + i * interval;
      if (base.month === 2 && base.day === 29 && daysInMonth(year, 2) < 29) continue;
      if (!emit({ ...base, year })) break;
    }
  }
  return out;
}

/** Next occurrence strictly after `after`, or null. */
export function nextOccurrence(rule: RecurrenceRule, dtstart: number, tz: string, after: number): number | null {
  const horizon = after + 3 * 366 * 86400_000;
  const occ = expandOccurrences(rule, dtstart, tz, after + 1, horizon, 1);
  return occ[0] ?? null;
}
