# Architecture and platform notes

## Countdown and time engine

- All times are stored as UTC instants plus the user's IANA time zone.
- `packages/core/src/time.ts` computes countdown state purely from `(item, now)`. Remaining time is rounded **up** to the second (reaches 00 exactly at the target); elapsed time is rounded **down**.
- `packages/core/src/clock.ts` provides a single shared timer for the whole app. It fires just after each wall-clock second, only while something subscribes, and every tick re-reads the real time. `resync()` is called on `visibilitychange`, `focus`, `pageshow` and `online`, so values are correct immediately after sleep or backgrounding.
- A server clock offset (`estimateOffset`) is applied so all devices display the same second.

## Background notifications — platform limitations

These are design decisions; each is verified on real devices in Phase 7 before being marked complete.

### Android
- Reminders are exact alarms (`setExactAndAllowWhileIdle` / `setAlarmClock`) registered with the OS, so they fire with the app closed and in Doze.
- Android 14+ denies `SCHEDULE_EXACT_ALARM` by default; the app detects this and guides the user to enable it. Without it, alarms may be delayed by several minutes.
- Voice announcements at fire time run natively (TextToSpeech in a short foreground service), because the JavaScript layer is not running.
- Alarms are cleared on reboot and re-registered by a `BOOT_COMPLETED` receiver.
- Some manufacturers (Xiaomi, Oppo, Vivo, some Samsung modes) kill background apps aggressively; users may need to exempt the app from battery optimisation.

### Windows
- The app keeps running in the system tray when its window is closed; its Rust scheduler fires toasts and speech.
- If the process is fully exited, only reminders pre-registered as Windows scheduled toasts will appear (no voice).
- Focus Assist / Do Not Disturb can suppress toasts.

### Web (development only)
- In a plain browser, reminders only fire while the tab is open. The browser build is for development, not for relying on alarms.
