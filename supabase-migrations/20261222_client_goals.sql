-- Client Goals: the shared tables behind src/ClientGoals.jsx.
--
-- Until now the module read its month from localStorage, which meant one browser.
-- Goals are shared team data -- the consultant agrees them with the client, a
-- coordinator delivers against them, and the WIP is prepped off them -- so they
-- belong in Postgres with a policy on them. This is that table.
--
-- THE SHAPE IS THE MODULE'S OWN SHAPE. Everything on the page derives from two
-- lists (clientGoalsData.js buildGoalsView), so there are two child tables and
-- nothing else: targets, and the activities delivered against them. No stored
-- percentage, health, pace, roll-up or total -- every one of those is computed,
-- and a stored copy is only free to disagree with the figures beside it.
--
-- WHAT IS DELIBERATELY *NOT* HERE: the month's agreed hours and the account
-- lead. Both already exist on pginvoice_clients (agreed_hours, dated through
-- pginvoice_client_events; consultant), and that is where Client Invoicing and
-- Client Accruals read them. A second copy here could show 24 h on the goals
-- page while Accruals bills 20 h, so the goals row carries the engagement
-- fields that exist NOWHERE ELSE (the plan's name, the WIP cadence, the monthly
-- fee, a ClickUp reference) and clientGoalsSource.js joins the rest.
--
-- Access: admin tier only, matching the module (it is not in
-- pginvoice_module_scopes, so it cannot be granted to a consultant yet).
-- Making it grantable is the usual three steps -- this migration's policies
-- widened to pg_has_client_access, then manage-users, then the frontend -- and
-- is NOT done here, because a policy nobody can reach yet is a policy nobody
-- has tested. Nav hiding in Shell.jsx is cosmetic; these policies are the gate.
--
-- Idempotent: safe to apply twice. Checked against a scratch Postgres by
-- supabase-tests/client_goals_check.sql -- never run that against the project.

