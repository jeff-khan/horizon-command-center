import { describe, expect, it } from "vitest";
import { DEFAULT_POMODORO, creditedMinutes, elapsedMs, extendCountdown, nextAlertAt, pauseTimer, pomodoroAt, resumeTimer, startTimer, stopTimer, timerView } from "../src/timer.js";

const T = 1_800_000_000_000;
const MIN = 60_000;

describe("stopwatch", () => {
  it("counts running time only, across pause/resume", () => {
    let t = startTimer("a", "stopwatch", T);
    expect(elapsedMs(t, T + 5 * MIN)).toBe(5 * MIN);
    t = pauseTimer(t, T + 5 * MIN);
    expect(elapsedMs(t, T + 50 * MIN)).toBe(5 * MIN); // paused 45 min
    t = resumeTimer(t, T + 50 * MIN);
    expect(elapsedMs(t, T + 52 * MIN)).toBe(7 * MIN);
    t = stopTimer(t, T + 60 * MIN);
    expect(elapsedMs(t, T + 999 * MIN)).toBe(15 * MIN);
    expect(timerView(t, T + 999 * MIN).ended).toBe(true);
  });
  it("is identical on any device that reads the record (no drift)", () => {
    const t = startTimer("a", "stopwatch", T);
    const json = JSON.parse(JSON.stringify(t));
    expect(elapsedMs(json, T + 123_456)).toBe(elapsedMs(t, T + 123_456));
  });
  it("device clock moving backwards never yields negative time", () => {
    const t = startTimer("a", "stopwatch", T);
    expect(elapsedMs(t, T - 10 * MIN)).toBe(0);
  });
  it("pause and resume are idempotent", () => {
    const t = pauseTimer(startTimer("a", "stopwatch", T), T + MIN);
    expect(pauseTimer(t, T + 2 * MIN)).toEqual(t);
    const r = resumeTimer(t, T + 3 * MIN);
    expect(resumeTimer(r, T + 4 * MIN)).toEqual(r);
  });
});

describe("second alignment", () => {
  it("start, pause and resume land on whole seconds", () => {
    let t = startTimer("a", "countdown", T + 400, { plannedMs: 60_000 });
    expect(t.runningSince! % 1000).toBe(0);
    t = pauseTimer(t, T + 10_700);
    expect(t.accumulatedMs % 1000).toBe(0);
    t = resumeTimer(t, T + 20_600);
    expect(t.runningSince! % 1000).toBe(0);
  });
});

describe("countdown", () => {
  it("counts down, finishes and clamps at zero", () => {
    const t = startTimer("c", "countdown", T, { plannedMs: 10 * MIN });
    expect(timerView(t, T + 4 * MIN).remainingMs).toBe(6 * MIN);
    expect(timerView(t, T + 4 * MIN).progress).toBeCloseTo(0.4);
    expect(timerView(t, T + 11 * MIN)).toMatchObject({ remainingMs: 0, finished: true });
  });
  it("after device sleep, remaining time is exact", () => {
    const t = startTimer("c", "countdown", T, { plannedMs: 60 * MIN });
    expect(timerView(t, T + 37 * MIN + 12_345).remainingMs).toBe(23 * MIN - 12_345);
  });
  it("extend adds time; alert time follows", () => {
    let t = startTimer("c", "countdown", T, { plannedMs: 10 * MIN });
    expect(nextAlertAt(t, T)).toBe(T + 10 * MIN);
    t = extendCountdown(t, 5 * MIN);
    expect(nextAlertAt(t, T + MIN)).toBe(T + 15 * MIN);
    t = pauseTimer(t, T + 2 * MIN);
    expect(nextAlertAt(t, T + 3 * MIN)).toBeNull();
  });
  it("credits at most the planned time", () => {
    const t = startTimer("c", "countdown", T, { plannedMs: 10 * MIN });
    expect(creditedMinutes(t, T + 30 * MIN)).toBe(10);
  });
});

describe("pomodoro", () => {
  const cfg = DEFAULT_POMODORO; // 25 / 5 / 15, long after 4
  it("walks through work and break phases", () => {
    expect(pomodoroAt(cfg, 0)).toMatchObject({ phase: "work", round: 1 });
    expect(pomodoroAt(cfg, 25 * MIN)).toMatchObject({ phase: "short-break", round: 1 });
    expect(pomodoroAt(cfg, 30 * MIN)).toMatchObject({ phase: "work", round: 2 });
    // 4 work + 3 short = 115 min, then long break.
    expect(pomodoroAt(cfg, 115 * MIN)).toMatchObject({ phase: "long-break", round: 4 });
    expect(pomodoroAt(cfg, 130 * MIN)).toMatchObject({ phase: "work", round: 5 });
  });
  it("tracks focused work time only", () => {
    expect(pomodoroAt(cfg, 27 * MIN).workMs).toBe(25 * MIN);
    expect(pomodoroAt(cfg, 32 * MIN).workMs).toBe(27 * MIN);
    expect(pomodoroAt(cfg, 131 * MIN).workMs).toBe(101 * MIN);
  });
  it("custom intervals and alert times", () => {
    const t = startTimer("p", "pomodoro", T, { pomodoro: { workMin: 50, shortBreakMin: 10, longBreakMin: 30, roundsBeforeLong: 2 } });
    expect(timerView(t, T + 55 * MIN)).toMatchObject({ phase: "short-break", round: 1, remainingMs: 5 * MIN });
    expect(nextAlertAt(t, T + 55 * MIN)).toBe(T + 60 * MIN);
    expect(timerView(t, T + 115 * MIN)).toMatchObject({ phase: "long-break", round: 2 });
    expect(creditedMinutes(t, T + 115 * MIN)).toBe(100);
  });
});
