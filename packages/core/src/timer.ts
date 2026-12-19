/**
 * Timer engine: stopwatch, countdown and Pomodoro, all derived from stored
 * timestamps. A timer is never "ticked"; its state at any moment is computed
 * from (startedAt, pausedAt, accumulatedMs, now). Any device holding the same
 * record shows the same time, and sleep or reloads cannot cause drift.
 */

export type TimerKind = "stopwatch" | "countdown" | "pomodoro";

export interface PomodoroConfig {
  workMin: number;
  shortBreakMin: number;
  longBreakMin: number;
  /** Long break after this many work rounds. */
  roundsBeforeLong: number;
}

export const DEFAULT_POMODORO: PomodoroConfig = { workMin: 25, shortBreakMin: 5, longBreakMin: 15, roundsBeforeLong: 4 };

export interface TimerRecord {
  id: string;
  kind: TimerKind;
  taskId: string | null;
  /** Study subject this session counts towards (study tracker). */
  subjectId?: string | null;
  /** Start of the current running stretch (null while paused). */
  runningSince: number | null;
  /** Time counted in earlier stretches. */
  accumulatedMs: number;
  /** Countdown length. */
  plannedMs: number | null;
  pomodoro: PomodoroConfig | null;
  createdAt: number;
  endedAt: number | null;
  /** Wall-clock pause time, for display. */
  pausedAt: number | null;
}

/**
 * Timer boundaries are aligned to whole seconds so that every displayed second
 * flips exactly when the shared clock ticks (the clock fires on whole seconds).
 * The shift is under half a second and never accumulates.
 */
export const alignSecond = (ms: number) => Math.round(ms / 1000) * 1000;

export function startTimer(
  id: string,
  kind: TimerKind,
  now: number,
  opts: { taskId?: string | null; subjectId?: string | null; plannedMs?: number | null; pomodoro?: PomodoroConfig | null } = {},
): TimerRecord {
  return {
    id,
    kind,
    taskId: opts.taskId ?? null,
    subjectId: opts.subjectId ?? null,
    runningSince: alignSecond(now),
    accumulatedMs: 0,
    plannedMs: kind === "countdown" ? Math.max(1000, opts.plannedMs ?? 25 * 60_000) : null,
    pomodoro: kind === "pomodoro" ? (opts.pomodoro ?? DEFAULT_POMODORO) : null,
    createdAt: alignSecond(now),
    endedAt: null,
    pausedAt: null,
  };
}

/** Active (running) time so far. Clock moving backwards never reduces it. */
export function elapsedMs(t: TimerRecord, now: number): number {
  const until = t.endedAt ?? now;
  const live = t.runningSince != null ? Math.max(0, until - t.runningSince) : 0;
  return t.accumulatedMs + live;
}

export function pauseTimer(t: TimerRecord, now: number): TimerRecord {
  if (t.runningSince == null || t.endedAt != null) return t;
  return { ...t, accumulatedMs: alignSecond(elapsedMs(t, now)), runningSince: null, pausedAt: now };
}

export function resumeTimer(t: TimerRecord, now: number): TimerRecord {
  if (t.runningSince != null || t.endedAt != null) return t;
  return { ...t, runningSince: alignSecond(now), pausedAt: null };
}

export function stopTimer(t: TimerRecord, now: number): TimerRecord {
  if (t.endedAt != null) return t;
  return { ...t, accumulatedMs: elapsedMs(t, now), runningSince: null, endedAt: now };
}

/** Add (or remove, if negative) time to a countdown's length. */
export function extendCountdown(t: TimerRecord, byMs: number): TimerRecord {
  if (t.plannedMs == null) return t;
  return { ...t, plannedMs: Math.max(1000, t.plannedMs + byMs) };
}

export type PomodoroPhase = "work" | "short-break" | "long-break";

