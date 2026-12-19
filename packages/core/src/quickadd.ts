/**
 * Deterministic quick-add parser (no AI).
 *
 *   "EEE report tomorrow 5pm !high #university ~45m"
 *   "Gym every mon wed 7am ~1h #health"
 *   "Call bank at 3pm"        → start time
 *   "Essay due fri"            → deadline (end of day if no time)
 *
 * Anything ambiguous (e.g. "at 5" without am/pm) is listed in `ambiguities`
 * so the UI can ask before saving an important commitment.
 */
import type { Importance } from "./priority.js";
import type { RecurrenceRule } from "./recurrence.js";
import { addLocalDays, fromZoned, localWeekday, toZoned, type LocalDateTime } from "./zone.js";

export interface QuickAddResult {
  title: string;
  startAt: number | null;
  deadlineAt: number | null;
  importance: Importance | null;
  category: string | null;
  tags: string[];
  estimateMin: number | null;
  recurrence: RecurrenceRule | null;
  ambiguities: string[];
  /** Human-readable list of what was understood, for the preview chip row. */
  understood: string[];
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};
const IMPORTANCE: Record<string, Importance> = {
  critical: 1, crit: 1, "1": 1, veryhigh: 2, vhigh: 2, "2": 2, high: 3, "3": 3, normal: 4, medium: 4, "4": 4, low: 5, "5": 5,
};

