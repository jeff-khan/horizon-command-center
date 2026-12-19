import { describe, expect, it } from "vitest";
import { newTask, type Task } from "../src/model.js";
import { blockers, completeTask, createsCycle, filterTasks, isOverdue, postponeTask, priorityOf, validateTask } from "../src/tasks.js";
import { DAY, HOUR } from "../src/time.js";
import { fromZoned, toZoned } from "../src/zone.js";

const NOW = Date.parse("2026-12-19T09:00:00Z");
const mk = (p: Partial<Task> & { title: string }) => newTask(p, NOW, "dev-a");
const bounds = { start: Date.parse("2026-12-19T00:00:00Z"), end: Date.parse("2026-12-20T00:00:00Z"), weekEnd: Date.parse("2026-12-26T00:00:00Z") };

describe("validation", () => {
  it("requires a title and sane dates", () => {
    const t = mk({ title: " ", startAt: NOW + DAY, deadlineAt: NOW });
    const fields = validateTask(t).map((e) => e.field);
    expect(fields).toContain("title");
    expect(fields).toContain("startAt");
  });
  it("detects dependency cycles", () => {
    const a = mk({ title: "A" });
    const b = mk({ title: "B", dependsOn: [a.id] });
    const a2 = { ...a, dependsOn: [b.id] };
    expect(createsCycle(a2, [a, b])).toBe(true);
    expect(validateTask(a2, [a, b]).map((e) => e.field)).toContain("dependsOn");
  });
});

describe("overdue and dependencies", () => {
  it("open task past deadline is overdue; done one is not", () => {
    const t = mk({ title: "x", deadlineAt: NOW - HOUR });
    expect(isOverdue(t, NOW)).toBe(true);
    expect(isOverdue({ ...t, status: "done", completedAt: NOW }, NOW)).toBe(false);
  });
  it("blocked until dependency is done; blocking raises priority", () => {
    const a = mk({ title: "Collect data", deadlineAt: NOW + 2 * DAY });
    const b = mk({ title: "Write report", dependsOn: [a.id], deadlineAt: NOW + 2 * DAY });
    expect(blockers(b, [a, b]).map((t) => t.id)).toEqual([a.id]);
    expect(priorityOf(a, [a, b], NOW).score).toBeGreaterThan(priorityOf(b, [a, b], NOW).score);
    const aDone = { ...a, status: "done" as const, completedAt: NOW };
    expect(blockers(b, [aDone, b])).toEqual([]);
  });
});

describe("completion and recurrence", () => {
  it("completing a weekly task creates the next one at the same local time", () => {
    const tz = "Asia/Dhaka";
    const start = fromZoned({ year: 2026, month: 12, day: 21, hour: 9, minute: 0 }, tz);
    const t = mk({ title: "Lab", startAt: start, deadlineAt: start + 2 * HOUR, recurrence: { freq: "weekly" }, subtasks: [{ id: "s", title: "Prep", done: true }] });
    const { done, next } = completeTask(t, NOW, "dev-b", tz);
    expect(done.status).toBe("done");
    expect(done.version).toBe(2);
    expect(done.deviceId).toBe("dev-b");
    expect(next).not.toBeNull();
    expect(next!.id).not.toBe(t.id);
    expect(toZoned(next!.startAt!, tz)).toMatchObject({ day: 28, hour: 9 });
    expect(next!.deadlineAt! - next!.startAt!).toBe(2 * HOUR);
    expect(next!.subtasks[0]!.done).toBe(false);
    expect(next!.seriesId).toBe(t.id);
  });
  it("count-limited series ends", () => {
    const t = mk({ title: "x", deadlineAt: NOW, recurrence: { freq: "daily", count: 1 } });
    expect(completeTask(t, NOW, "d", "UTC").next).toBeNull();
  });
  it("postpone counts and shifts only this task", () => {
    const t = mk({ title: "x", deadlineAt: NOW + HOUR });
    const p = postponeTask(t, DAY, NOW, "d");
    expect(p.deadlineAt).toBe(NOW + HOUR + DAY);
    expect(p.postponeCount).toBe(1);
  });
});

describe("search and filter", () => {
  const cat = "cat-uni";
  const tasks = [
    mk({ title: "Thermodynamics assignment", categoryId: cat, deadlineAt: NOW + 5 * HOUR, importance: 2, tags: ["eee"] }),
    mk({ title: "Café visit", deadlineAt: NOW + 3 * DAY, importance: 5 }),
    mk({ title: "Old lab report", deadlineAt: NOW - HOUR, importance: 3 }),
    { ...mk({ title: "Done thing" }), status: "done" as const, completedAt: NOW },
  ];
  it("text search folds accents and case, across fields", () => {
    expect(filterTasks(tasks, { text: "cafe" }, NOW, bounds).map((r) => r.task.title)).toEqual(["Café visit"]);
    expect(filterTasks(tasks, { text: "EEE" }, NOW, bounds)).toHaveLength(1);
  });
  it("filters by deadline window, category and status", () => {
    expect(filterTasks(tasks, { deadline: "overdue" }, NOW, bounds).map((r) => r.task.title)).toEqual(["Old lab report"]);
    expect(filterTasks(tasks, { deadline: "today" }, NOW, bounds)).toHaveLength(2);
    expect(filterTasks(tasks, { categoryIds: [cat] }, NOW, bounds)).toHaveLength(1);
    expect(filterTasks(tasks, { statuses: ["done"] }, NOW, bounds)).toHaveLength(1);
    expect(filterTasks(tasks, {}, NOW, bounds)).toHaveLength(3);
  });
  it("sorts by priority by default", () => {
    expect(filterTasks(tasks, {}, NOW, bounds).at(-1)!.task.title).toBe("Café visit");
  });
});
