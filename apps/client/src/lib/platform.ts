/**
 * Where Horizon is running. The same web app runs in a browser, inside the
 * Android app (Capacitor) and inside the Windows app (Tauri).
 */
import { Capacitor } from "@capacitor/core";

export type PlatformKind = "android" | "windows" | "web";

function detect(): PlatformKind {
  try {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") return "android";
  } catch {
    /* not Capacitor */
  }
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) return "windows";
  return "web";
}

export const platform: PlatformKind = detect();

export const PLATFORM_LABEL: Record<PlatformKind, string> = {
  android: "Android app",
  windows: "Windows app",
  web: "Browser",
};

// Firings handed to the OS scheduler, so the app doesn't call them "missed" later.
const KEY = "hz-native-scheduled";
export function rememberNative(ids: { id: string; at: number }[]) {
  try {
    const cur = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, number>;
    const cutoff = Date.now() - 3 * 86400_000;
    for (const [k, v] of Object.entries(cur)) if (v < cutoff) delete cur[k];
    for (const x of ids) cur[x.id] = x.at;
    localStorage.setItem(KEY, JSON.stringify(cur));
  } catch {
    /* ignore */
  }
}
export function wasScheduledNatively(id: string): boolean {
  try {
    return id in (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, number>);
  } catch {
    return false;
  }
}
