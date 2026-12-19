/**
 * Minimal, dependency-free time-zone helpers built on Intl.
 * Used to expand recurring schedules in the user's zone so that
 * "every Monday 09:00" stays at 09:00 local across daylight-saving changes.
 */

export interface LocalDateTime {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second?: number;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock parts of an instant in a zone. weekday: 0=Sunday. */
export function toZoned(ms: number, tz: string): LocalDateTime & { weekday: number; second: number } {
  const parts: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WD[parts.weekday!] ?? 0,
  };
}

/** Offset (ms) of the zone from UTC at an instant: local = utc + offset. */
export function zoneOffset(ms: number, tz: string): number {
  const z = toZoned(ms, tz);
  const asUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Instant for a wall-clock time in a zone.
 * Nonexistent times (spring-forward gap) move forward by the gap;
 * ambiguous times (fall-back overlap) resolve to the earlier instant.
 */
export function fromZoned(l: LocalDateTime, tz: string): number {
  const naive = Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute, l.second ?? 0);
  // Candidate offsets around this time.
  const o1 = zoneOffset(naive - 12 * 3600_000, tz);
  const o2 = zoneOffset(naive + 12 * 3600_000, tz);
  const candidates = [...new Set([o1, o2])]
    .map((o) => naive - o)
    .filter((t) => {
      const z = toZoned(t, tz);
      return z.year === l.year && z.month === l.month && z.day === l.day && z.hour === l.hour && z.minute === l.minute;
    })
    .sort((a, b) => a - b);
  if (candidates.length) return candidates[0]!;
  // In a gap: use the pre-transition offset, which lands after the gap.
  return naive - Math.min(o1, o2);
}

/** Add calendar days to a local date (handles month/year rollover). */
export function addLocalDays(l: LocalDateTime, days: number): LocalDateTime {
  const d = new Date(Date.UTC(l.year, l.month - 1, l.day + days));
  return { ...l, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Weekday (0=Sun) of a local calendar date. */
export function localWeekday(l: Pick<LocalDateTime, "year" | "month" | "day">): number {
  return new Date(Date.UTC(l.year, l.month - 1, l.day)).getUTCDay();
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Start of the local day containing `ms`, as an instant. */
export function startOfLocalDay(ms: number, tz: string): number {
  const z = toZoned(ms, tz);
  return fromZoned({ year: z.year, month: z.month, day: z.day, hour: 0, minute: 0 }, tz);
}

/** The user's current IANA zone, falling back to UTC. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
