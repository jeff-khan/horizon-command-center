/**
 * Android: reminders are handed to the OS as exact alarms (via Capacitor Local
 * Notifications), so they fire with the app closed, in Doze, and after a reboot.
 * Voice at fire time is only possible while the app is open (see docs).
 */
import { LocalNotifications, type ActionPerformed } from "@capacitor/local-notifications";
import type { PlannedFiring } from "@horizon/core";
import { rememberNative } from "./platform.js";

export const CHANNELS = { notify: "hz-reminders", alarm: "hz-alarms", quiet: "hz-quiet" } as const;

export async function initAndroid(): Promise<void> {
  await LocalNotifications.createChannel({ id: CHANNELS.notify, name: "Reminders", description: "Task and calendar reminders", importance: 4, vibration: true });
  await LocalNotifications.createChannel({ id: CHANNELS.alarm, name: "Alarms", description: "Alarms for deadlines and fixed events", importance: 5, vibration: true, lights: true, lightColor: "#B5432A" });
  await LocalNotifications.createChannel({ id: CHANNELS.quiet, name: "Quiet hours", description: "Silent reminders during quiet hours", importance: 2, vibration: false });
  await LocalNotifications.registerActionTypes({
    types: [{ id: "hz", actions: [{ id: "snooze", title: "Snooze 10 min" }, { id: "done", title: "Done" }] }],
  });
}

export async function androidPermissions(): Promise<{ notifications: string; exact: string }> {
  const n = await LocalNotifications.checkPermissions();
  let exact = "unknown";
  try {
    exact = (await LocalNotifications.checkExactNotificationSetting()).exact_alarm;
  } catch {
    /* older Android: always exact */
    exact = "granted";
  }
  return { notifications: n.display, exact };
}

export async function requestAndroidPermissions(): Promise<void> {
  await LocalNotifications.requestPermissions();
  try {
    const s = await LocalNotifications.checkExactNotificationSetting();
    if (s.exact_alarm !== "granted") await LocalNotifications.changeExactNotificationSetting();
  } catch {
    /* not needed on this Android version */
  }
}

let lastSig = "";
/** Replace the OS schedule with these firings. */
export async function syncAndroid(planned: PlannedFiring[]): Promise<void> {
  const sig = planned.map((p) => `${p.osId}@${p.at}:${p.mode}:${p.body}`).join("|");
  if (sig === lastSig) return;
  lastSig = sig;
  const pending = await LocalNotifications.getPending();
  if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
  if (!planned.length) return;
  await LocalNotifications.schedule({
    notifications: planned.map((p) => ({
      id: p.osId,
      title: p.title,
      body: p.body,
      schedule: { at: new Date(p.at), allowWhileIdle: true },
      channelId: p.quiet ? CHANNELS.quiet : p.mode === "notify" || p.mode === "voice" ? CHANNELS.notify : CHANNELS.alarm,
      actionTypeId: "hz",
      autoCancel: true,
      extra: { id: p.id, instanceKey: p.instanceKey, attempt: p.attempt, mode: p.mode, sourceKind: p.sourceKind, sourceId: p.sourceId, title: p.title, body: p.body, at: p.at },
    })),
  });
  rememberNative(planned.map((p) => ({ id: p.id, at: p.at })));
}

export function onAndroidAction(fn: (a: ActionPerformed) => void): () => void {
  const h = LocalNotifications.addListener("localNotificationActionPerformed", fn);
  return () => void h.then((x) => x.remove());
}
