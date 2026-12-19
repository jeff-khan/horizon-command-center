import { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { dateKey, toZoned, type FocusSession, type Goal, type Habit, type HabitLog } from "@horizon/core";
import { tz } from "./format.js";
import { useStore } from "./store.js";

const EMPTY_H: Habit[] = [];
const EMPTY_L: HabitLog[] = [];
const EMPTY_G: Goal[] = [];
const EMPTY_S: FocusSession[] = [];

export function useHabits(): Habit[] {
  const s = useStore();
  return useLiveQuery(() => s.habits(), [s]) ?? EMPTY_H;
}
export function useHabitLogs(): HabitLog[] {
  const s = useStore();
  return useLiveQuery(() => s.habitLogs(), [s]) ?? EMPTY_L;
}
export function useGoals(): Goal[] {
  const s = useStore();
  return useLiveQuery(() => s.goals(), [s]) ?? EMPTY_G;
}

/** Finished focus timers, as analytics sessions. */
export function useFocusSessions(): FocusSession[] {
  const s = useStore();
  const hist = useLiveQuery(() => s.timerHistory(5000), [s]);
  return useMemo(
    () => (hist ? hist.filter((t) => t.endedAt != null && t.accumulatedMs > 0).map((t) => ({ taskId: t.taskId, endedAt: t.endedAt!, minutes: t.accumulatedMs / 60000 })) : EMPTY_S),
    [hist],
  );
}

export const todayKey = (now: number) => dateKey(toZoned(now, tz));
