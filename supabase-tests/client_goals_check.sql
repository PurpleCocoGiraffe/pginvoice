-- Validates supabase-migrations/20261222_client_goals.sql against a SCRATCH Postgres.
-- NEVER run this against the live project: it writes rows and relies on the rollback.
--
--   createdb pgcheck && psql -v ON_ERROR_STOP=1 -f supabase-tests/client_goals_check.sql pgcheck
--
-- Checks the three things a goals table has to get right:
--   1. admin tier only -- a consultant and anon see and write nothing;
--   2. deleting a target does NOT delete the work done against it, while
--      deleting the month's goal takes both children with it;
--   3. an activity cannot be pinned to a target in another client's month.
-- Plus the column constraints, the client rename cascade, and that the
-- migration is idempotent (it is applied twice below).

\set ON_ERROR_STOP on
begin;
\ir _permissions_setup.sql

\ir ../supabase-migrations/20261222_client_goals.sql
\ir ../supabase-migrations/20261222_client_goals.sql
\ir ../supabase-migrations/20261224b_goal_activity_states.sql
\ir ../supabase-migrations/20261224b_goal_activity_states.sql

set local role authenticated;

\echo '--- structure ---'
do $$
declare t text;
begin
  foreach t in array array['pginvoice_client_goals', 'pginvoice_client_goal_targets', 'pginvoice_client_goal_activities'] loop
    if not exists (select 1 from pg_tables where schemaname = 'public' and tablename = t and rowsecurity) then
      raise exception 'RLS is not enabled on %', t;
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'admin_tier_all') then
      raise exception 'no admin_tier_all policy on %', t;
    end if;
    if (select count(*) from pg_policies where schemaname = 'public' and tablename = t) <> 1 then
      raise exception '% has more than the one policy', t;
    end if;
  end loop;
  raise notice 'ok: three tables, RLS on, one admin-tier policy each (migration applied twice)';
end $$;

\echo '--- admin a1: writes and reads the month ---'
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
do $$
declare v_t1 uuid; v_t2 uuid; v_act uuid; v_n integer;
begin
  insert into pginvoice_client_goals (client, month_key, north_star, plan, cadence, monthly_fee, clickup_ref)
    values ('Aus3C', '2026-12', '65+ qualified bookings / mo', 'Growth Retainer', 'Fortnightly WIP', 4800, 'HP-2026');
  insert into pginvoice_client_goal_targets (client, month_key, position, kind, title, stream, goal_value, unit)
    values ('Aus3C', '2026-12', 0, 'number', 'Publish 4 social posts', 'Social Media', 4, 'posts') returning id into v_t1;
  insert into pginvoice_client_goal_targets (client, month_key, position, kind, title, stream, goal_value, reported)
    values ('Aus3C', '2026-12', 1, 'currency', 'Generate $18,000 revenue', 'Reporting & Analytics', 18000, 15916) returning id into v_t2;
  insert into pginvoice_client_goal_activities (client, month_key, target_id, clickup_id, title, stream, hours, status, activity_date)
    values ('Aus3C', '2026-12', v_t1, 'CU-415', 'IG Carousel', 'Social Media', 1.0, 'done', '2026-12-03') returning id into v_act;
  -- An unpinned activity is an ordinary row: real work that serves no one target.
  insert into pginvoice_client_goal_activities (client, month_key, clickup_id, title, stream, hours, status)
    values ('Aus3C', '2026-12', 'CU-460', 'Monthly report build', 'Reporting & Analytics', 1.5, 'done');

  select count(*) into v_n from pginvoice_client_goal_targets where client = 'Aus3C' and month_key = '2026-12';
  if v_n <> 2 then raise exception 'admin: expected 2 targets, got %', v_n; end if;
  select count(*) into v_n from pginvoice_client_goal_activities where client = 'Aus3C' and month_key = '2026-12';
  if v_n <> 2 then raise exception 'admin: expected 2 activities, got %', v_n; end if;
  if (select status from pginvoice_client_goal_activities where id = v_act) <> 'done' then
    raise exception 'admin: activity did not store its status';
  end if;
  raise notice 'ok: admin writes a month, its targets and its activities (pinned and unpinned)';
end $$;

