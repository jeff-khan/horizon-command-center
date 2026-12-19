import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "../src/quickadd.js";
import { toZoned } from "../src/zone.js";

const TZ = "Asia/Dhaka";
// Saturday 19 Dec 2026, 15:00 in Dhaka
const NOW = Date.parse("2026-12-19T09:00:00Z");
const CATS = ["University", "Projects", "Programming", "Health and Routine"];
const local = (ms: number | null) => (ms == null ? null : toZoned(ms, TZ));

describe("quick add", () => {
  it("parsed times land on the whole minute even when 'now' has seconds", () => {
    const r = parseQuickAdd("Essay fri 5pm", NOW + 8_437, TZ, CATS);
    expect(r.deadlineAt! % 60_000).toBe(0);
    const s = parseQuickAdd("Call at 9am", NOW + 8_437, TZ, CATS);
    expect(s.startAt! % 60_000).toBe(0);
  });
  it("parses the full example", () => {
    const r = parseQuickAdd("EEE report tomorrow 5pm !high #university ~45m", NOW, TZ, CATS);
    expect(r.title).toBe("EEE report");
    expect(local(r.deadlineAt)).toMatchObject({ day: 20, hour: 17, minute: 0 });
    expect(r.importance).toBe(3);
    expect(r.category).toBe("University");
    expect(r.estimateMin).toBe(45);
    expect(r.ambiguities).toEqual([]);
  });
  it("'at' makes a start time", () => {
    const r = parseQuickAdd("Call bank at 4:30pm", NOW, TZ);
    expect(r.title).toBe("Call bank");
    expect(local(r.startAt)).toMatchObject({ day: 19, hour: 16, minute: 30 });
    expect(r.deadlineAt).toBeNull();
  });
  it("a time already passed today rolls to tomorrow", () => {
    const r = parseQuickAdd("Stretch 8am", NOW, TZ);
    expect(local(r.deadlineAt)).toMatchObject({ day: 20, hour: 8 });
  });
  it("date without time = end of day deadline", () => {
    const r = parseQuickAdd("Essay due fri", NOW, TZ);
    expect(r.title).toBe("Essay");
    expect(local(r.deadlineAt)).toMatchObject({ day: 25, hour: 23, minute: 59 });
  });
  it("flags ambiguous hours", () => {
    const r = parseQuickAdd("Meet Rafi at 5", NOW, TZ);
    expect(r.ambiguities.length).toBe(1);
    expect(local(r.startAt)).toMatchObject({ hour: 17 });
  });
  it("keeps plain numbers in the title", () => {
    expect(parseQuickAdd("Read chapter 4", NOW, TZ).title).toBe("Read chapter 4");
  });
  it("relative and absolute dates", () => {
    expect(local(parseQuickAdd("x in 3 days", NOW, TZ).deadlineAt)).toMatchObject({ day: 22 });
    expect(parseQuickAdd("x in 90 min", NOW, TZ).deadlineAt).toBe(NOW + 90 * 60_000);
    expect(local(parseQuickAdd("x 2027-01-05 10:00", NOW, TZ).deadlineAt)).toMatchObject({ year: 2027, month: 1, day: 5, hour: 10 });
    expect(local(parseQuickAdd("x 3 jan", NOW, TZ).deadlineAt)).toMatchObject({ year: 2027, month: 1, day: 3 });
    expect(local(parseQuickAdd("x dec 24 9am", NOW, TZ).deadlineAt)).toMatchObject({ year: 2026, month: 12, day: 24, hour: 9 });
  });
  it("recurrence, tags and bang importance", () => {
    const r = parseQuickAdd("Gym every mon wed fri at 7am ~1h #health #fitness !!!", NOW, TZ, CATS);
    expect(r.title).toBe("Gym");
    expect(r.recurrence).toEqual({ freq: "weekly", byWeekday: [1, 3, 5] });
    expect(r.category).toBe("Health and Routine");
    expect(r.tags).toEqual(["fitness"]);
    expect(r.importance).toBe(1);
    expect(r.estimateMin).toBe(60);
    expect(parseQuickAdd("Standup weekdays 10am", NOW, TZ).recurrence).toEqual({ freq: "weekly", byWeekday: [1, 2, 3, 4, 5] });
    expect(parseQuickAdd("Rent every month", NOW, TZ).recurrence).toEqual({ freq: "monthly" });
  });
  it("never returns an empty title", () => {
    expect(parseQuickAdd("tomorrow", NOW, TZ).title).toBe("tomorrow");
  });
});
