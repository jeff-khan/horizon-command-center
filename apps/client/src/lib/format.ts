import { deviceTimeZone, startOfLocalDay, addLocalDays, toZoned, fromZoned } from "@horizon/core";

export const tz = deviceTimeZone();

export function fmtWhen(ms: number | null): string {
  if (ms == null) return "";
  return new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
}

export function dayBounds(now: number) {
  const start = startOfLocalDay(now, tz);
  const z = toZoned(start, tz);
  const end = fromZoned({ ...addLocalDays({ ...z }, 1), hour: 0, minute: 0 }, tz);
  const weekEnd = fromZoned({ ...addLocalDays({ ...z }, 7), hour: 0, minute: 0 }, tz);
  return { start, end, weekEnd };
}

/** Value for <input type="datetime-local"> in local time. */
export function toInputValue(ms: number | null): string {
  if (ms == null) return "";
  const z = toZoned(ms, tz);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${z.year}-${p(z.month)}-${p(z.day)}T${p(z.hour)}:${p(z.minute)}`;
}

export function fromInputValue(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return null;
  return fromZoned({ year: +m[1]!, month: +m[2]!, day: +m[3]!, hour: +m[4]!, minute: +m[5]! }, tz);
}

export function greeting(now: number): string {
  const h = toZoned(now, tz).hour;
  if (h < 5) return "Late night";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}
