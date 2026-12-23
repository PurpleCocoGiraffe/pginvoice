-- Paid ads performance: mirror tables in PG Analytics for the ads data that Windsor syncs
-- into the SEPARATE "PurpleGiraf's Ads" project (ref goloobpgpobkxzczcjip, schema `ads`).
-- Safe to re-run: IF NOT EXISTS / CREATE OR REPLACE / ON CONFLICT throughout.
--
-- Chosen over the second browser client that src/adReportSource.js originally anticipated
-- via VITE_ADS_SUPABASE_*. That file already named the problem: pginvoice's login does not
-- authenticate against the ads project, so an anon key in the bundle would make every
-- client's ad spend readable by anyone who views source. Reading a mirror here goes through
-- the app's existing authenticated session instead, so adsClient() stays dormant.
--
-- GRAIN OUT, NOT IN: these tables are per DAY; Ad Reporting reports per client per MONTH.
-- The roll-up happens on the way out, in src/adsMirrorData.js. Days roll up to months but
-- never the reverse, and a part-month (December 2026 holds 16-22 Dec only) can only be
-- described honestly while the days are still there to count.
--
-- WHY A MIRROR AT ALL. The app only ever talks to this project (see CLAUDE.md). The ads
-- data lives in a second Supabase project, so the browser cannot read it: a second client
-- would need that project's anon key in the bundle, and `anon`-readable ad spend is
-- publicly readable by anyone who views source. Mirroring here means the existing RLS,
-- auth and (later) client scoping apply unchanged, and ads data can be JOINed against
-- pginvoice_clients in SQL instead of stitched together in JavaScript -- which is where
-- this codebase's whole documented bug history comes from.
--
-- ACCESS: admin tier only, like pginvoice_app_state and the wage tables. Ads is NOT added
-- to pginvoice_module_scopes by this migration, so it is not grantable to a consultant or
-- coordinator yet -- that needs the client mapping below to be filled in first, otherwise
-- a scoped user would see either everything or nothing. Phase 2.
--
-- GRAIN. Deliberately NOT a faithful row-for-row mirror of the source:
--   * ads.meta_ads_ad_demo_daily is per ad x age x gender. This module never shows
--     demographics, so rows are aggregated to campaign-day and ad-day at intake. Keeping
--     the demographic grain would multiply rows ~40x for no consumer.
--   * Aggregating at intake is normally the thing to avoid (a retroactive edit upstream
--     can't be re-derived from an aggregate). It is safe here only because the sync
--     REPLACES whole account-days rather than accumulating: re-running it for a date
--     re-derives that day from source. Keep it that way.
--   * If demographics, devices or placements are ever needed, add their own tables fed
--     from ads.meta_ads_device_placement_daily / the v_meta_ads_* views. Do not widen
--     these tables.
--
-- NULL vs ZERO. leads and conversion_value stay NULL where the platform reports nothing.
-- Sidewood Estate has no Meta lead tracking at all; Google reports a real 0 on some days.
-- Rendering a NULL as 0 would turn "not tracked" into "nothing happened", which is the
-- same class of mistake as the stale-scalar accrual bugs. src/adsData.js keeps them apart
-- and is tested for it.
--
-- RATIOS. None are stored. CTR, CPC, CPM, cost per lead and ROAS are all derived in
-- src/adsData.js from summed numerators and denominators. The average of daily CTRs is not
-- the period CTR; storing a ratio invites exactly that error.

-- 1. Account registry and client mapping -------------------------------------------------
-- One row per ad account. `client` is the mapping into the roster and is deliberately
-- MANUAL: no fuzzy matching. nameMatch.js's findMatch exists for ClickUp folders and has a
-- substring branch that would happily attribute "01 | Utter Gutters" to whichever client
-- scores 0.85. Misattributed ad spend is silent and ends up in a client report, so an
-- unmapped account must stay visibly unmapped instead.
create table if not exists public.pginvoice_ads_accounts (
  platform              text not null check (platform in ('google','meta','linkedin','tiktok')),
  external_account_id   text not null,
  account_name          text,
  client                text references public.pginvoice_clients(client)
                          on update cascade on delete set null,
  active                boolean not null default true,
  updated_at            timestamptz not null default now(),
  primary key (platform, external_account_id)
);
comment on column public.pginvoice_ads_accounts.client is
  'Manual mapping to pginvoice_clients. NULL = not mapped yet; the UI must show the account as unmapped rather than guess.';

create index if not exists pginvoice_ads_accounts_client_idx
  on public.pginvoice_ads_accounts (client) where client is not null;

-- 2. Campaign-day facts -------------------------------------------------------------------
-- campaign_id is '' rather than NULL for an account-level row so it can sit in the primary
-- key (NULL would let duplicates through).
create table if not exists public.pginvoice_ads_daily (
  platform             text not null,
  external_account_id  text not null,
  campaign_id          text not null default '',
  date                 date not null,
  campaign             text,
  impressions          bigint,
  clicks               bigint,
  link_clicks          bigint,
  landing_page_views   bigint,
  spend                numeric,
  leads                numeric,
  conversion_value     numeric,
  synced_at            timestamptz not null default now(),
  primary key (platform, external_account_id, campaign_id, date),
  foreign key (platform, external_account_id)
    references public.pginvoice_ads_accounts (platform, external_account_id) on delete cascade
);
create index if not exists pginvoice_ads_daily_date_idx
  on public.pginvoice_ads_daily (date);
create index if not exists pginvoice_ads_daily_account_date_idx
  on public.pginvoice_ads_daily (platform, external_account_id, date);

-- 3. Creative facts, per ad per MONTH (Meta only today) -----------------------------------
-- Note the grain difference from pginvoice_ads_daily above, which is deliberate. The daily
-- table carries the trend line and is what makes a part-month honest. Nothing in the module
-- reads an ad day-by-day: the creative panel answers "which ads ran this month, and how did
-- they do", so a day grain here would be 482 rows to answer a 93-row question. If an
-- ad-level trend is ever wanted, this becomes ad x date and the sync re-derives it from
-- source -- which is safe precisely because every pginvoice_ads_* table is a disposable
-- mirror, rebuilt by re-running the sync, never a system of record.
--
-- Google reports at campaign level until the Windsor keyword feed lands, so an empty
-- creative panel for a Google-only client is correct rather than a bug.
do $$
begin
  -- Reshape in place if an earlier run created this table at ad x date grain. A mirror can
  -- be dropped and refilled; scoped to the old shape so a later re-run is a no-op.
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'pginvoice_ads_creatives' and column_name = 'date'
  ) then
    drop table public.pginvoice_ads_creatives;
  end if;
