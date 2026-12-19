import { describe, expect, it } from "vitest";
import type { ReminderConfig } from "../src/model.js";
import { dueFirings, inQuietHours, modeFor, reminderInstances, reminderText, withDefaultReminder, type Delivery, type ReminderSource } from "../src/reminders.js";
import { fromZoned } from "../src/zone.js";

const TZ = "Asia/Dhaka";
const at = (h: number, m = 0, s = 0) => fromZoned({ year: 2026, month: 12, day: 21, hour: h, minute: m, second: s }, TZ);
const MIN = 60_000;
const rule = (p: Partial<ReminderConfig> = {}): ReminderConfig => ({ id: "r1", offsetMin: 30, anchor: "deadline", mode: "notify", repeatEveryMin: 0, repeatCount: 0, escalate: false, message: null, ...p });
const src = (p: Partial<ReminderSource> = {}): ReminderSource => ({ kind: "task", id: "t1", title: "EEE report", startAt: null, deadlineAt: at(17), reminders: [rule()], done: false, critical: false, ...p });
const off = { enabled: false, startMin: 0, endMin: 0 };
const deliver = (key: string, attempt: number, firedAt: number, action: Delivery["action"] = null, snoozeUntil: number | null = null): Delivery => ({
  id: `${key}#${attempt}`, instanceKey: key, sourceKind: "task", sourceId: "t1", title: "x", attempt, firedAt, mode: "notify", action, snoozeUntil, text: "",
});

describe("reminders", () => {
  it("fires 30 minutes before the deadline with a spoken sentence", () => {
    const inst = reminderInstances([src()], at(0), at(23));
    expect(inst[0]!.fireAt).toBe(at(16, 30));
    expect(dueFirings(inst, [], at(16, 29, 59), { tz: TZ, quiet: off })).toEqual([]);
    const due = dueFirings(inst, [], at(16, 30), { tz: TZ, quiet: off });
    expect(due.length).toBe(1);
    expect(due[0]!.text).toBe("EEE report is due in 30 minutes.");
    expect(due[0]!.late).toBe(false);
  });
  it("does not fire twice once delivered, and stops when answered", () => {
    const inst = reminderInstances([src()], at(0), at(23));
    const k = inst[0]!.key;
    expect(dueFirings(inst, [deliver(k, 0, at(16, 30))], at(16, 31), { tz: TZ, quiet: off })).toEqual([]);
    expect(dueFirings(inst, [deliver(k, 0, at(16, 30), "dismiss")], at(16, 50), { tz: TZ, quiet: off })).toEqual([]);
  });
  it("repeats until acknowledged, escalating notify → voice → alarm", () => {
    const s = src({ reminders: [rule({ repeatEveryMin: 5, repeatCount: 2, escalate: true })] });
    const inst = reminderInstances([s], at(0), at(23));
    const k = inst[0]!.key;
    let due = dueFirings(inst, [deliver(k, 0, at(16, 30))], at(16, 35), { tz: TZ, quiet: off });
    expect([due[0]!.attempt, due[0]!.mode]).toEqual([1, "voice"]);
    due = dueFirings(inst, [deliver(k, 0, at(16, 30)), deliver(k, 1, at(16, 35))], at(16, 40), { tz: TZ, quiet: off });
    expect([due[0]!.attempt, due[0]!.mode]).toEqual([2, "alarm"]);
    // repeatCount reached
    expect(dueFirings(inst, [deliver(k, 0, at(16, 30)), deliver(k, 1, at(16, 35)), deliver(k, 2, at(16, 40))], at(16, 50), { tz: TZ, quiet: off })).toEqual([]);
  });
  it("snooze fires again at the snooze time", () => {
    const inst = reminderInstances([src({ reminders: [rule({ mode: "alarm" })] })], at(0), at(23));
    const k = inst[0]!.key;
    const ds = [deliver(k, 0, at(16, 30), "snooze", at(16, 40))];
    expect(dueFirings(inst, ds, at(16, 39), { tz: TZ, quiet: off })).toEqual([]);
    const due = dueFirings(inst, ds, at(16, 40), { tz: TZ, quiet: off });
    expect([due[0]!.attempt, due[0]!.mode]).toEqual([1, "alarm"]);
  });
  it("quiet hours turn voice/alarm into a silent notification unless critical", () => {
    const q = { enabled: true, startMin: 22 * 60, endMin: 7 * 60 };
    expect(inQuietHours(at(23), TZ, q)).toBe(true);
    expect(inQuietHours(at(6, 59), TZ, q)).toBe(true);
    expect(inQuietHours(at(7), TZ, q)).toBe(false);
    const s = src({ deadlineAt: at(23, 30), reminders: [rule({ mode: "alarm" })] });
    expect(dueFirings(reminderInstances([s], at(0), at(23, 59)), [], at(23), { tz: TZ, quiet: q })[0]!.mode).toBe("notify");
    const c = { ...s, critical: true };
    expect(dueFirings(reminderInstances([c], at(0), at(23, 59)), [], at(23), { tz: TZ, quiet: q })[0]!.mode).toBe("alarm");
  });
  it("a reminder missed while the app was closed is marked late", () => {
    const due = dueFirings(reminderInstances([src()], at(0), at(23)), [], at(16, 55), { tz: TZ, quiet: off });
    expect(due[0]!.late).toBe(true);
  });
  it("done items do not remind; start anchors fall back to the deadline", () => {
    expect(reminderInstances([src({ done: true })], at(0), at(23))).toEqual([]);
    const i = reminderInstances([src({ reminders: [rule({ anchor: "start", offsetMin: 0 })] })], at(0), at(23));
    expect(i[0]!.anchor).toBe("deadline");
    expect(reminderText(i[0]!, at(17))).toBe("EEE report is due now.");
  });
  it("blocks say 'starts', and a custom message wins", () => {
    const b = src({ kind: "block", title: "Physics class", startAt: at(9), deadlineAt: at(10), reminders: [rule({ anchor: "start", offsetMin: 10 })] });
    const i = reminderInstances([b], at(0), at(23))[0]!;
    expect(reminderText(i, at(8, 50))).toBe("Physics class starts in 10 minutes.");
    const m = reminderInstances([{ ...b, reminders: [rule({ anchor: "start", message: "Leave for class!" })] }], at(0), at(23))[0]!;
    expect(reminderText(m, at(8, 50))).toBe("Leave for class!");
  });
  it("default reminder applies only to items without their own", () => {
    const d = { enabled: true, offsetMin: 15, mode: "notify" as const };
    expect(withDefaultReminder(src({ reminders: [] }), d).reminders[0]!.offsetMin).toBe(15);
    expect(withDefaultReminder(src(), d).reminders[0]!.offsetMin).toBe(30);
  });
  it("escalation ladder", () => {
    expect(modeFor(rule({ mode: "notify", escalate: true }), 0)).toBe("notify");
    expect(modeFor(rule({ mode: "voice", escalate: true }), 1)).toBe("alarm");
    expect(modeFor(rule({ mode: "notify" }), 3)).toBe("notify");
  });
});

