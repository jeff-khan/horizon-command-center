import { describe, expect, it } from "vitest";
import { countdown, formatCompact, formatLong, formatSpoken, splitDuration, DAY, HOUR, MINUTE, SECOND } from "../src/time.js";

const T0 = Date.UTC(2026, 11, 19, 9, 0, 0);

describe("formatting", () => {
  it("formats the spec example with all four units", () => {
    const ms = 2 * DAY + 5 * HOUR + 34 * MINUTE + 18 * SECOND;
    expect(formatLong(ms)).toBe("02 Days : 05 Hours : 34 Minutes : 18 Seconds");
  });
  it("keeps days and seconds when under a day", () => {
    expect(formatLong(8 * HOUR + 12 * MINUTE + 45 * SECOND)).toBe("00 Days : 08 Hours : 12 Minutes : 45 Seconds");
    expect(formatCompact(8 * HOUR + 12 * MINUTE + 45 * SECOND)).toBe("00d 08:12:45");
  });
  it("floors partial seconds and clamps negatives", () => {
    expect(splitDuration(1999)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1 });
    expect(splitDuration(-5000)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
  });
  it("ceil rounding for remaining time reaches zero only at the target", () => {
    expect(splitDuration(4005, "ceil").seconds).toBe(5);
    expect(splitDuration(4000, "ceil").seconds).toBe(4);
    expect(splitDuration(1, "ceil").seconds).toBe(1);
    expect(splitDuration(0, "ceil").seconds).toBe(0);
  });
  it("handles >99 days", () => {
    expect(formatLong(120 * DAY)).toBe("120 Days : 00 Hours : 00 Minutes : 00 Seconds");
  });
  it("speaks durations", () => {
    expect(formatSpoken(30 * MINUTE)).toBe("30 minutes");
    expect(formatSpoken(DAY + HOUR)).toBe("1 day, 1 hour");
    expect(formatSpoken(42 * SECOND)).toBe("42 seconds");
  });
});

describe("countdown states", () => {
  const event = { kind: "event" as const, startAt: T0 + HOUR, endAt: T0 + 2 * HOUR };
  const deadline = { kind: "deadline" as const, endAt: T0 + HOUR };

  it("upcoming before start", () => {
    const v = countdown(event, T0);
    expect(v.state).toBe("upcoming");
    expect(v.remainingMs).toBe(HOUR);
    expect(v.target).toBe(event.startAt);
  });
  it("starting-now inside the window", () => {
    expect(countdown(event, T0 + HOUR - 30 * SECOND).state).toBe("starting-now");
    expect(countdown(event, T0 + HOUR - 5 * MINUTE, { startingNowWindowMs: 10 * MINUTE }).state).toBe("starting-now");
  });
  it("in-progress shows elapsed, remaining and progress", () => {
    const v = countdown(event, T0 + 90 * MINUTE);
    expect(v.state).toBe("in-progress");
    expect(v.elapsedMs).toBe(30 * MINUTE);
    expect(v.remainingMs).toBe(30 * MINUTE);
    expect(v.progress).toBeCloseTo(0.5);
  });
  it("deadline becomes overdue and counts time since", () => {
    const v = countdown(deadline, T0 + HOUR + 5 * MINUTE);
    expect(v.state).toBe("overdue");
    expect(v.elapsedMs).toBe(5 * MINUTE);
    expect(v.remainingMs).toBe(0);
  });
  it("past events end instead of going overdue", () => {
    const v = countdown(event, T0 + 3 * HOUR);
    expect(v.state).toBe("completed");
    expect(v.ended).toBe(true);
  });
  it("completed never shows a negative countdown", () => {
    const v = countdown({ ...deadline, completedAt: T0 + 2 * HOUR }, T0 + 10 * DAY);
    expect(v.state).toBe("completed");
    expect(v.remainingMs).toBe(0);
    expect(v.elapsedMs).toBe(0);
    expect(v.target).toBe(T0 + 2 * HOUR);
  });
  it("open-ended activity counts up", () => {
    const v = countdown({ kind: "event", startAt: T0 }, T0 + 7 * MINUTE);
    expect(v.state).toBe("in-progress");
    expect(v.elapsedMs).toBe(7 * MINUTE);
  });
});

describe("accuracy scenarios (recomputed from timestamps)", () => {
  const deadline = { kind: "deadline" as const, endAt: T0 + 2 * DAY };
  it("after an 8-hour device sleep the value is exact, not 8 hours stale", () => {
    expect(countdown(deadline, T0 + 8 * HOUR).remainingMs).toBe(2 * DAY - 8 * HOUR);
  });
  it("manual clock change backwards/forwards just moves now", () => {
    expect(countdown(deadline, T0 - HOUR).remainingMs).toBe(2 * DAY + HOUR);
    expect(countdown(deadline, T0 + 3 * DAY).state).toBe("overdue");
  });
  it("time-zone change does not affect a UTC-based countdown", () => {
    // Same instant expressed in any zone → identical remaining time.
    const a = countdown(deadline, new Date("2026-12-19T15:00:00+06:00").getTime());
    const b = countdown(deadline, new Date("2026-12-19T09:00:00Z").getTime());
    expect(a.remainingMs).toBe(b.remainingMs);
  });
  it("DST transition: real elapsed hours are counted, not wall-clock hours", () => {
    // US DST ends 2026-11-01 02:00 local (America/New_York): 01:00→01:00 repeats.
    const start = new Date("2026-11-01T00:00:00-04:00").getTime();
    const end = new Date("2026-11-01T03:00:00-05:00").getTime();
    expect(countdown({ kind: "deadline", endAt: end }, start).remainingMs).toBe(4 * HOUR);
  });
});