export interface TimerView {
  running: boolean;
  ended: boolean;
  elapsedMs: number;
  /** Countdown / current Pomodoro phase: time left. */
  remainingMs: number | null;
  /** True once a countdown reaches zero. */
  finished: boolean;
  /** 0..1 progress of countdown or current Pomodoro phase. */
  progress: number | null;
  phase: PomodoroPhase | null;
  /** 1-based work round number. */
  round: number | null;
  /** Total focused (work-phase) time in a Pomodoro. */
  workMs: number | null;
  /** Elapsed time at which the current phase ends (for scheduling the alert). */
  phaseEndsAtElapsed: number | null;
}

/** Locate the Pomodoro phase for a given active elapsed time. Pure. */
export function pomodoroAt(cfg: PomodoroConfig, elapsed: number) {
  const work = cfg.workMin * 60_000;
  const short = cfg.shortBreakMin * 60_000;
  const long = cfg.longBreakMin * 60_000;
  const n = Math.max(1, cfg.roundsBeforeLong);
  const cycle = n * work + (n - 1) * short + long;
  const cycles = Math.floor(elapsed / cycle);
  let rem = elapsed - cycles * cycle;
  let workDone = cycles * n * work;
  for (let r = 1; r <= n; r++) {
    if (rem < work) {
      return { phase: "work" as const, round: cycles * n + r, intoPhase: rem, phaseLen: work, workMs: workDone + rem };
    }
    rem -= work;
    workDone += work;
    const brk = r === n ? long : short;
    if (rem < brk) {
      return { phase: (r === n ? "long-break" : "short-break") as PomodoroPhase, round: cycles * n + r, intoPhase: rem, phaseLen: brk, workMs: workDone };
    }
    rem -= brk;
  }
  // Unreachable: the loop covers one whole cycle.
  return { phase: "work" as const, round: (cycles + 1) * n + 1, intoPhase: 0, phaseLen: work, workMs: workDone };
}

export function timerView(t: TimerRecord, now: number): TimerView {
  const e = elapsedMs(t, now);
  const base: TimerView = {
    running: t.runningSince != null && t.endedAt == null,
    ended: t.endedAt != null,
    elapsedMs: e,
    remainingMs: null,
    finished: false,
    progress: null,
    phase: null,
    round: null,
    workMs: null,
    phaseEndsAtElapsed: null,
  };
  if (t.kind === "countdown" && t.plannedMs != null) {
    const rem = Math.max(0, t.plannedMs - e);
    return { ...base, remainingMs: rem, finished: rem === 0, progress: Math.min(1, e / t.plannedMs), phaseEndsAtElapsed: t.plannedMs };
  }
  if (t.kind === "pomodoro" && t.pomodoro) {
    const p = pomodoroAt(t.pomodoro, e);
    return {
      ...base,
      remainingMs: p.phaseLen - p.intoPhase,
      progress: p.intoPhase / p.phaseLen,
      phase: p.phase,
      round: p.round,
      workMs: p.workMs,
      phaseEndsAtElapsed: e + (p.phaseLen - p.intoPhase),
    };
  }
  return base;
}

/**
 * Wall-clock time at which the running timer next needs attention
 * (countdown done or Pomodoro phase change). Used to schedule alerts.
 */
export function nextAlertAt(t: TimerRecord, now: number): number | null {
  if (t.runningSince == null || t.endedAt != null) return null;
  const v = timerView(t, now);
  if (v.phaseEndsAtElapsed == null || (t.kind === "countdown" && v.finished)) return null;
  return now + (v.phaseEndsAtElapsed - v.elapsedMs);
}

/** Minutes of focused work to credit to a task when a session stops. */
export function creditedMinutes(t: TimerRecord, now: number): number {
  const v = timerView(t, now);
  const ms = t.kind === "pomodoro" ? (v.workMs ?? 0) : t.kind === "countdown" && t.plannedMs != null ? Math.min(v.elapsedMs, t.plannedMs) : v.elapsedMs;
  const min = Math.round(ms / 60_000);
  return Number.isFinite(min) && min > 0 ? min : 0;
}