const WD = Object.keys(WEEKDAYS).join("|");
const MO = Object.keys(MONTHS).join("|");
const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(am|pm)?`;

interface Span { start: number; end: number }

export function parseQuickAdd(
  input: string,
  now: number,
  tz: string,
  categories: string[] = [],
): QuickAddResult {
  let text = ` ${input.trim()} `;
  const r: QuickAddResult = {
    title: "", startAt: null, deadlineAt: null, importance: null, category: null, tags: [],
    estimateMin: null, recurrence: null, ambiguities: [], understood: [],
  };
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void) => {
    const m = re.exec(text);
    if (!m) return false;
    if (fn(m) === false) return false;
    text = text.slice(0, m.index) + " " + text.slice(m.index + m[0].length);
    return true;
  };

  // Importance: !high, !1, !!!
  take(/\s!(\w+)(?=\s)/i, (m) => {
    const v = IMPORTANCE[m[1]!.toLowerCase()];
    if (!v) return false;
    r.importance = v;
  }) ||
    take(/\s(!{1,3})(?=\s)/, (m) => {
      r.importance = ([3, 2, 1] as Importance[])[m[1]!.length - 1]!;
    });

  // Hashtags: category if it matches one, else tag.
  for (;;) {
    const found = take(/\s#([\p{L}\p{N}_-]+)(?=\s)/u, (m) => {
      const word = m[1]!;
      const norm = word.toLowerCase().replace(/[-_]/g, "");
      const cat = categories.find((c) => c.toLowerCase().replace(/[\s-_]/g, "").startsWith(norm));
      if (cat && !r.category) r.category = cat;
      else r.tags.push(word.toLowerCase());
    });
    if (!found) break;
  }

  // Estimate: ~45m, ~2h, ~1h30m, ~1.5h, "for 2 hours"
  take(/\s~(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+)m(?:in)?)?(?=\s)/i, (m) => {
    if (!m[1] && !m[2]) return false;
    r.estimateMin = Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0));
  }) ||
    take(/\sfor\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)(?=\s)/i, (m) => {
      const n = Number(m[1]);
      r.estimateMin = Math.round(/^h/i.test(m[2]!) ? n * 60 : n);
    });

  // Recurrence
  take(new RegExp(String.raw`\s(?:every\s+((?:(?:${WD})(?:\s*(?:,|and)?\s*)?)+)|every\s+(\d+)\s+(days?|weeks?|months?|years?)|every\s+(day|week|month|year)|(daily|weekly|monthly|yearly|weekdays))(?=\s)`, "i"), (m) => {
    if (m[1]) {
      const days = [...m[1].toLowerCase().matchAll(new RegExp(WD, "g"))].map((x) => WEEKDAYS[x[0]]!);
      r.recurrence = { freq: "weekly", byWeekday: [...new Set(days)] };
    } else if (m[2]) {
      r.recurrence = { freq: unitFreq(m[3]!), interval: Number(m[2]) };
    } else if (m[4]) {
      r.recurrence = { freq: unitFreq(m[4]) };
    } else if (m[5]) {
      const w = m[5].toLowerCase();
      r.recurrence = w === "weekdays" ? { freq: "weekly", byWeekday: [1, 2, 3, 4, 5] } : { freq: unitFreq(w) };
    }
  });

  // Date and time
  const today = toZoned(now, tz);
  let date: LocalDateTime | null = null;
  let time: { hour: number; minute: number } | null = null;
  let role: "start" | "deadline" | null = null;
  let explicitDate = false;

  take(/\s(by|due|before|deadline)(?=\s)/i, () => {
    role = "deadline";
  });

  take(new RegExp(String.raw`\s(?:(today|tonight)|(tomorrow|tmrw|tmr)|(?:next\s+)?(${WD})|in\s+(\d+)\s+(days?|weeks?)|(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\s+(${MO})|(${MO})\s+(\d{1,2}))(?=\s)`, "i"), (m) => {
    explicitDate = true;
    const base = { ...today, hour: 0, minute: 0 };
    if (m[1]) {
      date = base;
      if (m[1].toLowerCase() === "tonight") time = { hour: 20, minute: 0 };
    } else if (m[2]) date = addLocalDays(base, 1);
    else if (m[3]) {
      const target = WEEKDAYS[m[3].toLowerCase()]!;
      let diff = (target - localWeekday(base) + 7) % 7;
      if (diff === 0 || /next/i.test(m[0])) diff = diff === 0 ? 7 : diff;
      date = addLocalDays(base, diff);
    } else if (m[4]) date = addLocalDays(base, Number(m[4]) * (/^w/i.test(m[5]!) ? 7 : 1));
    else if (m[6]) date = { ...base, year: Number(m[6]), month: Number(m[7]), day: Number(m[8]) };
    else {
      const day = Number(m[9] ?? m[12]);
      const month = MONTHS[(m[10] ?? m[11])!.toLowerCase()]!;
      let year = base.year;
      if (month < base.month || (month === base.month && day < base.day)) year++;
      date = { ...base, year, month, day };
    }
  });

  // "in 2 hours" / "in 30 min" → exact instant
  let exact: number | null = null;
  take(/\sin\s+(\d+)\s*(hours?|hrs?|h|minutes?|mins?|m)(?=\s)/i, (m) => {
    const n = Number(m[1]);
    exact = now + (/^h/i.test(m[2]!) ? n * 3600_000 : n * 60_000);
  });

  take(new RegExp(String.raw`\s(at|from|@)?\s*${TIME}(?=\s)`, "i"), (m) => {
    const hasMarker = !!m[1];
    const hasColon = m[3] != null;
    const ampm = m[4]?.toLowerCase();
    if (!hasMarker && !hasColon && !ampm) return false; // bare numbers stay in the title
    let hour = Number(m[2]);
    const minute = Number(m[3] ?? 0);
    if (hour > 23 || minute > 59 || (ampm && (hour < 1 || hour > 12))) return false;
    if (ampm === "pm" && hour < 12) hour += 12;
    if (ampm === "am" && hour === 12) hour = 0;
    if (!ampm && !hasColon && hour <= 12) {
      // "at 5": assume the next 5 o'clock that is still ahead, between 7am and 10pm.
      const pmHour = hour === 12 ? 12 : hour + 12;
      const preferPm = hour < 7 || (hour < 12 && today.hour >= hour);
      r.ambiguities.push(`"${m[0].trim()}" could be ${hour}am or ${pmHour > 12 ? pmHour - 12 : pmHour}pm`);
      if (preferPm && hour !== 12) hour = pmHour;
    }
    time = { hour, minute };
    if (m[1] && /at|from|@/i.test(m[1]) && role === null) role = "start";
  });

  if (exact !== null) {
    if (role === "start") r.startAt = exact;
    else r.deadlineAt = exact;
  } else if (date || time) {
    let d: LocalDateTime = date ?? { ...today, hour: 0, minute: 0 };
    const t: { hour: number; minute: number } = time ?? (role === "start" ? { hour: 9, minute: 0 } : { hour: 23, minute: 59 });
    let at = fromZoned({ ...d, hour: t.hour, minute: t.minute, second: 0 }, tz);
    // A time alone that has already passed today means tomorrow.
    if (!explicitDate && at <= now) {
      d = addLocalDays(d, 1);
      at = fromZoned({ ...d, hour: t.hour, minute: t.minute, second: 0 }, tz);
    }
    if (role === "start") r.startAt = at;
    else r.deadlineAt = at;
    if (explicitDate && !time && role !== "start") r.understood.push("end of day");
  }

  r.title = text.replace(/\s+/g, " ").trim();
  if (!r.title) r.title = input.trim();

  if (r.startAt) r.understood.unshift(`starts ${fmtLocal(r.startAt, tz)}`);
  if (r.deadlineAt) r.understood.unshift(`due ${fmtLocal(r.deadlineAt, tz)}`);
  if (r.importance) r.understood.push(["", "critical", "very high", "high", "normal", "low"][r.importance]! + " importance");
  if (r.category) r.understood.push(r.category);
  if (r.tags.length) r.understood.push(r.tags.map((t) => `#${t}`).join(" "));
  if (r.estimateMin) r.understood.push(`~${r.estimateMin} min`);
  if (r.recurrence) r.understood.push("repeats");
  return r;
}

function unitFreq(u: string): RecurrenceRule["freq"] {
  const s = u.toLowerCase();
  if (s.startsWith("d")) return "daily";
  if (s.startsWith("w")) return "weekly";
  if (s.startsWith("m")) return "monthly";
  return "yearly";
}

function fmtLocal(ms: number, tz: string): string {
  return new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
}
