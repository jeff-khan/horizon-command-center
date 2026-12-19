/**
 * Task rules: validation, overdue detection, dependencies, completion,
 * recurring instances, search and filtering. Pure functions.
 */
import { computePriority, type PriorityLevel, type PriorityResult } from "./priority.js";
import { nextOccurrence } from "./recurrence.js";
import { newId, type Task, type TaskStatus } from "./model.js";

export const OPEN_STATUSES: TaskStatus[] = ["inbox", "pending", "active", "waiting", "parked"];
export const isOpen = (t: Task) => t.deletedAt == null && OPEN_STATUSES.includes(t.status);

export interface ValidationError {
  field: keyof Task | "subtasks" | (string & {});
  message: string;
}

export function validateTask(t: Task, all: Task[] = []): ValidationError[] {
  const e: ValidationError[] = [];
  if (!t.title.trim()) e.push({ field: "title", message: "Give the task a title." });
  if (t.title.length > 300) e.push({ field: "title", message: "Keep the title under 300 characters." });
  if (t.startAt != null && t.deadlineAt != null && t.startAt > t.deadlineAt)
    e.push({ field: "startAt", message: "The start is after the deadline." });
  if (t.estimateMin != null && (t.estimateMin < 0 || t.estimateMin > 60 * 24 * 30))
    e.push({ field: "estimateMin", message: "Estimate must be between 0 minutes and 30 days." });
  if (t.dependsOn.includes(t.id)) e.push({ field: "dependsOn", message: "A task can't depend on itself." });
  else if (t.dependsOn.length && createsCycle(t, all))
    e.push({ field: "dependsOn", message: "These dependencies would create a loop." });
  return e;
}

/** True if t's dependencies (transitively) lead back to t. */
export function createsCycle(t: Task, all: Task[]): boolean {
  const byId = new Map(all.map((x) => [x.id, x]));
  byId.set(t.id, t);
  const seen = new Set<string>();
  const stack = [...t.dependsOn];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === t.id) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const dep = byId.get(id);
    if (dep) stack.push(...dep.dependsOn);
  }
  return false;
}

/** Unfinished tasks this one is waiting on. */
export function blockers(t: Task, all: Task[]): Task[] {
  const byId = new Map(all.map((x) => [x.id, x]));
  return t.dependsOn.map((id) => byId.get(id)).filter((d): d is Task => !!d && isOpen(d));
}

export function isOverdue(t: Task, now: number): boolean {
  return isOpen(t) && t.deadlineAt != null && t.deadlineAt <= now;
}

/** Number of open tasks that depend on t. */
export function blocksCount(t: Task, all: Task[]): number {
  return all.filter((x) => isOpen(x) && x.dependsOn.includes(t.id)).length;
}

export function priorityOf(t: Task, all: Task[], now: number): PriorityResult {
  return computePriority(
    {
      importance: t.importance,
      deadlineAt: t.deadlineAt,
      estimateMin: t.estimateMin,
      actualMin: t.actualMin,
      deadlineCriticality: t.deadlineCriticality,
      postponeConsequence: t.postponeConsequence,
      blocksCount: blocksCount(t, all),
      isBlocked: blockers(t, all).length > 0,
      flexibility: t.flexibility,
      override: t.priorityOverride,
      completed: !isOpen(t),
    },
    now,
  );
}

export function subtaskProgress(t: Task): { done: number; total: number } {
  return { done: t.subtasks.filter((s) => s.done).length, total: t.subtasks.length };
}

/** Bump sync metadata for a local edit. */
export function touch<T extends { updatedAt: number; version: number; deviceId: string }>(
  row: T,
  now: number,
  deviceId: string,
): T {
  return { ...row, updatedAt: now, version: row.version + 1, deviceId };
}

/**
 * Complete a task. For a recurring task, also returns the next instance
 * (the original keeps its history; nothing is overwritten).
 */
