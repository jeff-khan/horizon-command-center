-- Align the cloud tables with the app's local data model so every row syncs
-- one-to-one (Phase 8), and add what the sync engine needs.

-- The device's own edit time (milliseconds). Conflicts between devices are
-- settled by this, since the server's updated_at only says when it arrived.
do $$
declare t text;
begin
  foreach t in array array[
    'categories', 'tasks', 'brain_dump_items', 'routine_templates', 'routine_activities',
    'routine_assignments', 'time_blocks', 'timer_sessions', 'habits', 'habit_logs', 'goals', 'devices'
  ] loop
    execute format('alter table public.%I add column if not exists client_updated_at bigint not null default 0', t);
  end loop;
end $$;

-- Routine activities use minutes after midnight (end <= start means it ends next day).
alter table public.routine_activities
  drop column start_time,
  drop column end_time,
  add column start_min smallint not null default 0 check (start_min between 0 and 1439),
  add column end_min smallint not null default 0 check (end_min between 0 and 1440);

-- A one-day override may mean "no routine that day".
alter table public.routine_assignments alter column template_id drop not null;
alter table public.routine_assignments drop constraint weekday_or_date;
alter table public.routine_assignments add constraint weekday_or_date check ((weekday is null) <> (on_date is null));
alter table public.routine_assignments add constraint template_unless_override check (template_id is not null or on_date is not null);

-- Calendar blocks: same names as the app.
alter table public.time_blocks rename column starts_at to start_at;
alter table public.time_blocks rename column ends_at to end_at;
drop index if exists public.time_blocks_user_range;
create index time_blocks_user_range on public.time_blocks (user_id, start_at, end_at) where deleted_at is null;

-- Timers: the running stretch and Pomodoro settings.
alter table public.timer_sessions
  add column running_since timestamptz,
  add column pomodoro jsonb;
alter table public.timer_sessions alter column started_at set default now();

-- Habits: schedule as the app stores it.
alter table public.habits
  drop column recurrence,
  drop column target_per_period,
  add column schedule jsonb not null default '{"kind":"daily"}' check (jsonb_typeof(schedule) = 'object'),
  add column color text,
  add column archived boolean not null default false,
  add column sort integer not null default 0;

alter table public.goals
  add column why text check (char_length(why) <= 2000),
  add column archived boolean not null default false;

-- Two devices can tick the same habit on the same day while offline; the app merges
-- those rows itself, so the database must accept both until it does.
alter table public.habit_logs drop constraint habit_logs_habit_id_on_date_key;
