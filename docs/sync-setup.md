# Setting up sync between your phone and PC

Horizon keeps everything on each device first and works fully offline. Sync
copies your data between devices through **your own Supabase project**, on
Supabase's free plan. No card is needed and nothing here costs money.

## 1. Create the project (once)

1. Sign up at [supabase.com](https://supabase.com) and create a new project on the **Free** plan. Pick the region closest to you.
2. Open **SQL Editor** → **New query**. Paste the whole of
   `supabase/migrations/20261219000000_initial_schema.sql` from this repository and press **Run**.
3. Do the same with `supabase/migrations/20261219020000_sync_alignment.sql`, and then
   `supabase/migrations/20261219030000_study_tracker.sql` (study subjects, planner and study groups).
4. Open **Project Settings → API Keys** (or **API**). Copy:
   - the **Project URL** (looks like `https://abcdefgh.supabase.co`), and
   - the **anon public** key, or the **publishable** key (`sb_publishable_…`).

   **Never** copy the `service_role` or **secret** key into the app. Horizon refuses them.

The anon / publishable key is designed to be public. Row Level Security on every
table means a signed-in person can only ever read or change their own rows; the
test suite checks this on every push.

## 2. Connect each device

On the phone and on the PC:

1. Open Horizon → **Devices**.
2. Paste the Project URL and the key, then **Save**.
3. On the first device choose **Create account** (email and password). Supabase
   sends a confirmation email; open the link, then come back and **Sign in**.
   On the other device just **Sign in** with the same email and password.

The first sync merges what's already on each device. Default categories that
both devices created are combined into one set, and tasks move with them.

## How sync behaves

- Changes upload about two seconds after you stop editing, and other devices
  get them within a few seconds (Realtime). Without Realtime it still syncs
  every minute, when the app comes to the front, and when you go back online.
- **Offline:** everything keeps working. Changes wait in a queue and upload later.
- **Both devices changed the same item:** each field is merged. If only one device
  changed a field, that change is used. If both changed the same field, the newer
  edit wins. For a deadline, start time, status or title, the Devices page shows
  what happened and lets you switch to the other value with one tap. A deadline
  is never changed without you seeing it.
- **A change the server refuses** (for example, it breaks a rule) is set aside and
  listed on the Devices page; everything else keeps syncing.
- **What syncs:** tasks, categories, brain dump, calendar blocks, weekly routine,
  focus sessions, habits, goals, study subjects and study plans. Settings (theme, quiet hours, voice) and
  reminder snoozes stay on each device. Alarms are scheduled on each device from
  the synced tasks, so a task added on the PC rings on the phone once the phone
  has synced.

## Free plan limits worth knowing

Supabase pauses free projects after about a week with no activity. Using
Horizon keeps it active; if it does pause, open the Supabase dashboard and press
**Restore**, and your devices catch up on their own. Check supabase.com/pricing
for the current limits.

## Testing sync locally (developers)

`supabase/tests/run.sh` checks the schema, Row Level Security and that every row
the app sends is accepted. `apps/client/test/sync.integration.test.ts` runs the
real Supabase client and sync engine against PostgREST; CI runs both. Locally:

```bash
PGURL=postgres:///postgres supabase/tests/postgrest_setup.sh
./postgrest pgrst.conf   # see .github/workflows/ci.yml for the config
HZ_PGRST_URL=http://127.0.0.1:3009 HZ_JWT_SECRET=<your test secret> pnpm --filter @horizon/client test
```

## Sync without an account (pairing code)

You don't need an email or password. The first time the Windows app starts with the cloud
filled in, it creates a sync group and a 20-character pairing code (Devices & sync →
"Pair another device"). On the phone, open Devices & sync and enter that code, or open
`horizon://pair?code=XXXXX-XXXXX-XXXXX-XXXXX` (for example with
`adb shell am start -a android.intent.action.VIEW -d "horizon://pair?code=…"`). An unpaired
phone accepts the link; a paired one ignores it.

The code becomes an internal login (a made-up `…@sync.horizon.invalid` address and a password
derived from the code), so the cloud project needs **Authentication → Sign In / Providers →
Confirm email** turned off. Keep the code private: whoever has it can read and change your
Horizon data. "Use an email account instead" is still there if you prefer.
