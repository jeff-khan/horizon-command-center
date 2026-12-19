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

### Web (browser tab)
- Reminders fire only while Horizon is open in a tab (it may be in the background). When the tab or browser is closed nothing can ring. On return, firings older than 10 minutes are logged as *missed* and shown, not rung.
- System notifications need the user's permission. Speech uses the Web Speech API (voices depend on the OS). Browsers block sound until the user has clicked on the page once.
- The browser build is not something to rely on for alarms; the Android and Windows apps are.

## Data model notes

- Subtasks, reminders, recurrence and dependencies are stored inline on the task row (`jsonb` / `uuid[]`) rather than in separate tables. They are always edited together with their task, so a task syncs and resolves conflicts as one row. Calendar time blocks, routines, timers and history are separate tables.
- Every table has `version`, `device_id`, `updated_at` (set by the server) and `deleted_at` (soft delete), which the Phase 8 sync engine uses for incremental pulls and conflict handling.
- Row Level Security is enabled and forced on every table; tests in `supabase/tests` prove one user cannot read, change, delete or forge another user's rows, and that anonymous clients can read nothing.

## Live list updates

Countdowns re-render every second from the shared clock. Lists (overdue, active, upcoming) are re-sorted only when a minute passes or when any task's start or deadline is crossed, so a task moves to Overdue the second its deadline passes without re-sorting hundreds of tasks every second.

## Timers (Focus, stopwatch, countdown, Pomodoro)

- A timer is a record of `runningSince`, `accumulatedMs`, `plannedMs` and Pomodoro settings. Its display is computed as `accumulatedMs + (now − runningSince)`; nothing counts in memory. Any device that has the record shows the same time.
- Pomodoro phases are derived from total active time, so the current phase and round are always reproducible.
- Start, pause and resume are aligned to whole seconds so displayed seconds change exactly on the shared clock's tick.
- Only one timer runs at a time. Stopping credits focused minutes (work phases only, for Pomodoro) to the linked task's actual time.
- In this phase, chimes play only while the app is open. Alerts while the app is closed come from native notifications in Phase 6.

## Free time and recommendations

- `packages/core/src/schedule.ts` turns tasks that have a start time into busy intervals, merges them, and cuts free slots out of the day window (Settings → day hours, default 7:00 AM–11:00 PM). The first slot starts at the current second.
- Deadline safety: each task has a buffer (its own, or the Settings default). `deadlineRisk` compares the work still left with the free time before `deadline − buffer` and reports `safe`, `tight`, `at-risk` or `impossible`. Badges and the editor show this; nothing changes a deadline on its own.
- `workloadCheck` flags days where the planned work is more than the free time.
- `packages/core/src/recommend.ts` ranks open tasks for a gap. A task is only suggested if its remaining estimate fits (with a short margin). Otherwise it can appear as a clearly marked *partial* session. Tasks that are blocked, already active, or scheduled for later are skipped. Each suggestion carries a plain-English reason.
- "Schedule for later" places the task at the start of the next free gap that fits it, never at the current time. "Not today", "Snooze" and "Save for later" are stored per day in local storage, so they reset tomorrow.
- Routine blocks and calendar events join the busy time in Phase 5.

## Calendar, weekly routine and re-planning (Phase 5)

- **One list of calendar items.** `packages/core/src/calendar.ts` merges scheduled tasks, task deadlines (as markers), time blocks and routine activities into `CalendarItem`s. Every view (day, week, month, year, agenda, Today) and the free-time engine read from that same list, so a class in the routine is busy time everywhere.
- **Time blocks** (`TimeBlock`, table `time_blocks`) can repeat using the same rule format as tasks. Changing one occurrence creates an exception row (`seriesId` + `overridesOccurrenceAt`); skipping one adds it to the rule's `exdates`. "Save all" shifts the whole series by the change made to the opened occurrence.
- **Weekly routine** (`routine.ts`): templates hold activities stored as wall-clock minutes (`startMin`/`endMin`). If the end is not after the start, the activity ends the next day (sleep). Each weekday points to a template; a one-day change (`onDate`) wins over the weekday rule, and a change with no template means "no routine that day". Expansion happens in the device's time zone, so a 9:00 class stays at 9:00 across DST.
- **Clashes** (`findConflicts`): overlapping items, ignoring breaks and deadline markers. "Hard" when both are fixed, otherwise "soft" (one of them could move).
- **Dragging** in the day/week grid snaps to 15 minutes. Moving a task changes only its planned start; resizing changes its estimate. Fixed tasks whose end is their deadline cannot be dragged, because that would change the deadline. Dragging an occurrence of a repeating block changes only that occurrence. Every drag shows an Undo.
- **Re-planning** (`replan.ts`) only returns proposals: `planTasks` (highest priority first, into the first free gap that fits before deadline − safety buffer), carry-forward of missed tasks, `emergencyReset` (keep fixed/critical/due-soon work today, move the rest to later days), `postponementInsights`, `weekPlan` and `weekReview`. The user reviews the list, can untick items, and applies them in one transaction (`Store.applyMoves`), which returns the previous starts for Undo. Deadlines are never part of a proposal.
- Settings → *Week starts on* (Saturday, Sunday or Monday) controls the week and month grids.

