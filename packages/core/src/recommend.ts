/**
 * Recommendation engine: "What should I do now?" and the opportunity detector.
 * Deterministic, no AI. A task is only ever suggested if its remaining work
 * fits in the available time.
 */
import { MINUTE } from "./time.js";
import { blockers, isOpen, priorityOf } from "./tasks.js";
import { currentBlock, deadlineRisk, formatMinutes, remainingWorkMin, type BusyBlock } from "./schedule.js";
import type { Task } from "./model.js";

export interface Suggestion {
  kind: "task" | "break" | "review";
  taskId: string | null;
  title: string;
  minutes: number;
  score: number;
  /** One-line plain explanation. */
  reason: string;
  /** "fits", or "partial" for a work session on a longer task. */
  fit: "fits" | "partial";
  estimateAssumed: boolean;
}

export interface RecommendOptions {
  /** Minutes to keep free (transition / preparation). Default 5. */
  marginMin?: number;
  /** Reserve this much of the slot for a break. */
  breakMin?: number;
  /** Minutes of focused work since the last break (from timer history). */
  workedRecentlyMin?: number;
  /** Ids the user rejected or saved for later; skipped. */
  exclude?: Set<string>;
  /** Category id → safety buffer minutes. */
  bufferFor?: (t: Task) => number;
  /** Allow a focused session on a task too long to finish (e.g. 50 min of a 3 h task). */
  allowPartial?: boolean;
  /** Local hour now (0-23), for matching mental demand to time of day. */
  hour?: number;
}

/** Ranked suggestions for a free slot of `slotMin` minutes starting at `now`. */
export function suggestForSlot(tasks: Task[], slotMin: number, now: number, opts: RecommendOptions = {}): Suggestion[] {
  const margin = opts.marginMin ?? 5;
  const usable = Math.floor(slotMin - margin - (opts.breakMin ?? 0));
  const out: Suggestion[] = [];

  const needBreak = (opts.workedRecentlyMin ?? 0) >= 90;
  if (needBreak) {
    out.push({ kind: "break", taskId: null, title: "Take a proper break", minutes: Math.min(15, Math.max(5, slotMin)), score: 95, reason: `You've focused for ${formatMinutes(opts.workedRecentlyMin!)} without a break.`, fit: "fits", estimateAssumed: false });
  }
  if (usable < 5) {
    if (!needBreak) out.push({ kind: "break", taskId: null, title: "Short break", minutes: Math.max(1, Math.floor(slotMin)), score: 50, reason: "Too little time for a task. Stretch, drink water, reset.", fit: "fits", estimateAssumed: false });
    return out;
  }

  for (const t of tasks) {
    if (!isOpen(t) || t.status === "waiting" || t.status === "parked") continue;
    if (opts.exclude?.has(t.id)) continue;
    if (t.flexibility === "fixed" && t.startAt != null) continue; // fixed-time tasks happen at their time
    if (t.startAt != null && t.startAt > now) continue; // already scheduled for later
    if (blockers(t, tasks).length) continue;
    const rw = remainingWorkMin(t);
    if (rw.minutes <= 0) continue;
    const fits = rw.minutes <= usable;
    const partialOk = !fits && opts.allowPartial !== false && usable >= 25 && rw.minutes >= 60;
    if (!fits && !partialOk) continue;

    const p = priorityOf(t, tasks, now);
    const risk = deadlineRisk(t, now, opts.bufferFor?.(t) ?? 60);
    let score = p.score;
    const reasons: string[] = [];
    if (risk.level === "at-risk" || risk.level === "overdue") { score += 15; reasons.push(risk.level === "overdue" ? "it's overdue" : "its deadline is at risk"); }
    else if (risk.level === "start-soon") { score += 8; reasons.push("it should be started soon"); }
    if (fits) {
      // Prefer tasks that use the slot well without being trivial.
      const use = rw.minutes / usable;
      score += use >= 0.5 ? 6 : use >= 0.25 ? 3 : 0;
      reasons.push(`it fits: about ${formatMinutes(rw.minutes)} of your ${formatMinutes(slotMin)}`);
    } else {
      score -= 6;
      reasons.push(`a ${formatMinutes(usable)} session moves it forward (${formatMinutes(rw.minutes)} left)`);
    }
    if (p.level === "critical" || p.level === "high") reasons.unshift(`it's ${p.level} priority`);
    // Mental demand vs time of day and slot length.
    if (t.cognitive === "high" && usable < 30) score -= 8;
    if (t.cognitive === "high" && opts.hour != null && (opts.hour >= 22 || opts.hour < 6)) score -= 6;
    if (t.cognitive === "low" && usable < 30) score += 3;
    if (rw.assumed) score -= 2;
    out.push({
      kind: "task",
      taskId: t.id,
      title: t.title,
      minutes: fits ? rw.minutes : usable,
      score,
      reason: capitalize(reasons.slice(0, 3).join(", ")) + "." + (rw.assumed ? " No estimate set, so 30 minutes is assumed." : ""),
      fit: fits ? "fits" : "partial",
      estimateAssumed: rw.assumed,
    });
  }

  out.sort((a, b) => b.score - a.score || a.minutes - b.minutes || (a.taskId ?? "").localeCompare(b.taskId ?? ""));
  if (!out.some((s) => s.kind === "task") && !needBreak) {
    const openCount = tasks.filter(isOpen).length;
    if (openCount > 0 && usable >= 10) out.push({ kind: "review", taskId: null, title: "Review and plan pending tasks", minutes: Math.min(15, usable), score: 20, reason: "Nothing pending fits this gap. Add estimates or split big tasks so they can.", fit: "fits", estimateAssumed: false });
    else out.push({ kind: "break", taskId: null, title: "Free time", minutes: Math.floor(slotMin), score: 10, reason: openCount ? "Nothing pending fits this gap." : "Nothing is pending. Enjoy it.", fit: "fits", estimateAssumed: false });
  }
  return out;
}

