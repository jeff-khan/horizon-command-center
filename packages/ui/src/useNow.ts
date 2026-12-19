import { useEffect, useSyncExternalStore } from "react";
import { SharedClock } from "@horizon/core";

/** The single app-wide clock. */
export const appClock = new SharedClock();

let installed = false;
/** Re-sync on wake, focus, visibility and network return. Call once at app start. */
export function installClockResync(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const resync = () => appClock.resync();
  document.addEventListener("visibilitychange", resync);
  window.addEventListener("focus", resync);
  window.addEventListener("pageshow", resync);
  window.addEventListener("online", resync);
}

let latest = appClock.now();
const subscribe = (cb: () => void) =>
  appClock.subscribe((t) => {
    latest = t;
    cb();
  });
const getSnapshot = () => latest;

/** Current corrected time, re-rendering once per second via the shared clock. */
export function useNow(): number {
  useEffect(() => {
    latest = appClock.now();
  }, []);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
