/**
 * Study tracker: subjects, study time per day, goals, planner and rankings.
 * Study time comes from timer sessions that carry a subjectId.
 */
import type { SyncMeta } from "./model.js";
import { dateKey, parseDateKey } from "./routine.js";
import { elapsedMs, type TimerRecord } from "./timer.js";
import { addLocalDays, fromZoned, toZoned } from "./zone.js";

export interface Subject extends SyncMeta {
  name: string;
  color: string;
  archived: boolean;
  sort: number;
}

/** One planned item for a day ("Chapter 3 problems, 60 min"). */
export interface StudyPlan extends SyncMeta {
  /** Local date "YYYY-MM-DD". */
  onDate: string;
  subjectId: string | null;
  title: string;
  plannedMin: number | null;
  done: boolean;
}

export const SUBJECT_COLORS = ["#7A2E3A", "#B5432A", "#D9714A", "#E8A55B", "#A86A1F", "#4A1A22", "#8C5A4F", "#C28B5C"];

/** A piece of study time inside one local day. */
export interface StudySegment {
  timerId: string;
  subjectId: string | null;
  date: string;
  start: number;
  end: number;
  /** Counted study time in this piece (pauses excluded). */
  ms: number;
  running: boolean;
}

const dayStart = (key: string, tz: string) => fromZoned({ ...parseDateKey(key), hour: 0, minute: 0, second: 0 }, tz);
export const shiftDate = (key: string, days: number) => dateKey(addLocalDays({ ...parseDateKey(key), hour: 12, minute: 0 }, days));

/**
 * Split study sessions at local midnight. A session's counted time is shared
 * across the days it touches in proportion to the clock time in each (pauses
 * aren't timestamped, so this is the fairest split).
 */
export function studySegments(timers: (TimerRecord & { deletedAt?: number | null })[], now: number, tz: string): StudySegment[] {
  const out: StudySegment[] = [];
  for (const t of timers) {
    if (t.deletedAt != null || t.subjectId == null) continue;
    const start = t.createdAt;
    const end = Math.max(start, t.endedAt ?? now);
    const counted = elapsedMs(t, now);
    if (counted <= 0) continue;
    const span = Math.max(1, end - start);
    let key = dateKey(toZoned(start, tz));
    for (let guard = 0; guard < 400; guard++) {
      const ds = dayStart(key, tz);
      const next = dayStart(shiftDate(key, 1), tz);
      const a = Math.max(start, ds), b = Math.min(end, next);
      if (b > a || (start === end && a === start)) {
        out.push({ timerId: t.id, subjectId: t.subjectId ?? null, date: key, start: a, end: b, ms: start === end ? counted : Math.round((counted * (b - a)) / span), running: t.endedAt == null && b === end });
      }
      if (next >= end) break;
      key = shiftDate(key, 1);
    }
  }
  return out.sort((x, y) => x.start - y.start);
}

export interface DayStudy {
  date: string;
  ms: number;
  bySubject: Map<string | null, number>;
}

export function studyByDay(segs: StudySegment[], dates: string[]): DayStudy[] {
  const idx = new Map(dates.map((d, i) => [d, i]));
  const out: DayStudy[] = dates.map((date) => ({ date, ms: 0, bySubject: new Map() }));
  for (const s of segs) {
    const i = idx.get(s.date);
    if (i == null) continue;
    const d = out[i]!;
    d.ms += s.ms;
    d.bySubject.set(s.subjectId, (d.bySubject.get(s.subjectId) ?? 0) + s.ms);
  }
  return out;
}

export interface StudyStats {
  todayMs: number;
  weekMs: number;
  monthMs: number;
  /** Days in a row (ending today, or yesterday if today has none yet) with at least the goal. */
  goalStreak: number;
  /** Days in a row with any study. */
  studyStreak: number;
  /** Average per day over the last 7 days. */
  avg7Ms: number;
  bestDay: { date: string; ms: number } | null;
}

/** Monday of the week containing key (or Sunday if weekStartsOn = 0). */
export function weekStartKey(key: string, weekStartsOn = 1): string {
  const wd = new Date(`${key}T12:00:00Z`).getUTCDay();
  return shiftDate(key, -((wd - weekStartsOn + 7) % 7));
}

export function studyStats(segs: StudySegment[], today: string, goalMin: number, weekStartsOn = 1): StudyStats {
  const per = new Map<string, number>();
  for (const s of segs) per.set(s.date, (per.get(s.date) ?? 0) + s.ms);
  const get = (d: string) => per.get(d) ?? 0;
  const ws = weekStartKey(today, weekStartsOn);
  const ms0 = today.slice(0, 8) + "01";
  let weekMs = 0, monthMs = 0, avg = 0;
  for (const [d, v] of per) {
    if (d >= ws && d <= today) weekMs += v;
    if (d >= ms0 && d <= today) monthMs += v;
  }
  for (let i = 0; i < 7; i++) avg += get(shiftDate(today, -i));
  const run = (ok: (ms: number) => boolean) => {
    let n = 0;
    let d = ok(get(today)) ? today : shiftDate(today, -1);
    while (ok(get(d)) && n < 3650) { n++; d = shiftDate(d, -1); }
    return n;
  };
  const goalMs = Math.max(1, goalMin) * 60_000;
  let best: { date: string; ms: number } | null = null;
  for (const [date, ms] of per) if (!best || ms > best.ms) best = { date, ms };
  return { todayMs: get(today), weekMs, monthMs, goalStreak: run((m) => m >= goalMs), studyStreak: run((m) => m >= 60_000), avg7Ms: Math.round(avg / 7), bestDay: best };
}

/** "3:05:09" for a big display, "2h 05m" for compact. */
export function hms(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}
export function hm(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** 0–4 intensity for a study calendar cell, relative to the goal. */
export function heatLevel(ms: number, goalMin: number): 0 | 1 | 2 | 3 | 4 {
  if (ms < 60_000) return 0;
  const r = ms / (Math.max(1, goalMin) * 60_000);
  return r < 0.34 ? 1 : r < 0.67 ? 2 : r < 1 ? 3 : 4;
}

export interface RankEntry { userId: string; name: string; ms: number; studyingSince: number | null; me: boolean }

/** Order a group's members by study time; ties keep alphabetical order. Live time counts. */
export function ranking(rows: { userId: string; name: string; ms: number; studyingSince: number | null }[], me: string, now: number): (RankEntry & { rank: number })[] {
  const withLive = rows.map((r) => ({ ...r, ms: r.ms + (r.studyingSince != null ? Math.max(0, now - r.studyingSince) : 0), me: r.userId === me }));
  withLive.sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name));
  let rank = 0, prev = -1;
  return withLive.map((r, i) => {
    if (r.ms !== prev) { rank = i + 1; prev = r.ms; }
    return { ...r, rank };
  });
}
