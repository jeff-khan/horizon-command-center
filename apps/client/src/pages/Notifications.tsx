import { useEffect, useMemo, useState } from "react";
import { clockLabel, parseClock } from "@horizon/core";
import { Countdown, useNow } from "@horizon/ui";
import { toast } from "../components/Toast.js";
import { chime, unlockAudio } from "../lib/chime.js";
import { notificationPermission, requestNotificationPermission, speak, speechSupported, systemNotify, voices, type Permission } from "../lib/notify.js";
import { platform, PLATFORM_LABEL } from "../lib/platform.js";
import { setPrefs, usePrefs } from "../lib/prefs.js";
import { useDeliveries, useReminderInstances } from "../lib/reminders.js";
import { useTasks } from "../lib/store.js";

const MODE: Record<string, string> = { notify: "Notification", voice: "Spoken", alarm: "Alarm", "voice-alarm": "Alarm + spoken", none: "Off" };
const ACTION: Record<string, string> = { dismiss: "Dismissed", snooze: "Snoozed", complete: "Marked done", start: "Started", missed: "Missed (app closed)" };
const toTime = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const when = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(ms);

export function NotificationsPage() {
  const tasks = useTasks();
  const instances = useReminderInstances(tasks);
  const history = useDeliveries(24 * 7);
  const prefs = usePrefs();
  const now = useNow();
  const [perm, setPerm] = useState<Permission>(notificationPermission());
  const [voiceList, setVoiceList] = useState(voices());
  const [android, setAndroid] = useState<{ notifications: string; exact: string } | null>(null);
  useEffect(() => {
    if (platform === "android") void import("../lib/native-android.js").then((m) => m.androidPermissions()).then(setAndroid).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!speechSupported()) return;
    const on = () => setVoiceList(voices());
    speechSynthesis.addEventListener("voiceschanged", on);
    return () => speechSynthesis.removeEventListener("voiceschanged", on);
  }, []);

  const upcoming = useMemo(() => instances.filter((i) => i.fireAt > now && i.fireAt < now + 24 * 3600_000).slice(0, 30), [instances, Math.floor(now / 1000)]);
  const past = [...history].sort((a, b) => b.firedAt - a.firedAt).slice(0, 50);

  return (
    <div className="page notif">
      <header className="page-head">
        <h1 className="page-title">Notifications</h1>
        <p className="muted">Reminders, spoken announcements and alarms for tasks, calendar blocks and your routine.</p>
      </header>

      <section className="card notif__status">
        <h2 className="h3">This device · {PLATFORM_LABEL[platform]}</h2>
        <ul className="checks">
          {platform === "android" && android && (
            <>
              <li className={android.notifications === "granted" ? "ok" : "no"}>Notifications: {android.notifications === "granted" ? "allowed" : "not allowed"}</li>
              <li className={android.exact === "granted" ? "ok" : "no"}>
                Exact alarms: {android.exact === "granted" ? "allowed, reminders fire on time with the app closed" : "off, reminders may arrive late"}
              </li>
              {(android.notifications !== "granted" || android.exact !== "granted") && (
                <li><button className="btn btn--ghost" onClick={async () => { const m = await import("../lib/native-android.js"); await m.requestAndroidPermissions(); setAndroid(await m.androidPermissions()); }}>Allow notifications and exact alarms</button></li>
              )}
            </>
          )}
          {platform === "windows" && <li className="ok">Background: Horizon keeps running in the system tray when you close the window, so reminders keep firing</li>}
          {platform === "windows" && <AutostartRow />}
          {platform === "web" && <li className={perm === "granted" ? "ok" : "no"}>
            System notifications: {perm === "granted" ? "allowed" : perm === "denied" ? "blocked in browser settings" : perm === "unsupported" ? "not supported here" : "not allowed yet"}
            {perm === "default" && <button className="btn btn--ghost" onClick={async () => setPerm(await requestNotificationPermission())}>Allow</button>}
          </li>}
          <li className={speechSupported() ? "ok" : "no"}>Spoken reminders: {speechSupported() ? `available (${voiceList.length} voices)` : "not supported in this browser"}</li>
          <li className="ok">Alarm screen and sound: available while Horizon is open</li>
        </ul>
        <div className="row-btns">
          <button className="btn" onClick={() => { unlockAudio(); chime(); if (!systemNotify("Horizon", "Notifications are working.", "test")) toast("System notifications aren't allowed, so reminders show inside Horizon only."); else toast("Sent a test notification."); }}>Test notification</button>
          <button className="btn" disabled={!speechSupported()} onClick={() => { unlockAudio(); speak("This is Horizon. Spoken reminders are working."); }}>Test voice</button>
          <button className="btn" onClick={() => { unlockAudio(); dispatchEvent(new Event("hz-test-alarm")); }}>Test alarm</button>
        </div>
        <p className="hint limits">
          {platform === "android" ? (
            <><strong>On Android:</strong> reminders are scheduled with the system as exact alarms for the next 7 days, so they fire with the app closed, with the screen off and after a restart. When the app is closed they arrive as a notification or alarm-style notification; the spoken announcement and full-screen alarm happen when the app is open. Some phones (Xiaomi, Oppo, Vivo, some Samsung modes) stop background apps; if reminders are late, turn off battery optimisation for Horizon.</>
          ) : platform === "windows" ? (
            <><strong>On Windows:</strong> closing the window keeps Horizon in the system tray, where reminders, voice and alarms keep working. Choosing Quit in the tray menu stops them. Focus Assist (Do Not Disturb) can hide notifications.</>
          ) : (
            <><strong>Limits of the web version:</strong> reminders fire only while Horizon is open in a browser tab (it can be in the background). If the tab or browser is closed, nothing can ring; reminders that were missed are listed below when you come back. Reliable alarms with the app closed need the Android or Windows app. Browsers also block sound until you click somewhere on the page once.</>
          )}
        </p>
      </section>

      <div className="notif__grid">
        <section>
          <h2 className="section">Coming up (24 h)</h2>
          {upcoming.length === 0 ? (
            <div className="empty"><p>No reminders in the next 24 hours.</p></div>
          ) : (
            <ul className="nlist">
              {upcoming.map((i) => (
                <li key={i.key}>
                  <div>
                    <b>{i.source.title}</b>
                    <span className="muted">{when(i.fireAt)} · {MODE[i.rule.mode]}{i.rule.id === "default" ? " · default" : ""}{i.rule.repeatEveryMin ? " · repeats" : ""}</span>
                  </div>
                  <Countdown item={{ kind: "event", startAt: i.fireAt, endAt: null }} size="compact" />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h2 className="section">History (7 days)</h2>
          {past.length === 0 ? (
            <div className="empty"><p>Nothing has fired yet.</p></div>
          ) : (
            <ul className="nlist">
              {past.map((d) => (
                <li key={d.id} className={d.action === "missed" ? "is-missed" : ""}>
                  <div>
                    <b>{d.title}</b>
                    <span className="muted">{when(d.firedAt)} · {MODE[d.mode]}{d.attempt ? ` · repeat ${d.attempt}` : ""}</span>
                    <span className="small">{d.text}</span>
                  </div>
                  <span className="pill">{d.action ? ACTION[d.action] : "Shown"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card settings notif__settings">
        <h2 className="h3">Settings</h2>
        <div className="set-row">
          <span>Default reminder for tasks without their own</span>
          <span className="inline">
            <input type="checkbox" aria-label="Default reminder on" checked={prefs.defaultReminder.enabled} onChange={(e) => setPrefs({ defaultReminder: { ...prefs.defaultReminder, enabled: e.target.checked } })} />
            <input type="number" min={0} max={1440} aria-label="Default reminder minutes" value={prefs.defaultReminder.offsetMin} onChange={(e) => setPrefs({ defaultReminder: { ...prefs.defaultReminder, offsetMin: Math.max(0, Number(e.target.value) || 0) } })} /> min before, as
            <select aria-label="Default reminder type" value={prefs.defaultReminder.mode} onChange={(e) => setPrefs({ defaultReminder: { ...prefs.defaultReminder, mode: e.target.value as "notify" } })}>
              <option value="notify">notification</option><option value="voice">spoken</option><option value="alarm">alarm</option>
            </select>
          </span>
        </div>
        <div className="set-row">
          <span>Announce routine activities</span>
          <span className="inline">
            <input type="checkbox" aria-label="Routine reminders on" checked={prefs.routineReminder.enabled} onChange={(e) => setPrefs({ routineReminder: { ...prefs.routineReminder, enabled: e.target.checked } })} />
            <input type="number" min={0} max={240} aria-label="Routine reminder minutes" value={prefs.routineReminder.offsetMin} onChange={(e) => setPrefs({ routineReminder: { ...prefs.routineReminder, offsetMin: Math.max(0, Number(e.target.value) || 0) } })} /> min before, as
            <select aria-label="Routine reminder type" value={prefs.routineReminder.mode} onChange={(e) => setPrefs({ routineReminder: { ...prefs.routineReminder, mode: e.target.value as "notify" } })}>
              <option value="notify">notification</option><option value="voice">spoken</option><option value="alarm">alarm</option>
            </select>
            <label className="inline"><input type="checkbox" checked={prefs.routineReminder.fixedOnly} onChange={(e) => setPrefs({ routineReminder: { ...prefs.routineReminder, fixedOnly: e.target.checked } })} /> fixed only</label>
          </span>
        </div>
        <div className="set-row">
          <span>Quiet hours</span>
          <span className="inline">
            <input type="checkbox" aria-label="Quiet hours on" checked={prefs.quiet.enabled} onChange={(e) => setPrefs({ quiet: { ...prefs.quiet, enabled: e.target.checked } })} />
            <input type="time" aria-label="Quiet from" value={toTime(prefs.quiet.startMin)} onChange={(e) => e.target.value && setPrefs({ quiet: { ...prefs.quiet, startMin: parseClock(e.target.value) } })} /> to
            <input type="time" aria-label="Quiet until" value={toTime(prefs.quiet.endMin)} onChange={(e) => e.target.value && setPrefs({ quiet: { ...prefs.quiet, endMin: parseClock(e.target.value) } })} />
          </span>
        </div>
        <p className="hint">From {clockLabel(prefs.quiet.startMin)} to {clockLabel(prefs.quiet.endMin)}, spoken reminders and alarms become silent notifications. Critical tasks and fixed calendar blocks still ring.</p>
        <div className="set-row">
          <span>Voice</span>
          <span className="inline">
            <select aria-label="Voice" value={prefs.voice.voiceURI ?? ""} onChange={(e) => setPrefs({ voice: { ...prefs.voice, voiceURI: e.target.value || null } })} disabled={!speechSupported()}>
              <option value="">System default</option>
              {voiceList.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
            </select>
            <label className="inline">Speed <input type="range" min={0.6} max={1.6} step={0.1} value={prefs.voice.rate} onChange={(e) => setPrefs({ voice: { ...prefs.voice, rate: Number(e.target.value) } })} aria-label="Speech speed" /></label>
          </span>
        </div>
      </section>
    </div>
  );
}

function AutostartRow() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    void import("@tauri-apps/plugin-autostart").then((m) => m.isEnabled()).then(setOn).catch(() => setOn(null));
  }, []);
  if (on == null) return null;
  return (
    <li className={on ? "ok" : "no"}>
      <label className="inline">
        <input type="checkbox" checked={on} onChange={async (e) => { const m = await import("@tauri-apps/plugin-autostart"); if (e.target.checked) await m.enable(); else await m.disable(); setOn(await m.isEnabled()); }} />
        Start Horizon with Windows (in the tray), so reminders work after a restart
      </label>
    </li>
  );
}