export function completeTask(t: Task, now: number, deviceId: string, tz: string): { done: Task; next: Task | null } {
  const done = touch({ ...t, status: "done" as const, completedAt: now }, now, deviceId);
  if (!t.recurrence) return { done, next: null };
  const anchor = t.startAt ?? t.deadlineAt;
  if (anchor == null) return { done, next: null };
  const seriesStart = anchor; // occurrences are generated relative to this instance
  const nextAnchor = nextOccurrence({ ...t.recurrence, count: null }, seriesStart, tz, anchor);
  if (nextAnchor == null) return { done, next: null };
  if (t.recurrence.until != null && nextAnchor > t.recurrence.until) return { done, next: null };
  const shift = nextAnchor - anchor;
  const next: Task = {
    ...t,
    id: newId(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    deviceId,
    status: "pending",
    completedAt: null,
    actualMin: 0,
    postponeCount: 0,
    startAt: t.startAt != null ? t.startAt + shift : null,
    deadlineAt: t.deadlineAt != null ? t.deadlineAt + shift : null,
    subtasks: t.subtasks.map((s) => ({ ...s, id: newId(), done: false })),
    seriesId: t.seriesId ?? t.id,
    recurrence: t.recurrence.count != null ? { ...t.recurrence, count: t.recurrence.count - 1 } : t.recurrence,
  };
  if (next.recurrence?.count != null && next.recurrence.count <= 0) return { done, next: null };
  return { done, next };
}

export function reopenTask(t: Task, now: number, deviceId: string): Task {
  return touch({ ...t, status: "pending", completedAt: null }, now, deviceId);
}

/** Move a task's dates later; counts as a postponement. Never touches other tasks. */
export function postponeTask(t: Task, byMs: number, now: number, deviceId: string): Task {
  return touch(
    {
      ...t,
      startAt: t.startAt != null ? t.startAt + byMs : null,
      deadlineAt: t.deadlineAt != null ? t.deadlineAt + byMs : null,
      postponeCount: t.postponeCount + 1,
    },
    now,
    deviceId,
  );
}

// ---------- search & filter ----------

export type DeadlineFilter = "any" | "overdue" | "today" | "week" | "none";
export interface TaskFilter {
  text?: string;
  categoryIds?: string[];
  priorities?: PriorityLevel[];
  statuses?: TaskStatus[];
  deadline?: DeadlineFilter;
  tag?: string;
}

export type SortKey = "priority" | "deadline" | "created" | "title";

/** Fold case and accents for matching. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function filterTasks(
  tasks: Task[],
  f: TaskFilter,
  now: number,
  dayBounds: { start: number; end: number; weekEnd: number },
  sort: SortKey = "priority",
): { task: Task; priority: PriorityResult }[] {
  const terms = f.text ? fold(f.text).split(/\s+/).filter(Boolean) : [];
  const live = tasks.filter((t) => t.deletedAt == null);
  const rows = live
    .filter((t) => (f.statuses?.length ? f.statuses.includes(t.status) : isOpen(t)))
    .filter((t) => !f.categoryIds?.length || (t.categoryId != null && f.categoryIds.includes(t.categoryId)))
    .filter((t) => !f.tag || t.tags.includes(f.tag))
    .filter((t) => {
      switch (f.deadline ?? "any") {
        case "overdue":
          return isOverdue(t, now);
        case "today":
          return t.deadlineAt != null && t.deadlineAt >= dayBounds.start && t.deadlineAt < dayBounds.end;
        case "week":
          return t.deadlineAt != null && t.deadlineAt >= now && t.deadlineAt < dayBounds.weekEnd;
        case "none":
          return t.deadlineAt == null;
        default:
          return true;
      }
    })
    .filter((t) => {
      if (!terms.length) return true;
      const hay = fold([t.title, t.description, t.notes, t.tags.join(" "), t.subtasks.map((s) => s.title).join(" ")].join(" "));
      return terms.every((term) => hay.includes(term));
    })
    .map((task) => ({ task, priority: priorityOf(task, live, now) }))
    .filter((r) => !f.priorities?.length || f.priorities.includes(r.priority.level));

  const rank = { critical: 3, high: 2, medium: 1, low: 0 } as const;
  const cmp: Record<SortKey, (a: (typeof rows)[0], b: (typeof rows)[0]) => number> = {
    priority: (a, b) =>
      rank[b.priority.level] - rank[a.priority.level] ||
      b.priority.score - a.priority.score ||
      (a.task.deadlineAt ?? Infinity) - (b.task.deadlineAt ?? Infinity),
    deadline: (a, b) => (a.task.deadlineAt ?? Infinity) - (b.task.deadlineAt ?? Infinity),
    created: (a, b) => b.task.createdAt - a.task.createdAt,
    title: (a, b) => a.task.title.localeCompare(b.task.title),
  };
  return rows.sort((a, b) => cmp[sort](a, b) || a.task.id.localeCompare(b.task.id));
}
