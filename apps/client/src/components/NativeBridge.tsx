import { useEffect, useMemo } from "react";
import { isOpen, plannedFirings, studyStats, type Delivery } from "@horizon/core";
import { useNow } from "@horizon/ui";
import { tz } from "../lib/format.js";
import { platform } from "../lib/platform.js";
import { usePrefs } from "../lib/prefs.js";
import { useDeliveries, useReminderInstances } from "../lib/reminders.js";
import { go } from "../lib/router.js";
import { useStore, useTasks } from "../lib/store.js";
import { keyOf, useStudySessions, useStudyToday, useSubjects } from "../lib/study.js";
import { toast } from "./Toast.js";

/**
 * On Android, keeps the OS alarm schedule in step with the app's reminders
 * (next 7 days, up to 60 firings) and handles taps on notification buttons.
 * Renders nothing; does nothing in a browser or on Windows.
 */
export function NativeBridge() {
  if (platform !== "android") return null;
  return <AndroidBridge />;
}

function AndroidBridge() {
  const store = useStore();
  const tasks = useTasks();
  const instances = useReminderInstances(tasks);
  const deliveries = useDeliveries();
  const prefs = usePrefs();
  const now = useNow();
  const slot = Math.floor(now / 60_000);
  const planned = useMemo(
    () => plannedFirings(instances, deliveries, now, now + 7 * 86400_000, { tz, quiet: prefs.quiet }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [instances, deliveries, prefs.quiet, slot],
  );

  useEffect(() => {
    void import("../lib/native-android.js").then((m) => m.initAndroid()).catch(() => undefined);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void import("../lib/native-android.js").then((m) => m.syncAndroid(planned)).catch((e: unknown) => console.warn("schedule failed", e)), 1500);
    return () => clearTimeout(t);
  }, [planned]);

  // Home-screen widget: soonest open deadlines and today's study time.
  const subjects = useSubjects();
  const studySessions = useStudySessions();
  const segs = useStudyToday();
  const widget = useMemo(() => {
    const items = tasks
      .filter((t) => t.deletedAt == null && isOpen(t) && t.deadlineAt != null && t.deadlineAt > now)
      .sort((a, b) => a.deadlineAt! - b.deadlineAt!)
      .slice(0, 8)
      .map((t) => ({ title: t.title, deadlineAt: t.deadlineAt! }));
    const running = studySessions.find((t) => t.endedAt == null && t.runningSince != null);
    const st = studyStats(segs, keyOf(now), prefs.studyGoalMin, prefs.weekStartsOn);
    const live = running ? now - running.runningSince! : 0;
    return {
      items,
      study: {
        enabled: subjects.length > 0,
        todayMs: Math.max(0, Math.round(st.todayMs - live)), // the widget adds the running stretch itself
        goalMs: prefs.studyGoalMin * 60_000,
        studyingSince: running?.runningSince ?? 0,
        subject: subjects.find((x) => x.id === running?.subjectId)?.name ?? "",
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, subjects, studySessions, prefs.studyGoalMin, prefs.weekStartsOn, slot]);

  useEffect(() => {
    const t = setTimeout(() => void import("../lib/native-android.js").then((m) => m.publishWidget(widget)).catch(() => undefined), 2000);
    return () => clearTimeout(t);
  }, [widget]);

  useEffect(() => {
    let off: (() => void) | undefined;
    void import("../lib/native-android.js").then((m) => {
      off = m.onAndroidAction(async (a) => {
        const x = a.notification.extra as { id: string; instanceKey: string; attempt: number; mode: Delivery["mode"]; sourceKind: Delivery["sourceKind"]; sourceId: string; title: string; body: string; at: number } | undefined;
        if (!x) return;
        await store.recordFiring({ id: x.id, instanceKey: x.instanceKey, sourceKind: x.sourceKind, sourceId: x.sourceId, title: x.title, attempt: x.attempt, firedAt: x.at, mode: x.mode, action: null, snoozeUntil: null, text: x.body });
        if (a.actionId === "snooze") {
          await store.answerFiring(x.id, "snooze", Date.now() + 10 * 60_000);
          toast(`Snoozed “${x.title}” for 10 minutes.`);
        } else if (a.actionId === "done") {
          await store.answerFiring(x.id, "complete");
          if (x.sourceKind === "task") await store.complete(x.sourceId).catch(() => undefined);
          toast(`Completed “${x.title}”.`);
        } else {
          await store.answerFiring(x.id, "dismiss");
          go(x.sourceKind === "task" ? "today" : "calendar");
        }
      });
    });
    return () => off?.();
  }, [store]);

  return null;
}