end $$;

create table if not exists public.pginvoice_ads_creatives (
  platform             text not null,
  external_account_id  text not null,
  ad_id                text not null,
  month_key            text not null check (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  ad_name              text,
  campaign_id          text,
  campaign             text,
  adset_name           text,
  first_date           date,
  last_date            date,
  impressions          bigint,
  clicks               bigint,
  link_clicks          bigint,
  spend                numeric,
  leads                numeric,
  conversion_value     numeric,
  facebook_url         text,   -- meta: facebook_permalink_url
  landing_url          text,   -- meta: call_to_action_url
  synced_at            timestamptz not null default now(),
  primary key (platform, external_account_id, ad_id, month_key),
  foreign key (platform, external_account_id)
    references public.pginvoice_ads_accounts (platform, external_account_id) on delete cascade
);
create index if not exists pginvoice_ads_creatives_account_month_idx
  on public.pginvoice_ads_creatives (platform, external_account_id, month_key);

-- 4. Sync bookkeeping ------------------------------------------------------------------------
-- So the UI can tell "no spend" apart from "the sync is broken", which otherwise look
-- identical and quietly understate a client's month.
create table if not exists public.pginvoice_ads_sync_meta (
  source            text primary key,
  last_synced_at    timestamptz,
  first_date        date,
  last_date         date,
  row_count         integer,
  status            text,
  message           text
);

-- 5. RLS: admin tier only ---------------------------------------------------------------------
alter table public.pginvoice_ads_accounts   enable row level security;
alter table public.pginvoice_ads_daily      enable row level security;
alter table public.pginvoice_ads_creatives  enable row level security;
alter table public.pginvoice_ads_sync_meta  enable row level security;

drop policy if exists pginvoice_ads_accounts_admin  on public.pginvoice_ads_accounts;
drop policy if exists pginvoice_ads_daily_admin     on public.pginvoice_ads_daily;
drop policy if exists pginvoice_ads_creatives_admin on public.pginvoice_ads_creatives;
drop policy if exists pginvoice_ads_sync_meta_admin on public.pginvoice_ads_sync_meta;

create policy pginvoice_ads_accounts_admin on public.pginvoice_ads_accounts
  for all to authenticated using (pg_is_admin_tier()) with check (pg_is_admin_tier());
create policy pginvoice_ads_daily_admin on public.pginvoice_ads_daily
  for all to authenticated using (pg_is_admin_tier()) with check (pg_is_admin_tier());
create policy pginvoice_ads_creatives_admin on public.pginvoice_ads_creatives
  for all to authenticated using (pg_is_admin_tier()) with check (pg_is_admin_tier());
create policy pginvoice_ads_sync_meta_admin on public.pginvoice_ads_sync_meta
  for all to authenticated using (pg_is_admin_tier()) with check (pg_is_admin_tier());

-- anon holds the publishable key that ships in the JS bundle: it must reach none of this.
revoke all on public.pginvoice_ads_accounts,  public.pginvoice_ads_daily,
              public.pginvoice_ads_creatives, public.pginvoice_ads_sync_meta from anon;
grant select, insert, update, delete on
  public.pginvoice_ads_accounts, public.pginvoice_ads_daily,
  public.pginvoice_ads_creatives, public.pginvoice_ads_sync_meta to authenticated;

-- 6. Which client has figures in which month --------------------------------------------
-- A view, not a table: it is a question about the mirror, so storing the answer would be a
-- second copy free to disagree with the rows it came from. The month picker reads this
-- instead of every daily row, which stays cheap as the mirror grows.
-- security_invoker, so the caller's own RLS on the underlying tables applies and this
-- cannot become a way around admin-tier access.
create or replace view public.pginvoice_ads_client_months
  with (security_invoker = true) as
select a.client,
       to_char(d.date, 'YYYY-MM') as month_key,
       min(d.date) as first_date,
       max(d.date) as last_date,
       count(distinct d.date) as days,
       round(sum(d.spend), 2) as spend
from public.pginvoice_ads_daily d
join public.pginvoice_ads_accounts a
  on a.platform = d.platform and a.external_account_id = d.external_account_id
where a.client is not null
group by a.client, to_char(d.date, 'YYYY-MM');

revoke all on public.pginvoice_ads_client_months from anon;
grant select on public.pginvoice_ads_client_months to authenticated;
