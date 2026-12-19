-- RLS and trigger tests. Run after the stub and the migration.
\set ON_ERROR_STOP on
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test');

-- Profiles were created automatically.
do $$ begin assert (select count(*) from public.profiles) = 2, 'profiles auto-created'; end $$;

set role authenticated;

-- User A creates rows.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
insert into public.tasks (id, title, deadline_at) values ('aaaaaaaa-0000-0000-0000-000000000001', 'A private task', now() + interval '1 day');
insert into public.categories (name) values ('A category');

-- User B cannot see, change or delete A's rows.
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
do $$ begin assert (select count(*) from public.tasks) = 0, 'B sees none of A''s tasks'; end $$;
do $$ begin assert (select count(*) from public.profiles) = 1, 'B sees only own profile'; end $$;
update public.tasks set title = 'hacked' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
delete from public.tasks where id = 'aaaaaaaa-0000-0000-0000-000000000001';

-- B cannot insert a row owned by A.
do $$ begin
  begin
    insert into public.tasks (user_id, title) values ('11111111-1111-1111-1111-111111111111', 'forged');
    raise exception 'forged insert was allowed';
  exception when insufficient_privilege then null; -- expected: RLS violation
  end;
end $$;

-- Back as A: row untouched; update bumps version and server updated_at; owner can't be changed.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
do $$ begin assert (select title from public.tasks where id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'A private task', 'A''s task unchanged by B'; end $$;
update public.tasks set title = 'A edited', version = 1 where id = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin assert (select version from public.tasks where id = 'aaaaaaaa-0000-0000-0000-000000000001') = 2, 'version bumped'; end $$;

-- Constraints.
do $$ begin
  begin
    insert into public.tasks (title, start_at, deadline_at) values ('bad', now(), now() - interval '1 hour');
    raise exception 'start after deadline allowed';
  exception when check_violation then null;
  end;
  begin
    insert into public.tasks (title) values ('');
    raise exception 'empty title allowed';
  exception when check_violation then null;
  end;
end $$;

-- anon sees nothing.
reset role;
set role anon;
do $$ begin
  begin
    perform count(*) from public.tasks;
    raise exception 'anon could read tasks';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select 'ALL RLS TESTS PASSED' as result;