\echo '--- column constraints ---'
do $$
declare v_t uuid := (select id from pginvoice_client_goal_targets where title = 'Publish 4 social posts');
begin
  begin insert into pginvoice_client_goals (client, month_key) values ('Aus3C', '2026-13');
    raise exception 'month 2026-13 was accepted'; exception when check_violation then null; end;
  begin insert into pginvoice_client_goals (client, month_key) values ('Aus3C', 'December');
    raise exception 'a non-month was accepted'; exception when check_violation then null; end;
  begin insert into pginvoice_client_goals (client, month_key, monthly_fee) values ('Aus3C', '2026-11', -1);
    raise exception 'a negative fee was accepted'; exception when check_violation then null; end;
  begin insert into pginvoice_client_goals (client, month_key) values ('No Such Client', '2026-12');
    raise exception 'a goal for an unregistered client was accepted'; exception when foreign_key_violation then null; end;
  begin insert into pginvoice_client_goal_targets (client, month_key, kind, title) values ('Aus3C', '2026-12', 'vibes', 'x');
    raise exception 'an unknown target kind was accepted'; exception when check_violation then null; end;
  begin insert into pginvoice_client_goal_targets (client, month_key, kind, title) values ('Aus3C', '2027-05', 'tasks', 'x');
    raise exception 'a target for a month with no goal row was accepted'; exception when foreign_key_violation then null; end;
  begin insert into pginvoice_client_goal_activities (client, month_key, title, status) values ('Aus3C', '2026-12', 'x', 'nearly');
    raise exception 'an unknown activity status was accepted'; exception when check_violation then null; end;
  begin insert into pginvoice_client_goal_activities (client, month_key, title, hours) values ('Aus3C', '2026-12', 'x', -2);
    raise exception 'negative hours were accepted'; exception when check_violation then null; end;
  -- A draft target with nothing measured yet is legitimate: unmeasured, not 0.
  insert into pginvoice_client_goal_targets (client, month_key, kind, title) values ('Aus3C', '2026-12', 'tasks', 'Draft target');
  if v_t is null then raise exception 'fixture target missing'; end if;
  raise notice 'ok: month/kind/status/fee/hours constrained, unknown client and orphan month refused, draft target allowed';
end $$;

\echo '--- an activity cannot reach another month''s target ---'
do $$
declare v_other uuid;
begin
  insert into pginvoice_client_goals (client, month_key, north_star)
    values ('Majestic Plumbing', '2026-12', 'other client, same month');
  insert into pginvoice_client_goal_targets (client, month_key, kind, title)
    values ('Majestic Plumbing', '2026-12', 'tasks', 'Their target') returning id into v_other;
  begin
    insert into pginvoice_client_goal_activities (client, month_key, target_id, title)
      values ('Aus3C', '2026-12', v_other, 'cross-client link');
    raise exception 'an activity was pinned to another client''s target';
  exception when foreign_key_violation then null; end;
  raise notice 'ok: the composite FK keeps a link inside its own client-month';
end $$;

\echo '--- deleting a target keeps the work; deleting the month does not ---'
do $$
declare v_t uuid := (select id from pginvoice_client_goal_targets where title = 'Publish 4 social posts');
  v_n integer;
begin
  delete from pginvoice_client_goal_targets where id = v_t;
  select count(*) into v_n from pginvoice_client_goal_activities where client = 'Aus3C' and month_key = '2026-12';
  if v_n <> 2 then raise exception 'deleting a target deleted its activity (% left)', v_n; end if;
  if (select target_id from pginvoice_client_goal_activities where clickup_id = 'CU-415') is not null then
    raise exception 'the orphaned activity kept a dangling target_id';
  end if;

  delete from pginvoice_client_goals where client = 'Aus3C' and month_key = '2026-12';
  select count(*) into v_n from pginvoice_client_goal_targets where client = 'Aus3C' and month_key = '2026-12';
  if v_n <> 0 then raise exception 'deleting the month left % targets', v_n; end if;
  select count(*) into v_n from pginvoice_client_goal_activities where client = 'Aus3C' and month_key = '2026-12';
  if v_n <> 0 then raise exception 'deleting the month left % activities', v_n; end if;
  raise notice 'ok: target delete unpins and keeps the activity; month delete cascades both';
end $$;

\echo '--- a client rename carries the goals with it ---'
do $$
begin
  insert into pginvoice_client_goals (client, month_key, north_star) values ('Aus3C', '2026-10', 'before the rename');
  insert into pginvoice_client_goal_targets (client, month_key, kind, title) values ('Aus3C', '2026-10', 'tasks', 'T');
  insert into pginvoice_client_goal_activities (client, month_key, title) values ('Aus3C', '2026-10', 'A');
