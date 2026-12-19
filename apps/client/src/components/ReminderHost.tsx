import { useEffect, useRef, useState } from "react";
import { dueFirings, type Delivery, type DueFiring } from "@horizon/core";
import { Countdown, useNow } from "@horizon/ui";
import { chime } from "../lib/chime.js";
import { tz } from "../lib/format.js";
import { speak, startAlarmSound, stopAlarmSound, systemNotify } from "../lib/notify.js";
import { platform, wasScheduledNatively } from "../lib/platform.js";
import { usePrefs } from "../lib/prefs.js";
import { useDeliveries, useReminderInstances } from "../lib/reminders.js";
import { go } from "../lib/router.js";
import { useStore, useTasks } from "../lib/store.js";
import { toast } from "./Toast.js";

interface Ringing {
  delivery: Delivery;
  firing: DueFiring;
}

/**
 * Watches every second for reminders that are due and delivers them while the
 * app is open: in-app toast + system notification, spoken announcement, or a
 * full-screen alarm. Each firing is recorded once (shared across tabs).
 */
export function ReminderHost() {
  const store = useStore();
  const tasks = useTasks();
  const instances = useReminderInstances(tasks);
  const deliveries = useDeliveries();
  const prefs = usePrefs();
  const now = useNow();
  const inFlight = useRef(new Set<string>());
  const [ringing, setRinging] = useState<Ringing[]>([]);

  useEffect(() => {
    const due = dueFirings(instances, deliveries, now, { tz, quiet: prefs.quiet });
    for (const f of due) {
      const id = `${f.instance.key}#${f.attempt}`;
      if (inFlight.current.has(id)) continue;
      inFlight.current.add(id);
      const d: Delivery = {
        id,
        instanceKey: f.instance.key,
        sourceKind: f.instance.source.kind,
        sourceId: f.instance.source.id,
        title: f.instance.source.title,
        attempt: f.attempt,
        firedAt: now,
        mode: f.mode,
        // On Android, a late firing was already shown by the OS while the app was closed.
        action: f.late ? (platform === "android" && wasScheduledNatively(id) ? null : "missed") : null,
        snoozeUntil: null,
        text: f.text,
      };
      void store.recordFiring(d).then((mine) => {
        if (!mine) return; // another tab or device already delivered it
        if (f.late && d.action === null) return; // shown by Android while closed
        if (f.late) {
          toast(`Missed while Horizon was closed: ${f.instance.source.title}.`, { label: "View", run: () => go("notifications") });
          return;
        }
        deliver(d, f);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, instances, deliveries]);

  function deliver(d: Delivery, f: DueFiring) {
    const body = f.text + (f.quiet ? " (quiet hours)" : "");
    systemNotify(f.instance.source.title, body, d.instanceKey, () => openSource(d));
    if (d.mode === "alarm" || d.mode === "voice-alarm") {
      setRinging((r) => [...r, { delivery: d, firing: f }]);
      startAlarmSound();
      if (d.mode === "voice-alarm") speak(f.text);
      return;
    }
    if (d.mode === "voice") speak(f.text);
    else if (!f.quiet) chime();
    toast(body, { label: "Snooze 10 min", run: () => void store.answerFiring(d.id, "snooze", Date.now() + 10 * 60_000) });
  }

  function openSource(d: Delivery) {
    if (d.sourceKind === "task") go("today");
    else go("calendar");
  }

  async function answer(r: Ringing, action: "dismiss" | "snooze" | "complete" | "start", snoozeMin = 0) {
    // Close first so the screen responds instantly; then save.
    setRinging((xs) => {
      const rest = xs.filter((x) => x.delivery.id !== r.delivery.id);
      if (rest.length === 0) stopAlarmSound();
      return rest;
    });
    await store.answerFiring(r.delivery.id, action, action === "snooze" ? Date.now() + snoozeMin * 60_000 : null);
    if (action === "complete" && r.delivery.sourceKind === "task") {
      await store.complete(r.delivery.sourceId).catch(() => undefined);
      toast(`Completed “${r.delivery.title}”.`);
    }
    if (action === "start" && r.delivery.sourceKind === "task") {
      await store.startTimer("stopwatch", { taskId: r.delivery.sourceId });
      go("focus");
    }
    if (action === "snooze") toast(`Snoozed for ${snoozeMin} minutes.`);
  }

  useEffect(() => () => stopAlarmSound(), []);
  // "Test alarm" from the Notifications page.
  useEffect(() => {
    const on = () => {
      const t = Date.now();
      const src = { kind: "task" as const, id: "test", title: "Test alarm", startAt: null, deadlineAt: t + 10 * 60_000, reminders: [], done: false, critical: false };
      const rule = { id: "test", offsetMin: 10, anchor: "deadline" as const, mode: "alarm" as const, repeatEveryMin: 0, repeatCount: 0, escalate: false, message: null };
      const inst = { key: "test", source: src, rule, anchor: "deadline" as const, anchorAt: t + 10 * 60_000, fireAt: t };
      const text = "This is what an alarm looks and sounds like.";
      setRinging((r) => [...r, { delivery: { id: "test#0", instanceKey: "test", sourceKind: "block", sourceId: "test", title: "Test alarm", attempt: 0, firedAt: t, mode: "alarm", action: null, snoozeUntil: null, text }, firing: { instance: inst, attempt: 0, at: t, mode: "alarm", late: false, text, quiet: false } }]);
      startAlarmSound();
    };
    addEventListener("hz-test-alarm", on);
    return () => removeEventListener("hz-test-alarm", on);
  }, []);
  const top = ringing[0];
  if (!top) return null;
  const f = top.firing;
  const isTask = top.delivery.sourceKind === "task";
  return (
    <div className="alarm" role="alertdialog" aria-modal="true" aria-labelledby="alarm-title" aria-describedby="alarm-text">
      <div className="alarm__rings" aria-hidden><span /><span /><span /></div>
      <div className="alarm__box">
        <span className="eyebrow-s">{f.instance.anchor === "deadline" && isTask ? "Deadline" : "Reminder"}{ringing.length > 1 ? ` · ${ringing.length} ringing` : ""}</span>
        <h2 id="alarm-title">{top.delivery.title}</h2>
        <p id="alarm-text">{top.delivery.text}</p>
        <Countdown item={{ kind: f.instance.anchor === "deadline" && isTask ? "deadline" : "event", startAt: f.instance.anchor === "start" ? f.instance.anchorAt : null, endAt: f.instance.anchor === "deadline" ? f.instance.anchorAt : (f.instance.source.deadlineAt ?? null) }} size="large" />
        <div className="alarm__actions">
          <button className="btn btn--primary btn--big" onClick={() => void answer(top, "dismiss")} autoFocus>Dismiss</button>
          {[5, 10, 30].map((m) => <button key={m} className="btn" onClick={() => void answer(top, "snooze", m)}>Snooze {m} min</button>)}
          {isTask && <button className="btn" onClick={() => void answer(top, "start")}>Start now</button>}
          {isTask && <button className="btn" onClick={() => void answer(top, "complete")}>Mark done</button>}
        </div>
      </div>
    </div>
  );
}
