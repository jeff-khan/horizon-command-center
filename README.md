# Horizon — Personal Productivity Command Center

Horizon is a personal operating system for time: tasks, deadlines, live countdowns, reminders, alarms and voice announcements, free-time planning and automatic re-planning, kept in sync between an **Android phone** and a **Windows PC**.

It is built to answer, at any moment:

1. What should I be doing right now?
2. What is still pending?
3. How much time remains for each task?
4. Which deadlines are approaching?
5. How much free time do I have, and what fits in it?
6. What should I do next?

> **Status: all 10 phases built and tested in the browser and against a local database. The Android/Windows apps and phone↔PC sync still need testing on real devices.** The sections below mark what is implemented and tested versus planned. Nothing is marked done until its underlying behaviour is tested — and device features (alarms, voice, phone↔PC sync) only after testing on real hardware.

## Screenshots

| Command center | Focus | Deadline radar | Mobile |
| --- | --- | --- | --- |
| ![Home command center](docs/screenshots/home.png) | ![Focus mode](docs/screenshots/focus.png) | ![Deadline radar](docs/screenshots/deadlines.png) | ![Home on mobile](docs/screenshots/home-mobile.png) |

| Alarm | Today | Calendar (week) | Weekly routine |
| --- | --- | --- | --- |
| ![Alarm screen](docs/screenshots/alarm.png) | ![Today's schedule](docs/screenshots/today.png) | ![Calendar week view](docs/screenshots/calendar-week.png) | ![Weekly routine](docs/screenshots/weekly-routine.png) |

| What should I do now? | Free time |
| --- | --- |
| ![What should I do now](docs/screenshots/what-now.png) | ![Free time](docs/screenshots/free-time.png) |

| Study | Study stats | Habits & goals | Study on mobile |
| --- | --- | --- | --- |
| ![Study tracker](docs/screenshots/study.png) | ![Study stats and calendar](docs/screenshots/study-stats.png) | ![Habits and goals](docs/screenshots/habits.png) | ![Study on mobile](docs/screenshots/study-mobile.png) |

| Design system, light | Design system, dark |
| --- | --- |
| ![Design system, light](docs/screenshots/design-system-light.png) | ![Design system, dark](docs/screenshots/design-system-dark.png) |

## Features

| Area | Status |
| --- | --- |
| Live countdown engine (Upcoming / Starting now / In progress / Overdue / Completed), `DD Days : HH Hours : MM Minutes : SS Seconds`, one shared timer | ✅ Implemented + tested |
| Priority engine: importance, slack-based urgency, explanations, manual override | ✅ Implemented + tested |
| Tasks: create, edit, complete (with undo), archive, soft delete, subtasks, dependencies (with loop detection), tags, categories, reminders config | ✅ Implemented + tested |
| Recurring tasks: daily / weekly (chosen days) / monthly / yearly, every N, kept at the same local time across DST | ✅ Implemented + tested |
| Quick add + Ctrl+K command palette: plain-language parsing of dates, times, importance, category, estimate, repeats; asks before saving an ambiguous time | ✅ Implemented + tested |
| Home command center, All tasks (search, filters, sort), Deadline radar, Completed, Brain dump, Settings (theme, categories, JSON export) | ✅ Implemented + browser-tested |
| Local-first storage in IndexedDB with an outbox ready for sync | ✅ Implemented + tested |
| Supabase schema: 16 tables, Row Level Security on every table, server-side versioning | ✅ Implemented + tested on PostgreSQL 16 |
| Focus Mode: Pomodoro (custom intervals), countdown, stopwatch, pause/resume, +5 min, distraction-free, session history; focused minutes added to the task; running timer shown on every page | ✅ Implemented + tested (incl. simulated sleep and reload) |
| Free time: busy/free slots from scheduled tasks inside your day hours, gaps you can use right now, deadline safety buffer and risk warnings, overload check | ✅ Implemented + tested |
| "What should I do now?": ranked suggestions that only include tasks that fit the gap (or a clearly marked partial session), with Start now, Schedule for later (next free gap), Save for later, Snooze and Not today | ✅ Implemented + browser-tested |
| Calendar: day, week, month, year and agenda views; drag on empty space to add a block, drag to move, drag the edge to resize; repeating blocks with "this one / all" edits and skips; clash detection (both fixed vs. one can move); live countdowns on items | ✅ Implemented + browser-tested |
| Weekly routine: templates (University day, Work day, Weekend, Exam preparation, Light day, or your own), activities with fixed/flexible, overnight activities, weekday assignment, one-day changes; routine time counts as busy everywhere | ✅ Implemented + tested |
| Today's schedule: Now and Next with large live countdowns, full timeline with a countdown on every row, deadlines due today | ✅ Implemented + browser-tested |
| Re-planning with approval: Plan my day, carry forward missed tasks, emergency reset for overloaded days, postponement advice. Only planned start times change; deadlines never do, and every change can be undone | ✅ Implemented + tested |
| Week plan (next 7 days: free, busy, work due, overload warnings) and weekly review (on time vs late, focus time, estimate accuracy) | ✅ Implemented + browser-tested |
| Reminders in the app: system notifications, spoken announcements, full-screen alarm with snooze / start / done, repeat-until-answered with escalation, quiet hours, default reminders, routine announcements, missed-while-closed log, one delivery across tabs | ✅ Implemented + browser-tested (fires only while the app is open in a browser) |
| Android app (Capacitor): reminders scheduled as exact alarms that fire with the app closed and after reboot, Snooze/Done buttons on notifications | 🧪 Built by CI, needs testing on a real phone ([install guide](docs/install.md)) |
| Windows app (Tauri): keeps running in the tray so reminders, voice and alarms work with the window closed; Ctrl+Alt+K quick add from anywhere; mini always-on-top countdown; start with Windows | 🧪 Built by CI, needs testing on a real PC ([install guide](docs/install.md)) |
| Android home-screen widget | 🔜 Later phase |
| Sync between phone and PC through your own free Supabase project: offline queue, field-by-field merge, deadline clashes shown to you, Realtime updates, device list ([setup](docs/sync-setup.md)) | ✅ Implemented + tested against a simulated server and real PostgREST/PostgreSQL; 🧪 needs testing between your real phone and PC |
| Habits (every day, certain days, or N times a week) with streaks, best streak and 30-day rate; back-fill missed days; no guilt messages | ✅ Implemented + browser-tested |
| Goals with milestones, target date and progress; a milestone linked to a task ticks itself when the task is done | ✅ Implemented + browser-tested |
| Analytics (7/14/30 days): tasks done, on-time rate, focus time, active days, completions and focus per day (chart or table), time by category, planned vs actual, often-postponed tasks | ✅ Implemented + browser-tested |
| "Your day" briefing on Home, with Read it to me | ✅ Implemented + browser-tested |
| Export tasks as CSV, full JSON backup, restore with preview (adds and updates, never deletes) | ✅ Implemented + tested |
| Study tracker: subjects with a one-tap stopwatch (keeps counting with the app closed), breaks, daily goal ring, today's sessions, add forgotten time; stats for today / week / month, daily average, goal streak, best day, per-day chart, time per subject, monthly study calendar; day planner with planned vs studied time | ✅ Implemented + browser-tested |
| Study groups: create or join with an 8-letter code, rankings for today and this week, who's studying right now. Mates see only your name and totals | ✅ Implemented + tested against PostgreSQL/PostgREST (privacy rules included); 🧪 needs your Supabase project |
| Remote desktop and live screen view from the phone | 🔗 Built in Horizon Link; Horizon's Devices page has an "Open remote desktop" button |
| Optional AI assistant | ⏸️ Not built here; the voice assistant lives in the separate Horizon Link project |

Pages marked 🔜 show an honest placeholder in the app until their phase lands.

### Quick add syntax

Press **Ctrl+K** (or the + button on mobile) and type a task in plain words:

| You type | Horizon understands |
| --- | --- |
| `EEE report tomorrow 5pm !high #university ~45m` | Deadline tomorrow 17:00, high importance, University category, 45-minute estimate |
| `Call bank at 3:30pm` | Starts today at 15:30 (`at` means start time) |
| `Essay due fri` | Deadline Friday 23:59 |
| `Gym every mon wed fri at 7am ~1h #health` | Repeats weekly on those days |
| `Meet Rafi at 5` | Asks whether you mean 5am or 5pm before saving |

## Technology stack

- **UI:** React 19, TypeScript, Vite
- **Core logic:** pure TypeScript package (`packages/core`) — no UI, no network, fully unit-tested with Vitest
- **Android:** Capacitor + a small custom Kotlin plugin for exact alarms, text-to-speech at fire time, boot re-scheduling and home-screen widgets
- **Windows:** Tauri 2 (Rust) — tray process with a background reminder scheduler, Windows toasts and speech, global shortcuts, mini-widget window
- **Backend:** Supabase — PostgreSQL with Row Level Security, Auth, Realtime, Edge Functions
- **Local-first storage:** IndexedDB (Dexie) with an outbox for offline edits
- **Push (cross-device wake):** Firebase Cloud Messaging, sent from a Supabase Edge Function

## Architecture overview

```
horizon/
├─ apps/
│  ├─ client/        React UI shared by every platform (runs in a browser for development)
│  ├─ client/android/ Capacitor Android project (exact-alarm reminders)
│  └─ desktop/       Tauri shell: tray, notifications, Ctrl+Alt+K, mini countdown
├─ packages/
│  ├─ core/          Time, countdown, priority, scheduling, free-time engines
│  ├─ ui/            Design tokens, shared clock hook, components
│  └─ data/          Local IndexedDB store, outbox and sync engine
├─ supabase/         SQL migrations, RLS policies and tests (Edge Functions: Phase 6+)
└─ docs/             Architecture notes, platform limitations, screenshots
```

Key principles:

- **One source of logic.** Priority, scheduling, free-time and countdown rules live once in `packages/core` and are reused by every screen and platform.
- **Timestamps, not counters.** Every countdown is recomputed as `target − now` from stored UTC timestamps, so device sleep, backgrounding, restarts and clock changes cannot cause drift. One shared timer drives every countdown on screen.
- **Alarms are owned by the OS.** Reminders are scheduled with Android `AlarmManager` and Windows toasts ahead of time; a browser timer is never relied on to fire an alarm while the app is closed. See [docs/architecture.md](docs/architecture.md) for platform limitations.
- **User data vs. calculated values vs. AI suggestions** are kept separate in the data model, and nothing important (deadlines, fixed commitments) is changed without approval.

## Installation

Test builds of the Android APK and the Windows installer are produced by GitHub Actions on every push; see [docs/install.md](docs/install.md).

## Development setup

Requirements: Node.js 24+, pnpm 10+. Rust (stable) for the Windows app; JDK 21 and the Android SDK for the Android app.

```bash
git clone https://github.com/jeff-khan/horizon-command-center.git
cd horizon-command-center
pnpm install
pnpm dev          # starts the web client at http://localhost:5173
pnpm test         # runs all unit tests
pnpm typecheck    # strict TypeScript across all packages
```

Database tests (needs a local PostgreSQL 16 you can connect to):

```bash
PGURL=postgres://postgres@localhost/postgres bash supabase/tests/run.sh
```

## Build instructions

```bash
pnpm build                          # type-checks and builds the web client into apps/client/dist
```

Native builds (normally done by CI):

```bash
pnpm --filter @horizon/client build
# Android (needs JDK 21 + Android SDK)
cd apps/client && npx cap sync android && cd android && ./gradlew assembleDebug
# Windows (on Windows, needs Rust)
pnpm --filter @horizon/desktop exec tauri build
```

## Environment variable configuration

Copy `.env.example` to `.env.local` and fill in your own values. **Never commit real keys.**

| Variable | Where it is used | Secret? |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Client | No (public, protected by RLS) |
| `VITE_SUPABASE_ANON_KEY` | Client | No (public, protected by RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | Edge Functions / CI only | **Yes** |
| `FCM_SERVICE_ACCOUNT_JSON` | Push Edge Function only | **Yes** |
| `AI_PROVIDER`, `AI_API_KEY` | Optional AI Edge Function only | **Yes** |

## Roadmap

1. ✅ Foundation and design system
2. ✅ Task management and database
3. ✅ Countdown and time management (timers, Pomodoro, Focus Mode)
4. ✅ Priority, free-time manager and recommendations
5. ✅ Calendar, weekly routine, scheduling and re-planning
6. ✅ Notifications, alarms and voice (in-app; background delivery in Phase 7)
7. ✅ Android and Windows applications (built by CI; device testing pending)
8. ✅ Cross-device synchronization (needs your free Supabase project: [setup](docs/sync-setup.md))
9. ✅ Analytics, briefings, habits, goals, export and restore
10. ✅ Testing and polish: automated accessibility check of every page (light and dark), browser test suite in `apps/client/e2e`

## License

[MIT](LICENSE)