end $$;
-- The rename runs as the table owner. This stub gives pginvoice_clients only a
-- SELECT policy (the live table has admin-tier writes), so an UPDATE as
-- `authenticated` would silently touch no rows and prove nothing. What is under
-- test here is the FK's ON UPDATE CASCADE, not who may rename a client.
reset role;
update pginvoice_clients set client = 'Aus3C Renamed' where client = 'Aus3C';
set local role authenticated;
do $$
declare v_n integer;
begin
  select count(*) into v_n from pginvoice_client_goals where client = 'Aus3C Renamed';
  if v_n <> 1 then raise exception 'rename lost the goal row'; end if;
  select count(*) into v_n from pginvoice_client_goal_targets where client = 'Aus3C Renamed';
  if v_n <> 1 then raise exception 'rename lost the target'; end if;
  select count(*) into v_n from pginvoice_client_goal_activities where client = 'Aus3C Renamed';
  if v_n <> 1 then raise exception 'rename lost the activity'; end if;
  raise notice 'ok: on update cascade carries goals, targets and activities through a client rename';
end $$;

\echo '--- updated_at / updated_by ---'
-- now() is transaction time and this whole file is one transaction, so elapsed
-- time cannot be observed here. What is tested instead is what actually matters:
-- the trigger OVERRIDES whatever the writer sends. Without it the stale values
-- below would survive the update.
do $$
declare v_at timestamptz; v_by uuid;
begin
  update pginvoice_client_goals
     set north_star = 'after',
         updated_at = timestamptz '2001-01-01 00:00:00+00',
         updated_by = '00000000-0000-0000-0000-0000000000ff'
   where client = 'Aus3C Renamed';
  select updated_at, updated_by into v_at, v_by from pginvoice_client_goals where client = 'Aus3C Renamed';
  if v_at <> now() then raise exception 'updated_at kept the writer''s value (%)', v_at; end if;
  if v_by <> '00000000-0000-0000-0000-0000000000a1' then
    raise exception 'updated_by is %, not the caller', v_by;
  end if;
  if (select north_star from pginvoice_client_goals where client = 'Aus3C Renamed') <> 'after' then
    raise exception 'the update itself did not land';
  end if;
  raise notice 'ok: the touch trigger stamps updated_at and updated_by over whatever was sent';
end $$;

\echo '--- consultant c2 (Aus3C is theirs, but Goals is admin tier) ---'
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c2', true);
do $$
begin
  if (select count(*) from pginvoice_client_goals) <> 0 then raise exception 'consultant: reads goals'; end if;
  if (select count(*) from pginvoice_client_goal_targets) <> 0 then raise exception 'consultant: reads targets'; end if;
  if (select count(*) from pginvoice_client_goal_activities) <> 0 then raise exception 'consultant: reads activities'; end if;
  begin
    insert into pginvoice_client_goals (client, month_key, north_star) values ('Aus3C Renamed', '2026-09', 'nope');
    raise exception 'consultant: wrote a goal for their own client';
  exception when insufficient_privilege then null; end;
  -- Nothing to update, but the policy must refuse the statement either way.
  update pginvoice_client_goals set north_star = 'nope' where client = 'Aus3C Renamed';
  if (select north_star from pginvoice_client_goals) is not null then raise exception 'consultant: update landed'; end if;
  raise notice 'ok: a consultant with client access still reads and writes nothing (Goals is admin tier)';
end $$;

\echo '--- anon ---'
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  begin
    if (select count(*) from pginvoice_client_goals) <> 0 then raise exception 'anon: reads goals'; end if;
  exception when insufficient_privilege then null; end;
  begin
    insert into pginvoice_client_goals (client, month_key) values ('Aus3C Renamed', '2026-08');
    raise exception 'anon: wrote a goal';
  exception when insufficient_privilege then null; end;
  raise notice 'ok: anon gets nothing';
end $$;

reset role;
\echo '=== client_goals_check: every assertion passed ==='
\echo '--- activity statuses: the six allowed, anything else refused ---'
reset role;
do $$
declare s text; v_n integer; v_c text;
-- The rename check above has changed the fixtures' names, so take whichever is there.
begin
  select client into strict v_c from pginvoice_clients order by client limit 1;
  insert into pginvoice_client_goals (client, month_key) values (v_c, '2027-03') on conflict do nothing;
  foreach s in array array['done', 'in_progress', 'in_review', 'with_client', 'scheduled', 'blocked'] loop
    insert into pginvoice_client_goal_activities (client, month_key, title, status) values (v_c, '2027-03', s, s);
  end loop;
  begin
    insert into pginvoice_client_goal_activities (client, month_key, title, status) values (v_c, '2027-03', 'x', 'nearly');
    raise exception 'an unknown status was accepted';
  exception when check_violation then null;
  end;
  select count(*) into v_n from pg_constraint
    where conrelid = 'public.pginvoice_client_goal_activities'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%status%';
  if v_n <> 1 then raise exception 'expected one status constraint, found %', v_n; end if;
  raise notice 'ok: six statuses allowed, others refused, one constraint';
end $$;

rollback;