## Reminders, voice and alarms (Phase 6)

- `packages/core/src/reminders.ts` is the single source of reminder logic, used by the web app now and by the native schedulers in Phase 7. Sources are open tasks (with an optional default reminder), calendar blocks (each occurrence) and routine activities (optional announcement).
- A reminder rule fires `offsetMin` before its anchor (start or deadline). Unanswered reminders can repeat every N minutes up to M times; with escalation each repeat steps up notification → spoken → alarm. Snooze fires again at the snooze time.
- Quiet hours turn spoken reminders and alarms into silent notifications, except for critical tasks and fixed calendar blocks.
- Every firing is stored as a `Delivery` (`reminder_deliveries` table) with a deterministic id (`instance#attempt`). Inserting it is the lock: if another tab, or later another device, already recorded that firing, this one stays silent. Answers (dismiss, snooze, start, done, missed) are stored on the same row and sync later.
- Spoken text is generated from the item, e.g. "EEE report is due in 30 minutes."; a custom message overrides it.

## Habits, goals, analytics and backups (Phase 9)

- `packages/core/src/habits.ts`: habit schedules (every day, certain weekdays, N times a week), `habitStats` (current and best streak, last 7 days, 30-day rate counted from the first check-in, encouraging message), and `goalProgress` (milestones, linked tasks, days left). Today never breaks a streak: it only counts once it's done.
- `packages/core/src/analytics.ts`: per-day completions and focus minutes, time by category, estimate accuracy (needs 3 finished tasks with an estimate and tracked time per category), period summary, and `dailyBriefing` (screen lines plus one paragraph to read aloud).
- Storage (Dexie v5): `habits`, `habitLogs` (one row per habit per day, one per day; two devices ticking the same day offline are merged by sync), `goals` (milestones inline). All go through the same outbox as everything else, so Phase 8 sync covers them.
- Backups: `exportJson` (format `horizon-export`, version 3, all synced tables), `exportTasksCsv` (formula-like cells are prefixed with `'` so spreadsheets don't run them), `previewRestore` and `restore`. Restore is a merge: it adds missing rows and replaces a row only when the backup copy has a newer `updatedAt`. It never deletes, and restored rows are queued for sync.
- Charts are plain HTML/CSS (no chart library): one series per chart, one hue, values on the highest and latest bars, a tooltip on hover or keyboard focus, and a table view.

## Sync (Phase 8)

- `packages/data/src/sync/mapping.ts`: one generic mapping between local rows (camelCase, ms) and cloud rows (snake_case, timestamptz). `client_updated_at` carries the device's edit time; the server's `updated_at` and `version` are set by the database trigger.
- `packages/data/src/sync/engine.ts`: `SyncEngine.sync()` = pull then push.
  - Pull pages each table by `(updated_at, id)` from a per-table cursor (re-reading the last 60 s, since a slow transaction can commit late). A row this device has already seen at that version is skipped.
  - Push sends the outbox, parents first. An update is conditional on the server version this device last saw (`... where id = ? and version = ?`). On a mismatch the row is fetched and merged with `merge3` (base = the last server copy kept in `syncState`), then pushed again.
  - Rows made on two devices while offline that mean the same thing (a habit ticked on the same day, a routine weekday, a category with the same name) are folded into one; references follow.
  - Errors: offline or server trouble keeps the queue (retry with backoff 15 s → 5 min); a change the server refuses is set aside in `sync.failures` so the rest can sync.
- `apps/client/src/lib/sync.ts`: the Supabase transport, sign-in, Realtime "something changed" pokes, and the loop (on start, two seconds after edits, every minute, on focus, on reconnect). The project URL and public key are entered on the Devices page (stored in localStorage) or set at build time; secret / service_role keys are refused.
- Tests: `packages/data/test/sync.test.ts` (two devices and a fake server with the database's rules), `packages/data/test/schema-fixture.test.ts` + `supabase/tests/sync_schema_test.sql` (every row the app sends is accepted by the real schema), `apps/client/test/sync.integration.test.ts` (real Supabase client → PostgREST → PostgreSQL with RLS).

## Study tracker

- `packages/core/src/study.ts`: subjects and plans, `studySegments` (study sessions split at local midnight; time is shared across days in proportion to clock time, since pauses aren't timestamped), `studyByDay`, `studyStats` (today / week / month, 7-day average, goal and study streaks, best day), `heatLevel`, and `ranking` (live time added for members studying right now; ties share a rank).
- A study session is a normal timer with a `subjectId`, so it keeps counting with the app closed, shows in the timer pill, and syncs.
- Groups (`supabase/migrations/20261219030000_study_tracker.sql`): `study_groups`, `study_group_members`, `study_status`. Joining only works through `hz_join_group(code)`; members can read each other's `study_status` (totals and "studying since") and nothing else. `supabase/tests/groups_test.sql` checks outsiders, members, leaving and tampering.
- Not possible here: blocking other apps on the phone while studying (a web/Capacitor app can't lock the phone). Horizon's Focus mode and the alarm screen are the substitute.
