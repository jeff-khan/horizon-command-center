-- Study tracker: subjects, study plans, and study groups with rankings.

-- ---------------------------------------------------------------------------
-- Private study data (synced like everything else; only the owner can see it)
-- ---------------------------------------------------------------------------

create table public.subjects (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 60),
  color          text not null default '#7A2E3A',
  archived       boolean not null default false,
  sort           integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  client_updated_at bigint not null default 0,
  device_id      uuid,
  deleted_at     timestamptz
);

create table public.study_plans (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  on_date        date not null,
  subject_id     uuid references public.subjects (id) on delete set null,
  title          text not null check (char_length(title) between 1 and 200),
  planned_min    integer check (planned_min between 1 and 1440),
  done           boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  version        bigint not null default 1,
  client_updated_at bigint not null default 0,
  device_id      uuid,
  deleted_at     timestamptz
);

alter table public.timer_sessions add column subject_id uuid references public.subjects (id) on delete set null;

do $$
declare t text;
begin
  foreach t in array array['subjects', 'study_plans'] loop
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
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.subjects, public.study_plans;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Study groups. Members see each other's display name and study TOTALS only
-- (today, this week, and whether they're studying right now). Nothing else
-- of yours is ever visible to anyone else.
-- ---------------------------------------------------------------------------

create table public.study_groups (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (char_length(name) between 1 and 60),
  invite_code    text not null unique check (invite_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at     timestamptz not null default now()
);

create table public.study_group_members (
  group_id       uuid not null references public.study_groups (id) on delete cascade,
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  display_name   text not null check (char_length(display_name) between 1 and 40),
  joined_at      timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index study_group_members_user on public.study_group_members (user_id);

create table public.study_status (
  user_id        uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  today_date     date not null,
  today_ms       bigint not null default 0 check (today_ms between 0 and 86400000),
  week_start     date not null,
  week_ms        bigint not null default 0 check (week_ms between 0 and 604800000),
  studying_since timestamptz,
  updated_at     timestamptz not null default now()
);

-- Helpers that look at memberships without tripping over the policies themselves.
create or replace function public.hz_is_member(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.study_group_members where group_id = g and user_id = auth.uid())
$$;

create or replace function public.hz_shares_group(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.study_group_members a join public.study_group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = other)
$$;

alter table public.study_groups enable row level security;
alter table public.study_groups force row level security;
create policy "members see their groups" on public.study_groups for select to authenticated using (public.hz_is_member(id) or owner_id = (select auth.uid()));
create policy "owner renames" on public.study_groups for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "owner deletes" on public.study_groups for delete to authenticated using (owner_id = (select auth.uid()));

alter table public.study_group_members enable row level security;
alter table public.study_group_members force row level security;
create policy "members see members" on public.study_group_members for select to authenticated using (public.hz_is_member(group_id));
create policy "change own name" on public.study_group_members for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "leave, or owner removes" on public.study_group_members for delete to authenticated
  using (user_id = (select auth.uid()) or exists (select 1 from public.study_groups g where g.id = group_id and g.owner_id = (select auth.uid())));

alter table public.study_status enable row level security;
alter table public.study_status force row level security;
create policy "own or group mates" on public.study_status for select to authenticated using (user_id = (select auth.uid()) or public.hz_shares_group(user_id));
create policy "own status: insert" on public.study_status for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own status: update" on public.study_status for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own status: delete" on public.study_status for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.study_groups, public.study_group_members, public.study_status from anon;
grant select, update, delete on public.study_groups to authenticated;
grant select, update, delete on public.study_group_members to authenticated;
grant select, insert, update, delete on public.study_status to authenticated;

-- Creating and joining go through these functions, so nobody can add themselves to a group without its code.
create or replace function public.hz_new_invite_code() returns text
language plpgsql volatile as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  code text := '';
begin
  for i in 1..8 loop
    code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return code;
end $$;

create or replace function public.hz_create_group(group_name text, display_name text) returns public.study_groups
language plpgsql security definer set search_path = public as $$
declare g public.study_groups;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if (select count(*) from public.study_groups where owner_id = auth.uid()) >= 20 then
    raise exception 'You can own up to 20 groups' using errcode = '23514';
  end if;
  loop
    begin
      insert into public.study_groups (name, invite_code, owner_id) values (trim(group_name), public.hz_new_invite_code(), auth.uid()) returning * into g;
      exit;
    exception when unique_violation then null; -- code clash: try another
    end;
  end loop;
  insert into public.study_group_members (group_id, user_id, display_name) values (g.id, auth.uid(), trim(display_name));
  return g;
end $$;

create or replace function public.hz_join_group(code text, display_name text) returns public.study_groups
language plpgsql security definer set search_path = public as $$
declare g public.study_groups;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into g from public.study_groups where invite_code = upper(trim(code));
  if g.id is null then raise exception 'No group has that code' using errcode = 'P0002'; end if;
  if (select count(*) from public.study_group_members where group_id = g.id) >= 50 then
    raise exception 'That group is full (50 people)' using errcode = '23514';
  end if;
  insert into public.study_group_members (group_id, user_id, display_name) values (g.id, auth.uid(), trim(display_name))
    on conflict (group_id, user_id) do update set display_name = excluded.display_name;
  return g;
end $$;

revoke all on function public.hz_create_group(text, text), public.hz_join_group(text, text), public.hz_is_member(uuid), public.hz_shares_group(uuid), public.hz_new_invite_code() from public, anon;
grant execute on function public.hz_create_group(text, text), public.hz_join_group(text, text), public.hz_is_member(uuid), public.hz_shares_group(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.study_status, public.study_group_members;
  end if;
end $$;
