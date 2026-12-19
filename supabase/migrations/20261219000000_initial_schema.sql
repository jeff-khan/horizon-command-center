-- Horizon initial schema.
-- Every user-owned table carries sync metadata and is protected by Row Level Security:
-- a signed-in user can only ever see and change their own rows.
-- Client timestamps are milliseconds; the server keeps authoritative timestamptz values.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Server-authoritative updated_at and a monotonically increasing version.
create or replace function public.hz_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.version := greatest(coalesce(new.version, 0), coalesce(old.version, 0) + 1);
    new.created_at := old.created_at;
    new.user_id := old.user_id;              -- ownership can never change
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Profiles and devices
-- ---------------------------------------------------------------------------

create table public.profiles (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  display_name   text check (char_length(display_name) <= 80),
  time_zone      text not null default 'UTC',
  week_start     smallint not null default 1 check (week_start between 0 and 6),
  time_format    text not null default '24h' check (time_format in ('12h', '24h')),
  theme          text not null default 'light' check (theme in ('light', 'dark', 'system')),
  accent         text,
  quiet_hours    jsonb not null default '{"enabled": false, "from": "23:00", "to": "07:00"}',
  default_buffer_min integer not null default 60 check (default_buffer_min between 0 and 10080),
  analytics_retention_days integer check (analytics_retention_days is null or analytics_retention_days > 0),
  settings       jsonb not null default '{}',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

create table public.devices (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  platform       text not null check (platform in ('android', 'windows', 'web')),
  name           text not null check (char_length(name) <= 80),
  push_token     text,                         -- FCM token (Android); never exposed to other users
  clock_offset_ms integer not null default 0,
  notification_prefs jsonb not null default '{}',
  last_seen_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

-- ---------------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------------

create table public.categories (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 60),
  color          text not null default '#7A5F58',
  icon           text not null default 'dot',
  buffer_min     integer not null default 60 check (buffer_min between 0 and 10080),
  sort           integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

create table public.tasks (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 300),
  description    text not null default '',
  notes          text not null default '',
  category_id    uuid references public.categories (id) on delete set null,
  tags           text[] not null default '{}',
  importance     smallint not null default 4 check (importance between 1 and 5),
  priority_override text check (priority_override in ('critical', 'high', 'medium', 'low')),
  deadline_criticality text not null default 'low' check (deadline_criticality in ('low', 'medium', 'high')),
  postpone_consequence text not null default 'none' check (postpone_consequence in ('none', 'minor', 'significant', 'severe')),
  effort         text not null default 'moderate' check (effort in ('light', 'moderate', 'heavy')),
  cognitive      text not null default 'medium' check (cognitive in ('low', 'medium', 'high')),
  flexibility    text not null default 'deadline' check (flexibility in ('fixed', 'deadline', 'flexible')),
  start_at       timestamptz,
  deadline_at    timestamptz,
  estimate_min   integer check (estimate_min between 0 and 43200),
  actual_min     integer not null default 0 check (actual_min >= 0),
  status         text not null default 'pending' check (status in ('inbox', 'pending', 'active', 'waiting', 'parked', 'done', 'archived')),
  completed_at   timestamptz,
  -- Small, always-edited-together structures are stored inline so a task syncs as one row.
  subtasks       jsonb not null default '[]' check (jsonb_typeof(subtasks) = 'array'),
  reminders      jsonb not null default '[]' check (jsonb_typeof(reminders) = 'array'),
  recurrence     jsonb check (recurrence is null or jsonb_typeof(recurrence) = 'object'),
  depends_on     uuid[] not null default '{}',
  series_id      uuid,
  postpone_count integer not null default 0,
  waiting_for    text,
  context_group  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz,
  constraint start_before_deadline check (start_at is null or deadline_at is null or start_at <= deadline_at),
  constraint no_self_dependency check (not (id = any (depends_on)))
);

create table public.brain_dump_items (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  text           text not null check (char_length(text) between 1 and 5000),
  via            text not null default 'keyboard' check (via in ('keyboard', 'voice')),
  converted_task_id uuid references public.tasks (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

-- History used for analytics, reality check and postponement analysis.
create table public.task_events (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  task_id        uuid not null references public.tasks (id) on delete cascade,
  type           text not null check (type in ('created', 'completed', 'reopened', 'postponed', 'rescheduled', 'estimate_changed', 'archived', 'deleted')),
  from_value     jsonb,
  to_value       jsonb,
  at             timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

-- ---------------------------------------------------------------------------
-- Scheduling: one model for calendar events, routine blocks and task time blocks
-- ---------------------------------------------------------------------------

create table public.routine_templates (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 60),
  color          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

create table public.routine_activities (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  template_id    uuid not null references public.routine_templates (id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 120),
  category_id    uuid references public.categories (id) on delete set null,
  start_time     time not null,
  end_time       time not null,
  location       text,
  description    text,
  is_fixed       boolean not null default false,
  reminders      jsonb not null default '[]',
  sort           integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

create table public.routine_assignments (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  template_id    uuid not null references public.routine_templates (id) on delete cascade,
  weekday        smallint check (weekday between 0 and 6),
  on_date        date,                      -- a temporary override for one day
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz,
  constraint weekday_or_date check ((weekday is null) <> (on_date is null))
);

create table public.time_blocks (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind           text not null check (kind in ('task', 'fixed', 'flexible', 'break', 'focus', 'routine', 'external')),
  title          text not null check (char_length(title) between 1 and 200),
  task_id        uuid references public.tasks (id) on delete set null,
  routine_activity_id uuid references public.routine_activities (id) on delete set null,
  category_id    uuid references public.categories (id) on delete set null,
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  time_zone      text not null default 'UTC',
  recurrence     jsonb,
  overrides_occurrence_at timestamptz,      -- set when this row replaces one occurrence of a series
  series_id      uuid references public.time_blocks (id) on delete cascade,
  location       text,
  description    text,
  reminders      jsonb not null default '[]',
  source         text not null default 'internal' check (source in ('internal', 'google')),
  external_id    text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz,
  constraint block_positive check (ends_at > starts_at),
  constraint external_unique unique (user_id, source, external_id)
);

-- ---------------------------------------------------------------------------
-- Timers, reminders delivered, habits, goals, suggestions
-- ---------------------------------------------------------------------------

create table public.timer_sessions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  task_id        uuid references public.tasks (id) on delete set null,
  kind           text not null check (kind in ('focus', 'stopwatch', 'countdown', 'pomodoro')),
  started_at     timestamptz not null,
  paused_at      timestamptz,
  accumulated_ms bigint not null default 0,   -- time counted before the current run
  planned_ms     bigint,
  ended_at       timestamptz,
  config         jsonb not null default '{}',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

create table public.reminder_deliveries (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  task_id        uuid references public.tasks (id) on delete cascade,
  reminder_id    text not null,
  fired_at       timestamptz not null,
  action         text check (action in ('complete', 'snooze', 'start', 'reschedule', 'view', 'dismiss')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

create table public.habits (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 80),
  recurrence     jsonb not null,
  target_per_period integer not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

create table public.habit_logs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  habit_id       uuid not null references public.habits (id) on delete cascade,
  on_date        date not null,
  done           boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz,
  unique (habit_id, on_date)
);

create table public.goals (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 200),
  target_date    date,
  milestones     jsonb not null default '[]',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

-- Proposals the user must approve (replans, carry-forward, estimate changes, AI suggestions).
create table public.suggestions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind           text not null,
  origin         text not null check (origin in ('rule', 'ai')),
  payload        jsonb not null,
  status         text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'expired')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  device_id      uuid,
  deleted_at     timestamptz
);

-- ---------------------------------------------------------------------------
-- Indexes for incremental sync and common queries
-- ---------------------------------------------------------------------------

create index tasks_user_updated on public.tasks (user_id, updated_at);
create index tasks_user_deadline on public.tasks (user_id, deadline_at) where deleted_at is null;
create index time_blocks_user_range on public.time_blocks (user_id, starts_at, ends_at) where deleted_at is null;
create index task_events_task on public.task_events (task_id, at);

-- ---------------------------------------------------------------------------
-- Triggers and Row Level Security for every user table
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'devices', 'categories', 'tasks', 'brain_dump_items', 'task_events',
    'routine_templates', 'routine_activities', 'routine_assignments', 'time_blocks',
    'timer_sessions', 'reminder_deliveries', 'habits', 'habit_logs', 'goals', 'suggestions'
  ] loop
    execute format('create index if not exists %I on public.%I (user_id, updated_at)', t || '_sync', t);
    execute format('create trigger hz_touch before insert or update on public.%I for each row execute function public.hz_touch()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('create policy "own rows: select" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy "own rows: insert" on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "own rows: update" on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "own rows: delete" on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Real-time change streams for cross-device sync.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.tasks, public.categories, public.brain_dump_items, public.time_blocks,
      public.routine_templates, public.routine_activities, public.routine_assignments,
      public.timer_sessions, public.habits, public.habit_logs, public.goals, public.suggestions, public.devices;
  end if;
end $$;

-- Create a profile automatically for each new account.
create or replace function public.hz_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger hz_on_auth_user_created after insert on auth.users
  for each row execute function public.hz_new_user();
