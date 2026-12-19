import { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  expandBlocks,
  expandRoutine,
  reminderInstances,
  startOfLocalDay,
  withDefaultReminder,
  type Delivery,
  type ReminderConfig,
  type ReminderInstance,
  type ReminderSource,
  type Task,
} from "@horizon/core";
import { useNow } from "@horizon/ui";
import { useBlocks, useRoutine } from "./calendar.js";
import { tz } from "./format.js";
import { usePrefs } from "./prefs.js";
import { useStore } from "./store.js";

const H = 3600_000;

/** Reminder instances from tasks, calendar blocks and the routine, from 24 h ago to 48 h ahead. */
export function useReminderInstances(tasks: Task[]): ReminderInstance[] {
  const blocks = useBlocks();
  const routine = useRoutine();
  const prefs = usePrefs();
  const now = useNow();
  const hour = Math.floor(now / H);
  return useMemo(() => {
    const from = hour * H - 24 * H;
    const to = hour * H + 48 * H;
    const sources: ReminderSource[] = [];
    for (const t of tasks) {
      if (t.deletedAt != null || t.status === "done" || t.status === "archived") continue;
      if (t.startAt == null && t.deadlineAt == null) continue;
      sources.push(
        withDefaultReminder(
          { kind: "task", id: t.id, title: t.title, startAt: t.startAt, deadlineAt: t.deadlineAt, reminders: t.reminders, done: false, critical: t.importance === 1 || t.deadlineCriticality === "high" },
          prefs.defaultReminder,
        ),
      );
    }
    for (const it of expandBlocks(blocks, from, to, tz)) {
      const row = blocks.find((b) => b.id === it.rowId);
      if (!row?.reminders.length) continue;
      sources.push({ kind: "block", id: `${it.rowId}@${it.start}`, title: it.title, startAt: it.start, deadlineAt: it.end, reminders: row.reminders, done: false, critical: row.kind === "fixed" });
    }
    const rr = prefs.routineReminder;
    for (const o of expandRoutine(routine.templates, routine.activities, routine.assignments, from, to, tz)) {
      const act = routine.activities.find((a) => a.id === o.activityId);
      let rem: ReminderConfig[] = act?.reminders ?? [];
      if (!rem.length && rr.enabled && (!rr.fixedOnly || o.isFixed))
        rem = [{ id: "routine", offsetMin: rr.offsetMin, anchor: "start", mode: rr.mode, repeatEveryMin: 0, repeatCount: 0, escalate: false, message: null }];
      if (!rem.length) continue;
      sources.push({ kind: "routine", id: `${o.activityId}@${o.start}`, title: o.title, startAt: o.start, deadlineAt: o.end, reminders: rem, done: false, critical: false });
    }
    return reminderInstances(sources, from, to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, blocks, routine, prefs.defaultReminder, prefs.routineReminder, hour]);
}

const EMPTY: Delivery[] = [];
export function useDeliveries(sinceHours = 26): Delivery[] {
  const s = useStore();
  const now = useNow();
  const since = (Math.floor(now / H) - sinceHours) * H;
  return useLiveQuery(() => s.deliveries(since), [s, since]) ?? EMPTY;
}

/** Start of today, for "today" filters. */
export const todayStart = (now: number) => startOfLocalDay(now, tz);