export interface NowAnswer {
  /** Something is scheduled right now. */
  current: BusyBlock | null;
  /** Free minutes from now until the next commitment (or end of day). */
  freeMin: number;
  nextBlock: BusyBlock | null;
  top: Suggestion | null;
  alternatives: Suggestion[];
}

/** Answer "What should I be doing right now?" */
export function whatNow(tasks: Task[], busy: BusyBlock[], now: number, dayEnd: number, opts: RecommendOptions = {}): NowAnswer {
  const current = currentBlock(busy, now) ?? null;
  const upcoming = busy.filter((b) => b.start > now).sort((a, b) => a.start - b.start);
  const nextBlock = upcoming[0] ?? null;
  if (current && current.kind !== "task") {
    return { current, freeMin: 0, nextBlock, top: null, alternatives: [] };
  }
  const until = Math.min(nextBlock?.start ?? dayEnd, dayEnd);
  const freeMin = Math.max(0, Math.floor((until - now) / MINUTE));
  // If a task block is current, that task is the answer.
  if (current && current.kind === "task" && current.sourceId) {
    const t = tasks.find((x) => x.id === current.sourceId);
    if (t && isOpen(t)) {
      const s: Suggestion = { kind: "task", taskId: t.id, title: t.title, minutes: Math.ceil((current.end - now) / MINUTE), score: 100, reason: `It's scheduled now, until ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(current.end)}.`, fit: "fits", estimateAssumed: false };
      return { current, freeMin, nextBlock, top: s, alternatives: suggestForSlot(tasks, freeMin, now, { ...opts, exclude: new Set([...(opts.exclude ?? []), t.id]) }).slice(0, 3) };
    }
  }
  const list = freeMin > 0 ? suggestForSlot(tasks, freeMin, now, opts) : [];
  return { current, freeMin, nextBlock, top: list[0] ?? null, alternatives: list.slice(1, 4) };
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
