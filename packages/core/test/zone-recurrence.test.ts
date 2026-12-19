import { describe, expect, it } from "vitest";
import { fromZoned, toZoned, startOfLocalDay } from "../src/zone.js";
import { describeRule, expandOccurrences, nextOccurrence } from "../src/recurrence.js";

const NY = "America/New_York";
const DHAKA = "Asia/Dhaka";

describe("zone helpers", () => {
  it("round-trips wall-clock time", () => {
    const t = fromZoned({ year: 2026, month: 12, day: 19, hour: 9, minute: 30 }, DHAKA);
    expect(new Date(t).toISOString()).toBe("2026-12-19T03:30:00.000Z");
    expect(toZoned(t, DHAKA)).toMatchObject({ hour: 9, minute: 30, day: 19 });
  });
  it("handles spring-forward gap by moving forward", () => {
    // 2026-03-08 02:30 does not exist in New York.
    const t = fromZoned({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, NY);
    expect(toZoned(t, NY).hour).toBe(3);
  });
  it("picks the earlier instant in the fall-back overlap", () => {
    const t = fromZoned({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, NY);
    expect(new Date(t).toISOString()).toBe("2026-11-01T05:30:00.000Z"); // EDT
  });
  it("start of local day", () => {
    const t = Date.parse("2026-12-19T20:00:00Z"); // 02:00 on Dec 20 in Dhaka
    expect(new Date(startOfLocalDay(t, DHAKA)).toISOString()).toBe("2026-12-19T18:00:00.000Z");
  });
});

describe("recurrence", () => {
  it("weekly class stays at 09:00 local across DST", () => {
    const start = fromZoned({ year: 2026, month: 10, day: 26, hour: 9, minute: 0 }, NY); // Monday
    const occ = expandOccurrences({ freq: "weekly" }, start, NY, start, start + 21 * 86400_000);
    expect(occ).toHaveLength(3);
    for (const t of occ) expect(toZoned(t, NY)).toMatchObject({ hour: 9, minute: 0, weekday: 1 });
    // Across the Nov 1 change the gap is 7 days + 1 hour in UTC.
    expect(occ[1]! - occ[0]!).toBe(7 * 86400_000 + 3600_000);
  });
  it("multiple weekdays in order", () => {
    const start = fromZoned({ year: 2026, month: 12, day: 14, hour: 7, minute: 0 }, DHAKA); // Monday
    const occ = expandOccurrences({ freq: "weekly", byWeekday: [5, 1, 3] }, start, DHAKA, start, start + 14 * 86400_000);
    expect(occ.map((t) => toZoned(t, DHAKA).weekday)).toEqual([1, 3, 5, 1, 3, 5]);
  });
  it("every 2 days with count", () => {
    const start = Date.parse("2026-12-01T10:00:00Z");
    const occ = expandOccurrences({ freq: "daily", interval: 2, count: 3 }, start, "UTC", start, start + 30 * 86400_000);
    expect(occ.map((t) => new Date(t).getUTCDate())).toEqual([1, 3, 5]);
  });
  it("monthly on the 31st skips short months", () => {
    const start = Date.parse("2027-01-31T12:00:00Z");
    const occ = expandOccurrences({ freq: "monthly" }, start, "UTC", start, Date.parse("2027-06-01T00:00:00Z"));
    expect(occ.map((t) => new Date(t).getUTCMonth() + 1)).toEqual([1, 3, 5]);
  });
  it("respects until and exdates", () => {
    const start = Date.parse("2026-12-01T10:00:00Z");
    const ex = Date.parse("2026-12-02T10:00:00Z");
    const occ = expandOccurrences({ freq: "daily", until: Date.parse("2026-12-04T10:00:00Z"), exdates: [ex] }, start, "UTC", start, start + 30 * 86400_000);
    expect(occ.map((t) => new Date(t).getUTCDate())).toEqual([1, 3, 4]);
  });
  it("next occurrence after a time", () => {
    const start = Date.parse("2026-12-01T10:00:00Z");
    expect(new Date(nextOccurrence({ freq: "weekly" }, start, "UTC", start)!).toISOString()).toBe("2026-12-08T10:00:00.000Z");
  });
  it("describes rules", () => {
    expect(describeRule({ freq: "weekly", interval: 2, byWeekday: [3, 1] })).toBe("Every 2 weeks on Mon, Wed");
    expect(describeRule({ freq: "daily" })).toBe("Daily");
  });
});