import { osIdFor, plannedFirings } from "../src/reminders.js";
describe("planned firings for OS schedulers", () => {
  it("lists the first firing and its repeats with escalation and spoken text at fire time", () => {
    const s = src({ reminders: [rule({ repeatEveryMin: 5, repeatCount: 2, escalate: true })] });
    const p = plannedFirings(reminderInstances([s], at(0), at(23)), [], at(9), at(23), { tz: TZ, quiet: off });
    expect(p.map((x) => [x.attempt, x.mode, x.body])).toEqual([
      [0, "notify", "EEE report is due in 30 minutes."],
      [1, "voice", "EEE report is due in 25 minutes."],
      [2, "alarm", "EEE report is due in 20 minutes."],
    ]);
    expect(new Set(p.map((x) => x.osId)).size).toBe(3);
    expect(p.every((x) => x.osId > 0 && x.osId < 2 ** 31)).toBe(true);
  });
  it("skips delivered attempts and follows a snooze", () => {
    const inst = reminderInstances([src({ reminders: [rule({ mode: "alarm" })] })], at(0), at(23));
    const k = inst[0]!.key;
    expect(plannedFirings(inst, [deliver(k, 0, at(16, 30), "dismiss")], at(16, 31), at(23), { tz: TZ, quiet: off })).toEqual([]);
    const p = plannedFirings(inst, [deliver(k, 0, at(16, 30), "snooze", at(16, 45))], at(16, 31), at(23), { tz: TZ, quiet: off });
    expect(p.map((x) => [x.attempt, x.at])).toEqual([[1, at(16, 45)]]);
  });
  it("quiet hours are judged at fire time", () => {
    const s = src({ deadlineAt: at(23, 30), reminders: [rule({ mode: "alarm" })] });
    const p = plannedFirings(reminderInstances([s], at(0), at(23, 59)), [], at(9), at(23, 59), { tz: TZ, quiet: { enabled: true, startMin: 22 * 60, endMin: 7 * 60 } });
    expect([p[0]!.mode, p[0]!.quiet]).toEqual(["notify", true]);
  });
  it("os ids are stable", () => {
    expect(osIdFor("a#0")).toBe(osIdFor("a#0"));
    expect(osIdFor("a#0")).not.toBe(osIdFor("a#1"));
  });
});
