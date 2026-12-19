import type { Task } from "@horizon/core";

/**
 * A value that changes whenever any task's start or deadline is crossed,
 * or the minute changes. Use it as a memo dependency so lists (overdue,
 * active, upcoming) update the very second a boundary passes, without
 * re-sorting every task every second.
 */
export function boundaryKey(tasks: Task[], now: number): string {
  let crossed = 0;
  for (const t of tasks) {
    if (t.deadlineAt != null && t.deadlineAt <= now) crossed++;
    if (t.startAt != null && t.startAt <= now) crossed++;
  }
  return `${Math.floor(now / 60_000)}:${crossed}`;
}
