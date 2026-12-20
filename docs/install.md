# Installing the Android and Windows apps

Both apps are built automatically by GitHub Actions on every push to `main`. They are test builds: the Android app is signed with a debug key, and the Windows installer is not code-signed yet, so Windows SmartScreen will warn you.

## Download a build

1. Open the repository on GitHub and go to **Actions**.
2. Choose **Android app** or **Windows app**, then the newest run with a green tick.
3. Under **Artifacts**, download `horizon-android-debug` (contains `app-debug.apk`) or `horizon-windows-installer` (contains an `.exe` and an `.msi`). Artifacts are kept for 30 days.

## Android signing key (once)

Android only installs an update over an app signed with the same key. The build
uses a key kept as the repository secret `ANDROID_DEBUG_KEYSTORE_B64` (never in
the code). To create it on your PC (needs Java's `keytool`):

```bash
keytool -genkeypair -v -keystore horizon-debug.keystore -alias androiddebugkey -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
base64 -w0 horizon-debug.keystore | gh secret set ANDROID_DEBUG_KEYSTORE_B64 -R jeff-khan/horizon-command-center
```

Keep `horizon-debug.keystore` somewhere safe outside the repository. Builds made
before the secret existed were each signed with a different key, so the first
update after this needs one uninstall (back up the app's data first).

## Android (8.0 or newer)

1. Copy `app-debug.apk` to the phone and open it. Allow "install unknown apps" for your file manager or browser when asked.
2. Open Horizon → **Notifications** → **Allow notifications and exact alarms**.
3. If your phone is Xiaomi, Oppo, Vivo or Samsung with battery saving: Settings → Apps → Horizon → Battery → *Unrestricted*. Otherwise the system may delay reminders.

How reminders work on Android: the app hands the next 7 days of reminders (up to 60) to the system as exact alarms. They fire with the app closed, with the screen off and after a restart. With the app closed you get a notification (with **Snooze 10 min** and **Done** buttons), using the *Alarms* channel for alarm reminders. The spoken announcement and the full-screen alarm happen when the app is open. Android limits Doze-mode alarms to about one every 9 minutes per app.

## Windows 10 / 11

1. Run the `.exe` installer (installs for your user, no admin needed). If SmartScreen warns, choose **More info → Run anyway**.
2. Closing the window keeps Horizon in the **system tray** (near the clock), where reminders, voice and alarms keep working. Use the tray menu's **Quit** to stop it completely.
3. In **Notifications**, tick **Start Horizon with Windows** so reminders survive a restart.
4. **Ctrl+Alt+K** opens Quick add from any app. The tray menu also shows or hides a small always-on-top **mini countdown**.

## What to test (and tell me)

- Create a task due in 20 minutes with an *Alarm* reminder 15 minutes before. Close the app (Android: swipe it away; Windows: close the window). Does the reminder arrive on time?
- Android: restart the phone with a reminder pending. Does it still fire?
- Snooze and Done from the Android notification buttons.
- Windows: does the spoken reminder play with the window closed?

Phone and PC sync through your own free Supabase project; see [sync-setup.md](sync-setup.md).

## Home-screen widget (Android)

Long-press the home screen, choose **Widgets**, and drag **Horizon** out (4×2). It shows your
next deadline with a live countdown (seconds tick when it's under a day away), the next two
after it, and today's study time (counting up live while a study timer runs). Tap it to open
Horizon. The app refreshes the widget whenever your tasks or study change; the countdown itself
runs on the phone's clock, so it keeps going with the app closed. MIUI may ask you to allow
"Display pop-up windows while running in the background" / autostart for widgets to update.

## Builds with sync already filled in

If the repository has the Actions variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
(Settings → Secrets and variables → Actions → Variables), the Android and Windows builds come
with that Supabase project filled in, so you only sign in on the Devices page. Both values are
public by design (Row Level Security protects the data). Never put the secret/service_role key there.

## Rufus (Horizon Link) access

In the Windows app (and a browser on the same PC), Horizon checks Horizon Link at
`http://127.0.0.1:47800/rufus/horizon/next` every 2 seconds for commands from Rufus and posts
results to `/rufus/horizon/result`. Rufus can read and change tasks, categories, brain dump,
timers, calendar blocks, routines, habits, goals and study subjects. It can never export or
restore backups. Task fields are checked first (bad values are refused), and every change Rufus
makes shows a note in Horizon, including a separate note whenever it moves a deadline.
Code: `apps/client/src/lib/rufus-bridge.ts`.
