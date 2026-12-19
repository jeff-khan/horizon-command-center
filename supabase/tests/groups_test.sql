-- Study group privacy tests. Run after the stub and the migrations.
\set ON_ERROR_STOP on
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-00000000000a', 'ga@example.test'),
  ('b0000000-0000-0000-0000-00000000000b', 'gb@example.test'),
  ('c0000000-0000-0000-0000-00000000000c', 'gc@example.test')
on conflict do nothing;
set role authenticated;

-- A creates a group and publishes study totals; A also has a private task.
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
create temp table g on commit preserve rows as select * from public.hz_create_group('Finals crew', 'Ana');
grant select on g to authenticated;
do $$ begin assert (select invite_code from g) ~ '^[A-HJ-NP-Z2-9]{8}$', 'invite code format'; end $$;
insert into public.study_status (today_date, today_ms, week_start, week_ms) values ('2026-12-21', 3600000, '2026-12-21', 3600000);
insert into public.tasks (title) values ('Ana private task');

-- B (not yet a member) sees neither the group nor A's status, and can't add themselves directly.
select set_config('request.jwt.claim.sub', 'b0000000-0000-0000-0000-00000000000b', false);
do $$ begin assert (select count(*) from public.study_groups) = 0, 'outsider sees no group'; end $$;
do $$ begin assert (select count(*) from public.study_status) = 0, 'outsider sees no status'; end $$;
do $$ begin
  begin
    insert into public.study_group_members (group_id, display_name) select id, 'Ben' from g;
    raise exception 'direct join was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
do $$ begin
  begin
    perform public.hz_join_group('WRONGCDE', 'Ben');
    raise exception 'wrong code accepted';
  exception when no_data_found then null;
  end;
end $$;

-- B joins with the code: sees the group, members and A's totals, but still none of A's tasks.
select public.hz_join_group(lower((select invite_code from g)), 'Ben');
do $$ begin assert (select count(*) from public.study_groups) = 1, 'member sees group'; end $$;
do $$ begin assert (select count(*) from public.study_group_members) = 2, 'member sees both members'; end $$;
do $$ begin assert (select today_ms from public.study_status where user_id = 'a0000000-0000-0000-0000-00000000000a') = 3600000, 'member sees mate totals'; end $$;
do $$ begin assert (select count(*) from public.tasks) = 0, 'member sees none of mate''s tasks'; end $$;
update public.study_status set today_ms = 0 where user_id = 'a0000000-0000-0000-0000-00000000000a';
update public.study_groups set name = 'hijacked';
delete from public.study_group_members where user_id = 'a0000000-0000-0000-0000-00000000000a';

-- C, in no group, sees nothing.
select set_config('request.jwt.claim.sub', 'c0000000-0000-0000-0000-00000000000c', false);
do $$ begin assert (select count(*) from public.study_status) = 0, 'stranger sees no status'; end $$;
do $$ begin assert (select count(*) from public.study_group_members) = 0, 'stranger sees no members'; end $$;

-- A's data was untouched by B.
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
do $$ begin assert (select today_ms from public.study_status) = 3600000, 'mate cannot change my status'; end $$;
do $$ begin assert (select name from public.study_groups) = 'Finals crew', 'only owner renames'; end $$;
do $$ begin assert (select count(*) from public.study_group_members) = 2, 'member cannot remove others'; end $$;

-- B leaves and loses access.
select set_config('request.jwt.claim.sub', 'b0000000-0000-0000-0000-00000000000b', false);
delete from public.study_group_members where user_id = 'b0000000-0000-0000-0000-00000000000b';
do $$ begin assert (select count(*) from public.study_status) = 0, 'after leaving, no status'; end $$;
do $$ begin assert (select count(*) from public.study_groups) = 0, 'after leaving, no group'; end $$;
reset role;
select 'ALL GROUP TESTS PASSED' as result;