-- ---------------------------------------------------------------------------
-- One row per client per month: the north star the retainer is for, plus the
-- engagement facts that live nowhere else.
-- ---------------------------------------------------------------------------
create table if not exists public.pginvoice_client_goals (
  client text not null references public.pginvoice_clients (client) on update cascade on delete cascade,
  month_key text not null check (month_key ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  north_star text,                               -- what the retainer is ultimately for, one sentence
  plan text,                                     -- the package's name as the client knows it ("Growth Retainer")
  cadence text,                                  -- "Fortnightly WIP"
  monthly_fee numeric(12,2) check (monthly_fee is null or monthly_fee >= 0),
  clickup_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (client, month_key)
);

-- ---------------------------------------------------------------------------
-- The month's targets under that goal. `kind` is the ONLY thing that differs
-- between them -- it says how progress is measured, and clientGoalsData.js
-- targetProgress() is the one place that knows how:
--   number     a count against goal_value, from the done linked activities
--              unless `reported` is given (a task list cannot know a booking count)
--   tasks      done / linked
--   currency   must carry `reported`; there is no way to derive revenue from tasks
--   true_false shipped when every linked activity is done
-- A target with nothing linked is UNMEASURED, not 0, and sits out of the parent
-- average -- so neither goal_value nor reported is required here. A draft target
-- with nothing filled in yet is a legitimate row.
-- ---------------------------------------------------------------------------
create table if not exists public.pginvoice_client_goal_targets (
  id uuid primary key default gen_random_uuid(),
  client text not null,
  month_key text not null,
  position integer not null default 0,           -- display order within the month
  kind text not null check (kind in ('number', 'tasks', 'currency', 'true_false')),
  title text not null,
  stream text,                                   -- workstream, e.g. "Paid Search & Meta"
  goal_value numeric(14,2),                      -- the number / dollar figure to hit; null = unmeasured
  unit text,                                     -- "posts", "bookings" -- display only
  reported numeric(14,2),                        -- a figure the tasks cannot supply
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  foreign key (client, month_key) references public.pginvoice_client_goals (client, month_key)
    on update cascade on delete cascade,
  -- Lets an activity's FK below name (target, client, month) together, so a
  -- target can only ever be linked from inside its own month.
  unique (id, client, month_key)
);
create index if not exists pginvoice_client_goal_targets_month_idx
  on public.pginvoice_client_goal_targets (client, month_key, position);

-- ---------------------------------------------------------------------------
-- The ClickUp activities delivered that month. Every one of them counts in the
-- activity and hour totals, whether or not it is pinned to a target -- we did
-- do the work. target_id null is therefore an ordinary state, not a gap.
-- ---------------------------------------------------------------------------
create table if not exists public.pginvoice_client_goal_activities (
  id uuid primary key default gen_random_uuid(),
  client text not null,
  month_key text not null,
  target_id uuid,                                -- null = not pinned to one of this month's targets
  clickup_id text,                               -- the task's ClickUp id, shown as its reference
  title text not null,
  stream text,
  hours numeric(8,2) check (hours is null or hours >= 0),
  status text not null default 'scheduled'
    check (status in ('done', 'in_progress', 'scheduled', 'blocked')),
  activity_date date,                            -- null = undated; left out of the weekly trend, never dropped into week 1
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  foreign key (client, month_key) references public.pginvoice_client_goals (client, month_key)
    on update cascade on delete cascade,
  -- ON DELETE SET NULL, not cascade: deleting a target must never delete the
  -- work that was done against it. The activity simply stops being pinned and
  -- still counts in the totals. The composite FK is what stops a link reaching
  -- a target in another client's month.
  --
  -- SET NULL (target_id) names the column on purpose. A plain SET NULL on a
  -- composite key nulls EVERY column in it -- client and month_key included --
  -- and the row then fails its own not-null constraints, so deleting a target
  -- would error instead of unpinning. Column-restricted SET NULL needs
  -- Postgres 15+; the project is on 17.
  foreign key (target_id, client, month_key)
    references public.pginvoice_client_goal_targets (id, client, month_key)
    on update cascade on delete set null (target_id)
);
create index if not exists pginvoice_client_goal_activities_month_idx
  on public.pginvoice_client_goal_activities (client, month_key);
create index if not exists pginvoice_client_goal_activities_target_idx
  on public.pginvoice_client_goal_activities (target_id);

-- ---- updated_at ------------------------------------------------------------
-- Already created by 20261012_wages_review.sql; repeated verbatim so this file
-- is self-contained and does not fail on a project that lacks it.
create or replace function public.pginvoice_touch_updated() returns trigger
language plpgsql as $fn$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end
$fn$;

drop trigger if exists pginvoice_client_goals_touch on public.pginvoice_client_goals;
create trigger pginvoice_client_goals_touch before update on public.pginvoice_client_goals
  for each row execute function public.pginvoice_touch_updated();
drop trigger if exists pginvoice_client_goal_targets_touch on public.pginvoice_client_goal_targets;
create trigger pginvoice_client_goal_targets_touch before update on public.pginvoice_client_goal_targets
  for each row execute function public.pginvoice_touch_updated();
drop trigger if exists pginvoice_client_goal_activities_touch on public.pginvoice_client_goal_activities;
create trigger pginvoice_client_goal_activities_touch before update on public.pginvoice_client_goal_activities
  for each row execute function public.pginvoice_touch_updated();

-- ---- RLS: admin tier only, read and write ----------------------------------
alter table public.pginvoice_client_goals enable row level security;
alter table public.pginvoice_client_goal_targets enable row level security;
alter table public.pginvoice_client_goal_activities enable row level security;

drop policy if exists admin_tier_all on public.pginvoice_client_goals;
create policy admin_tier_all on public.pginvoice_client_goals for all to authenticated
  using (pg_is_admin_tier()) with check (pg_is_admin_tier());
drop policy if exists admin_tier_all on public.pginvoice_client_goal_targets;
create policy admin_tier_all on public.pginvoice_client_goal_targets for all to authenticated
  using (pg_is_admin_tier()) with check (pg_is_admin_tier());
drop policy if exists admin_tier_all on public.pginvoice_client_goal_activities;
create policy admin_tier_all on public.pginvoice_client_goal_activities for all to authenticated
  using (pg_is_admin_tier()) with check (pg_is_admin_tier());

grant select, insert, update, delete on public.pginvoice_client_goals to authenticated;
grant select, insert, update, delete on public.pginvoice_client_goal_targets to authenticated;
grant select, insert, update, delete on public.pginvoice_client_goal_activities to authenticated;
