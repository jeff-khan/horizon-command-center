/**
 * Weekly routine: templates ("University day", "Weekend"), their activities
 * (wall-clock start/end), and which template applies on each weekday, with
 * one-day overrides. Expanded into instants in the user's zone, so that a
 * 09:00 class stays at 09:00 local across DST.
 */
import type { SyncMeta, ReminderConfig } from "./model.js";
import type { Interval } from "./schedule.js";
import { addLocalDays, fromZoned, localWeekday, toZoned, type LocalDateTime } from "./zone.js";

export interface RoutineTemplate extends SyncMeta {
  name: string;
  color: string | null;
}

export interface RoutineActivity extends SyncMeta {
  templateId: string;
  title: string;
  categoryId: string | null;
  /** Minutes after local midnight. If endMin <= startMin the activity ends the next day. */
  startMin: number;
  endMin: number;
  location: string | null;
  description: string | null;
  /** Fixed = cannot be moved (class, prayer, work shift). */
  isFixed: boolean;
  reminders: ReminderConfig[];
  sort: number;
}

/** Either a weekday rule (0=Sun) or a one-day override (`onDate` = "YYYY-MM-DD"). */
export interface RoutineAssignment extends SyncMeta {
  templateId: string | null; // null on an override = "no routine that day"
  weekday: number | null;
  onDate: string | null;
}

export interface RoutineOccurrence extends Interval {
  activityId: string;
  templateId: string;
  title: string;
  isFixed: boolean;
  categoryId: string | null;
  location: string | null;
  /** Local date the activity belongs to (it may end after midnight). */
  date: string;
}

export function dateKey(l: Pick<LocalDateTime, "year" | "month" | "day">): string {
  return `${l.year}-${String(l.month).padStart(2, "0")}-${String(l.day).padStart(2, "0")}`;
}

export function parseDateKey(s: string): { year: number; month: number; day: number } {
  const [y, m, d] = s.split("-").map(Number);
  return { year: y!, month: m!, day: d! };
}

const live = <T extends { deletedAt: number | null }>(xs: T[]) => xs.filter((x) => x.deletedAt == null);

/** Which template applies on a local date: a date override wins over the weekday rule. */
export function templateFor(date: string, weekday: number, assignments: RoutineAssignment[]): { templateId: string | null; override: boolean } {
  const a = live(assignments);
  const o = a.find((x) => x.onDate === date);
  if (o) return { templateId: o.templateId, override: true };
  const w = a.find((x) => x.onDate == null && x.weekday === weekday);
  return { templateId: w?.templateId ?? null, override: false };
}

/** Routine activities as instants in [from, to). */
export function expandRoutine(
  templates: RoutineTemplate[],
  activities: RoutineActivity[],
  assignments: RoutineAssignment[],
  from: number,
  to: number,
  tz: string,
): RoutineOccurrence[] {
  const tpl = new Set(live(templates).map((t) => t.id));
  const acts = live(activities).filter((a) => tpl.has(a.templateId));
  const out: RoutineOccurrence[] = [];
  // Start a day early so activities that run past midnight are included.
  const z = toZoned(from, tz);
  let local: LocalDateTime = { year: z.year, month: z.month, day: z.day, hour: 0, minute: 0 };
  local = addLocalDays(local, -1);
  for (let i = 0; i < 800; i++) {
    const dayStart = fromZoned(local, tz);
    if (dayStart >= to) break;
    const date = dateKey(local);
    const weekday = localWeekday(local);
    const { templateId } = templateFor(date, weekday, assignments);
    if (templateId && tpl.has(templateId)) {
      for (const a of acts) {
        if (a.templateId !== templateId) continue;
        const start = fromZoned({ ...local, hour: Math.floor(a.startMin / 60), minute: a.startMin % 60 }, tz);
        const endLocal = a.endMin <= a.startMin ? addLocalDays(local, 1) : local;
        const em = a.endMin % 1440;
        const end = fromZoned({ ...endLocal, hour: Math.floor(em / 60), minute: em % 60 }, tz);
        if (end > from && start < to && end > start)
          out.push({ start, end, activityId: a.id, templateId, title: a.title, isFixed: a.isFixed, categoryId: a.categoryId, location: a.location, date });
      }
    }
    local = addLocalDays(local, 1);
  }
  return out.sort((a, b) => a.start - b.start);
}

export interface ActivityProblem {
  activityId: string;
  message: string;
}

