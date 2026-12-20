# Browser tests

End-to-end checks that drive the real app in Chromium with Playwright, using a
fake clock so countdowns, reminders and timers can be tested in seconds.

```bash
cd apps/client
npx vite build --base ./ --outDir dist && npx vite preview --port 4173 &
npm i -g playwright && npx playwright install chromium   # once
for f in e2e/*.mjs; do node "$f"; done
```

Each script prints `PASS` / `FAIL` lines and exits non-zero on a failure.
`HZ_URL` changes the address, `PLAYWRIGHT` points at another Playwright install,
and screenshots go to `e2e-shots/` (or `HZ_SHOTS`).

| Script | Covers |
|---|---|
| e2e.mjs | Quick add, tasks, editor, home, deadlines, brain dump, settings |
| e2e-focus.mjs | Focus mode, Pomodoro, countdown, stopwatch, reload and sleep |
| e2e-free.mjs | Free time, "what should I do now?" |
| e2e-cal.mjs | Calendar views, drag to create/move/resize, routine, Today, week plan |
| e2e-notif.mjs | Reminders, voice, alarm screen, quiet hours, one delivery across tabs |
| e2e-p9.mjs | Habits, goals, analytics, briefing, CSV export, backup restore |
| e2e-sync.mjs | Devices page: cloud settings checks (secret keys refused) |
| e2e-study.mjs | Study tracker: subjects, breaks, stats, calendar, planner |
