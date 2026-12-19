import { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  busyFromItems,
  expandBlocks,
  expandRoutine,
  routineItems,
  startOfLocalDay,
  taskItems,
  type CalendarItem,
  type RoutineActivity,
  type RoutineAssignment,
  type RoutineTemplate,
  type Task,
  type TimeBlock,
} from "@horizon/core";
import { useNow } from "@horizon/ui";
import { tz } from "./format.js";
import { useStore } from "./store.js";

const EMPTY_B: TimeBlock[] = [];
const EMPTY_R = { templates: [] as RoutineTemplate[], activities: [] as RoutineActivity[], assignments: [] as RoutineAssignment[] };

export function useBlocks(): TimeBlock[] {
  const s = useStore();
  return useLiveQuery(() => s.blocks(), [s]) ?? EMPTY_B;
}

export function useRoutine() {
  const s = useStore();
  return useLiveQuery(() => s.routine(), [s]) ?? EMPTY_R;
}

/** Everything on the calendar in [from, to): scheduled tasks, deadlines, blocks, routine. */
export function useCalendarItems(tasks: Task[], from: number, to: number, opts: { includeDone?: boolean } = {}): CalendarItem[] {
  const blocks = useBlocks();
  const r = useRoutine();
  return useMemo(
    () =>
      [
        ...taskItems(tasks, from, to, opts),
        ...expandBlocks(blocks, from, to, tz),
        ...routineItems(expandRoutine(r.templates, r.activities, r.assignments, from, to, tz)),
      ].sort((a, b) => a.start - b.start || a.end - b.end),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, blocks, r, from, to, opts.includeDone],
  );
}

/** Busy time from today to 60 days ahead: scheduled tasks, calendar blocks and routine. */
export function useBusy(tasks: Task[]) {
  const now = useNow();
  const day = startOfLocalDay(now, tz);
  const items = useCalendarItems(tasks, day, day + 60 * 86400_000);
  return useMemo(() => busyFromItems(items), [items]);
}

/** Busy time that is NOT a task (blocks + routine), for re-planning tasks. */
export function useFixedBusy(tasks: Task[]) {
  const now = useNow();
  const day = startOfLocalDay(now, tz);
  const items = useCalendarItems(tasks, day, day + 60 * 86400_000);
  return useMemo(() => busyFromItems(items.filter((i) => i.source !== "task")), [items]);
}

export const KIND_LABEL: Record<string, string> = {
  fixed: "Fixed",
  flexible: "Flexible",
  break: "Break",
  focus: "Focus",
  task: "Task",
  routine: "Routine",
  deadline: "Deadline",
};
