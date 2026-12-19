import { useMemo, useSyncExternalStore } from "react";
import {
  busyFromTasks,
  dayWindows,
  timerView,
  toZoned,
  type BusyBlock,
  type Category,
  type DayWindow,
  type RecommendOptions,
  type Task,
} from "@horizon/core";
import type { TimerSession } from "@horizon/data";
import { tz } from "./format.js";
import { getPrefs } from "./prefs.js";

/** All busy time. Today: scheduled tasks. Phase 5 adds calendar blocks and routines here. */
export function useBusy(tasks: Task[]): BusyBlock[] {
  return useMemo(() => busyFromTasks(tasks), [tasks]);
}

export function dayWindow(): DayWindow {
  const p = getPrefs();
  return { startMin: p.dayStartMin, endMin: p.dayEndMin };
}

/** End of today's usable day (or now, if it already ended). */
export function dayEnd(now: number): number {
  const w = dayWindows(now, now + 36 * 3600_000, tz, dayWindow())[0];
  return w && w.start <= now ? w.end : now;
}

export function bufferFor(cats: Category[]) {
  const d = getPrefs().defaultBufferMin;
  return (t: Task) => cats.find((c) => c.id === t.categoryId)?.bufferMin ?? d;
}

/** Focused minutes in the current streak (sessions with < 15 min gaps). */
export function workedRecently(active: TimerSession | undefined, history: TimerSession[], now: number): number {
  let total = 0;
  let edge = now;
  if (active && active.endedAt == null) {
    total += timerView(active, now).workMs ?? timerView(active, now).elapsedMs;
    edge = active.createdAt;
  }
  for (const h of [...history].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))) {
    if (h.endedAt == null || edge - h.endedAt > 15 * 60_000) break;
    const v = timerView(h, h.endedAt);
    total += v.workMs ?? v.elapsedMs;
    edge = h.createdAt;
  }
  return Math.round(total / 60_000);
}

// ---------- suggestion feedback (per device, per day) ----------

interface Feedback { day: string; rejected: string[]; saved: string[]; snoozed: Record<string, number> }
const KEY = "hz-suggest";
const today = () => { const z = toZoned(Date.now(), tz); return `${z.year}-${z.month}-${z.day}`; };
let fb: Feedback = load();
const subs = new Set<() => void>();
function load(): Feedback {
  try {
    const f = JSON.parse(localStorage.getItem(KEY) ?? "null") as Feedback | null;
    if (f && f.day === today()) return f;
    return { day: today(), rejected: [], saved: f?.saved ?? [], snoozed: {} };
  } catch {
    return { day: today(), rejected: [], saved: [], snoozed: {} };
  }
}
function save(next: Feedback) {
  fb = next;
  try { localStorage.setItem(KEY, JSON.stringify(fb)); } catch { /* ignore */ }
  subs.forEach((s) => s());
}
export const feedback = {
  reject: (id: string) => save({ ...fb, rejected: [...fb.rejected, id] }),
  saveForLater: (id: string) => save({ ...fb, saved: [...new Set([...fb.saved, id])] }),
  unsave: (id: string) => save({ ...fb, saved: fb.saved.filter((x) => x !== id) }),
  snooze: (id: string, until: number) => save({ ...fb, snoozed: { ...fb.snoozed, [id]: until } }),
  clearRejected: () => save({ ...fb, rejected: [] }),
};
export function useFeedback(): Feedback {
  return useSyncExternalStore((cb) => (subs.add(cb), () => void subs.delete(cb)), () => fb);
}
export function excludeSet(f: Feedback, now: number): Set<string> {
  return new Set([...f.rejected, ...f.saved, ...Object.entries(f.snoozed).filter(([, u]) => u > now).map(([id]) => id)]);
}

export function recommendOptions(cats: Category[], f: Feedback, now: number, worked: number): RecommendOptions {
  return { bufferFor: bufferFor(cats), exclude: excludeSet(f, now), workedRecentlyMin: worked, hour: toZoned(now, tz).hour };
}