/** Validation for a template's activities: bad times, and overlaps between fixed activities. */
export function checkActivities(acts: RoutineActivity[]): ActivityProblem[] {
  const out: ActivityProblem[] = [];
  const xs = live(acts);
  const span = (a: RoutineActivity) => ({ s: a.startMin, e: a.endMin <= a.startMin ? a.endMin + 1440 : a.endMin });
  for (const a of xs) {
    if (!a.title.trim()) out.push({ activityId: a.id, message: "Give this activity a name." });
    if (a.startMin < 0 || a.startMin >= 1440 || a.endMin < 0 || a.endMin > 1440) out.push({ activityId: a.id, message: "Times must be within the day." });
    if (a.startMin === a.endMin) out.push({ activityId: a.id, message: "Start and end are the same time." });
  }
  for (let i = 0; i < xs.length; i++)
    for (let j = i + 1; j < xs.length; j++) {
      const a = xs[i]!, b = xs[j]!;
      const A = span(a), B = span(b);
      if (A.s < B.e && B.s < A.e && (a.isFixed || b.isFixed))
        out.push({ activityId: b.id, message: `Overlaps “${a.title}”.` });
    }
  return out;
}

/** Minutes → "9:30 AM" style wall-clock label. */
export function clockLabel(min: number, h12 = true): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, "0");
  if (!h12) return `${String(h).padStart(2, "0")}:${mm}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? "AM" : "PM"}`;
}

export interface TemplateSeed {
  name: string;
  color: string;
  activities: { title: string; start: string; end: string; fixed?: boolean; category?: string }[];
}

/** Starter templates. Users copy and edit them; nothing is applied automatically. */
export const ROUTINE_LIBRARY: TemplateSeed[] = [
  {
    name: "University day",
    color: "#7A2E3A",
    activities: [
      { title: "Wake up and get ready", start: "07:00", end: "07:45" },
      { title: "Travel", start: "07:45", end: "08:30", fixed: true },
      { title: "Classes", start: "08:30", end: "13:00", fixed: true, category: "University" },
      { title: "Lunch", start: "13:00", end: "13:45" },
      { title: "Lab / tutorials", start: "14:00", end: "16:00", fixed: true, category: "University" },
      { title: "Travel home", start: "16:00", end: "16:45", fixed: true },
      { title: "Dinner", start: "20:30", end: "21:15" },
      { title: "Sleep", start: "23:30", end: "07:00", fixed: true },
    ],
  },
  {
    name: "Work day",
    color: "#B5432A",
    activities: [
      { title: "Morning routine", start: "07:00", end: "08:00" },
      { title: "Commute", start: "08:15", end: "09:00", fixed: true },
      { title: "Work", start: "09:00", end: "13:00", fixed: true, category: "Work" },
      { title: "Lunch", start: "13:00", end: "14:00" },
      { title: "Work", start: "14:00", end: "17:30", fixed: true, category: "Work" },
      { title: "Commute", start: "17:30", end: "18:15", fixed: true },
      { title: "Exercise", start: "19:00", end: "19:45", category: "Health" },
      { title: "Sleep", start: "23:30", end: "07:00", fixed: true },
    ],
  },
  {
    name: "Weekend",
    color: "#E8A55B",
    activities: [
      { title: "Slow morning", start: "08:30", end: "10:00" },
      { title: "Chores and errands", start: "11:00", end: "12:30", category: "Personal" },
      { title: "Lunch", start: "13:00", end: "14:00" },
      { title: "Family / friends", start: "17:00", end: "20:00", category: "Family" },
      { title: "Sleep", start: "00:30", end: "08:30", fixed: true },
    ],
  },
  {
    name: "Exam preparation",
    color: "#4A1A22",
    activities: [
      { title: "Morning revision", start: "08:00", end: "10:30", category: "Study" },
      { title: "Break", start: "10:30", end: "11:00" },
      { title: "Past papers", start: "11:00", end: "13:00", category: "Study" },
      { title: "Lunch and walk", start: "13:00", end: "14:00" },
      { title: "Weak topics", start: "14:00", end: "16:30", category: "Study" },
      { title: "Light review", start: "20:00", end: "21:30", category: "Study" },
      { title: "Sleep", start: "23:00", end: "07:00", fixed: true },
    ],
  },
  {
    name: "Light day",
    color: "#D9714A",
    activities: [
      { title: "Morning routine", start: "08:00", end: "09:00" },
      { title: "One important task", start: "10:00", end: "11:30" },
      { title: "Rest", start: "14:00", end: "16:00" },
      { title: "Sleep", start: "23:00", end: "08:00", fixed: true },
    ],
  },
];

export function parseClock(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
