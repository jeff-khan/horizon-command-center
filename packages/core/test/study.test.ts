import { describe, expect, it } from "vitest";
import { fromZoned, heatLevel, hm, hms, ranking, startTimer, stopTimer, studyByDay, studySegments, studyStats, weekStartKey, type TimerRecord } from "../src/index.js";

const TZ = "Asia/Dhaka";
const at = (day: number, h: number, m = 0) => fromZoned({ year: 2026, month: 12, day, hour: h, minute: m }, TZ);
const session = (subjectId: string | null, from: number, to: number | null): TimerRecord => {
  const t = startTimer(`t${from}`, "stopwatch", from, { subjectId });
  return to == null ? t : stopTimer(t, to);
};

describe("study time", () => {
  it("counts only sessions with a subject, and splits a session at midnight", () => {
    const segs = studySegments([
      session("math", at(21, 9), at(21, 10, 30)),
      session(null, at(21, 11), at(21, 12)),
      session("phys", at(21, 23), at(22, 1)),
    ], at(22, 9), TZ);
    const days = studyByDay(segs, ["2026-12-21", "2026-12-22"]);
    expect(days[0]!.ms).toBe(90 * 60_000 + 60 * 60_000);
    expect(days[1]!.ms).toBe(60 * 60_000);
    expect(days[0]!.bySubject.get("math")).toBe(90 * 60_000);
    expect(days[1]!.bySubject.get("phys")).toBe(60 * 60_000);
  });

  it("includes a running session up to now", () => {
    const segs = studySegments([session("math", at(21, 9), null)], at(21, 9, 45), TZ);
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ ms: 45 * 60_000, running: true });
  });

  it("stats: today, week, streaks, best day", () => {
    const segs = studySegments([
      session("m", at(19, 9), at(19, 12)), // Sat 3h
      session("m", at(20, 9), at(20, 11)), // Sun 2h
      session("m", at(21, 9), at(21, 9, 30)), // Mon 30m
    ], at(21, 20), TZ);
    const s = studyStats(segs, "2026-12-21", 120, 1);
    expect(s.todayMs).toBe(30 * 60_000);
    expect(s.weekMs).toBe(30 * 60_000); // week starts Monday the 21st
    expect(s.monthMs).toBe(330 * 60_000);
    expect(s.studyStreak).toBe(3);
    expect(s.goalStreak).toBe(2); // today hasn't reached 2h yet, so it counts from yesterday
    expect(s.bestDay).toEqual({ date: "2026-12-19", ms: 180 * 60_000 });
    expect(weekStartKey("2026-12-23", 0)).toBe("2026-12-20");
  });

  it("formats and grades", () => {
    expect(hms(3 * 3600_000 + 5 * 60_000 + 9000)).toBe("3:05:09");
    expect(hm(125 * 60_000)).toBe("2h 05m");
    expect([0, 30, 60, 100, 200].map((m) => heatLevel(m * 60_000, 120))).toEqual([0, 1, 2, 3, 4]);
  });

  it("ranks group members with live time and shared ranks for ties", () => {
    const now = at(21, 10);
    const r = ranking([
      { userId: "a", name: "Ana", ms: 3600_000, studyingSince: null },
      { userId: "b", name: "Ben", ms: 1800_000, studyingSince: at(21, 9, 30) },
      { userId: "c", name: "Cy", ms: 600_000, studyingSince: null },
    ], "c", now);
    expect(r.map((x) => [x.name, x.rank, x.me])).toEqual([["Ana", 1, false], ["Ben", 1, false], ["Cy", 3, true]]);
  });
});
