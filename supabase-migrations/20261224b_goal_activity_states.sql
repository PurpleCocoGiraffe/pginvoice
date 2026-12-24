-- Client Goals: two more activity statuses, matching the ones PG's ClickUp uses.
--   in_review    "internal/ peer review"
--   with_client  "with client/ 3rd party"
-- Without them, work waiting on the client had to be saved as "in progress", which is the
-- one distinction a WIP is held to discuss.
--
-- Run after 20261222_client_goals.sql and BEFORE the frontend that offers them, or saving
-- a task with either status is refused by the old constraint. Idempotent.
alter table public.pginvoice_client_goal_activities
  drop constraint if exists pginvoice_client_goal_activities_status_check;
alter table public.pginvoice_client_goal_activities
  add constraint pginvoice_client_goal_activities_status_check
  check (status in ('done', 'in_progress', 'in_review', 'with_client', 'scheduled', 'blocked'));
