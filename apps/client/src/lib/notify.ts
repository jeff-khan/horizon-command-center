/**
 * Browser delivery of reminders. Honest limits: these only work while Horizon
 * is open in a tab (or installed and running). Background alarms when the app
 * is closed need the Android and Windows apps (Phase 7).
 */
import { getPrefs } from "./prefs.js";
import { platform } from "./platform.js";

export type Permission = NotificationPermission | "unsupported";

export function notificationPermission(): Permission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

export async function requestNotificationPermission(): Promise<Permission> {
  if (typeof Notification === "undefined") return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** System notification (shows even when the tab is in the background, while the browser runs). */
export function systemNotify(title: string, body: string, tag: string, onClick?: () => void): boolean {
  if (platform === "windows") {
    void import("./native-windows.js").then((m) => m.windowsNotify(title, body));
    return true;
  }
  if (platform === "android") return true; // the OS already posted it from the native schedule
  if (notificationPermission() !== "granted") return false;
  try {
    const n = new Notification(title, { body, tag, requireInteraction: false });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

export function voices(): SpeechSynthesisVoice[] {
  return speechSupported() ? speechSynthesis.getVoices() : [];
}

/** Speak a sentence with the chosen voice. Returns false if speech isn't available. */
export function speak(text: string): boolean {
  if (!speechSupported()) return false;
  try {
    const u = new SpeechSynthesisUtterance(text);
    const p = getPrefs().voice;
    const v = voices().find((x) => x.voiceURI === p.voiceURI);
    if (v) u.voice = v;
    u.rate = p.rate;
    speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

// ---------- alarm sound (Web Audio, no files) ----------

let ctx: AudioContext | null = null;
let loop: ReturnType<typeof setInterval> | null = null;

function beepPattern() {
  if (!ctx) return;
  const t = ctx.currentTime;
  [0, 0.28, 0.56].forEach((d) => {
    const o = ctx!.createOscillator();
    const g = ctx!.createGain();
    o.type = "triangle";
    o.frequency.value = 880;
    g.gain.setValueAtTime(0, t + d);
    g.gain.linearRampToValueAtTime(0.25, t + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.22);
    o.connect(g).connect(ctx!.destination);
    o.start(t + d);
    o.stop(t + d + 0.25);
  });
}

/** Start a repeating alarm sound until stopAlarmSound(). */
export function startAlarmSound(): void {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    if (loop) return;
    beepPattern();
    loop = setInterval(beepPattern, 1600);
  } catch {
    /* audio unavailable */
  }
}

export function stopAlarmSound(): void {
  if (loop) clearInterval(loop);
  loop = null;
}

export function alarmSounding(): boolean {
  return loop != null;
}
