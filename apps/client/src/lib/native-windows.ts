/**
 * Windows (Tauri): the app keeps running in the system tray when its window is
 * closed, with background throttling off, so the in-app reminder engine keeps
 * firing. Notifications go through the native toast plugin.
 */
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";

export async function windowsNotify(title: string, body: string): Promise<boolean> {
  try {
    let ok = await isPermissionGranted();
    if (!ok) ok = (await requestPermission()) === "granted";
    if (ok) sendNotification({ title, body });
    return ok;
  } catch {
    return false;
  }
}
