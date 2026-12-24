-- Automatic ads mirror sync: pulls the ads project's `ads` schema straight over a
-- Postgres connection, on a pg_cron schedule, and re-copies a trailing window.
--
-- WHY dblink AND NOT THE DATA API: the ads project's `ads` schema is deliberately not
-- exposed through its Data API, and changing that is the ads owner's call, not this app's.
-- A direct Postgres read needs no change over there at all.
--
-- WHY dblink AND NOT postgres_fdw: an fdw needs a USER MAPPING carrying the password as a
-- literal, which then sits readable in the catalog. dblink lets this SECURITY DEFINER
-- function assemble the connection at call time from Vault, so the password lives in Vault
-- and nowhere else -- the same arrangement as clickup-sync's token.
--
-- WHY A TRAILING WINDOW AND NOT AN APPEND: both Meta and Google RESTATE recent days as
-- attribution settles. Appending 23 Dec 2026 on its own left four of six accounts
-- disagreeing with source, because 16-22 Dec had moved too (Rent Busters 62,394 -> 62,400
-- impressions, $1,017.06 -> $1,017.15). The window is re-copied every run instead.
--
-- SETUP, one manual step: store the ads project's Postgres connection string in Vault as
-- `ads_db_url`. Take the session-pooler URI from that project's dashboard (Connect ->
-- Session pooler) and put the real password in it:
--   select vault.create_secret('postgresql://postgres.goloobpgpobkxzczcjip:PASSWORD@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres', 'ads_db_url');
-- Never paste that string into application code, a migration, or a chat message.

create extension if not exists dblink with schema extensions;

create or replace function public.pginvoice_ads_sync(p_days int default 35)
returns text
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_conn  text;
  v_from  date := ((now() at time zone 'Australia/Adelaide')::date - p_days);
  v_live  text;
  n_acc   int := 0;
  n_daily int := 0;
  n_cre   int := 0;
  n_gal   int := 0;
  v_note  text;
begin
  select decrypted_secret into v_conn
    from vault.decrypted_secrets where name = 'ads_db_url';
  if v_conn is null or v_conn = '' then
    -- last_synced_at is deliberately NOT bumped. The module prints "mirrored <date>" from
    -- it, so moving it on a run that copied nothing would make the mirror look fresher
    -- than it is -- the exact confusion this table exists to prevent.
    update public.pginvoice_ads_sync_meta
       set status = 'needs_setup',
           message = 'No ads_db_url in Vault, so nothing was copied. The mirror still holds the last hand-copied window.'
     where source in ('ads_daily','ads_creatives','meta_ad_gallery');
    return 'No ads_db_url secret in Vault; nothing copied.';
  end if;

  -- 1. Accounts. Names refresh and genuinely new accounts appear as UNMAPPED, so the
  -- module's banner can ask for a client. `client` and `active` are human decisions and
  -- are never written here: a deactivated account must stay deactivated, and a mapping
  -- must never be guessed.
  create temp table _acc on commit drop as
  select * from extensions.dblink(v_conn, $q$
    select 'google'::text, account_id::text, max(account_name)::text
      from ads.google_ads_campaign_daily group by account_id
    union all
    select 'meta'::text, account_id::text, max(account_name)::text
      from ads.v_meta_ads_campaign_daily group by account_id
  $q$) as t(platform text, external_account_id text, account_name text);

  insert into public.pginvoice_ads_accounts (platform, external_account_id, account_name)
  select platform, external_account_id, account_name from _acc
  on conflict (platform, external_account_id)
    do update set account_name = excluded.account_name, updated_at = now();
  get diagnostics n_acc = row_count;

  -- Only live accounts are mirrored. PG holds manager access to accounts it no longer
  -- reports on, and their spend must not reappear in a client's figures.
  select coalesce(string_agg(quote_literal(external_account_id), ','), 'null')
    into v_live
    from public.pginvoice_ads_accounts
   where active is distinct from false;

  -- 2. Daily, per campaign per day.
  create temp table _daily on commit drop as
  select * from extensions.dblink(v_conn, format($q$
    with g as (
      -- A Google account that never reports a conversion value AT ALL has its zeros read
      -- as "not tracked" (null), not as a 0.00x ROAS. Judged per account over all history,
      -- so one quiet day cannot flip it.
      select account_id, max(conversions_value) > 0 as tracks
        from ads.google_ads_campaign_daily group by account_id
    )
    select 'google'::text, d.account_id::text, d.campaign_id::text, d.date, d.campaign::text,
           d.impressions::numeric, d.clicks::numeric, null::numeric, null::numeric,
           d.cost::numeric, d.conversions::numeric,
           case when g.tracks then d.conversions_value::numeric else null end
      from ads.google_ads_campaign_daily d
      join g on g.account_id = d.account_id
     where d.date >= %L and d.account_id in (%s)
    union all
    select 'meta'::text, m.account_id::text, m.campaign_id::text, m.date, m.campaign::text,
           m.impressions::numeric, m.clicks::numeric, m.link_clicks::numeric,
           m.landing_page_views::numeric, m.spend::numeric, m.leads::numeric, null::numeric
      from ads.v_meta_ads_campaign_daily m
     where m.date >= %L and m.account_id in (%s)
  $q$, v_from, v_live, v_from, v_live))
  as t(platform text, external_account_id text, campaign_id text, date date, campaign text,
       impressions numeric, clicks numeric, link_clicks numeric, landing_page_views numeric,
       spend numeric, leads numeric, conversion_value numeric);

  -- Prune only inside the window, and only for an account the source actually answered
  -- for: a source that returned nothing must never read as "the campaigns are gone".
  delete from public.pginvoice_ads_daily d
   where d.date >= v_from
     and exists (select 1 from _daily s
                  where s.platform = d.platform
                    and s.external_account_id = d.external_account_id)
     and not exists (select 1 from _daily s
                      where s.platform = d.platform
                        and s.external_account_id = d.external_account_id
                        and s.campaign_id = d.campaign_id
                        and s.date = d.date);

  insert into public.pginvoice_ads_daily
    (platform, external_account_id, campaign_id, date, campaign, impressions, clicks,
     link_clicks, landing_page_views, spend, leads, conversion_value, synced_at)
  select platform, external_account_id, campaign_id, date, campaign,
         impressions::bigint, clicks::bigint, link_clicks::bigint,
         -- Meta reports action counts as floats ("262.0"), and this column is bigint,
         -- so it rounds rather than truncating.
         landing_page_views::numeric::bigint,
         spend, leads, conversion_value, now()
    from _daily
  on conflict (platform, external_account_id, campaign_id, date) do update set
    campaign = excluded.campaign, impressions = excluded.impressions, clicks = excluded.clicks,
    link_clicks = excluded.link_clicks, landing_page_views = excluded.landing_page_views,
    spend = excluded.spend, leads = excluded.leads,
    conversion_value = excluded.conversion_value, synced_at = now();
  get diagnostics n_daily = row_count;

  -- 3. Creatives, per ad per MONTH. Every month the window touches is recomputed IN FULL,
  -- because a month row is a month aggregate -- a day never appends to it.
  create temp table _cre on commit drop as
  select * from extensions.dblink(v_conn, format($q$
    select 'meta'::text, a.account_id::text, a.ad_id::text, to_char(a.date, 'YYYY-MM'),
           max(a.ad_name)::text, max(a.campaign_id)::text, max(a.campaign)::text,
           max(a.adset_name)::text,
           -- Delivering days only: `paused` is derived from whether the last delivering day
           -- falls before the month's last covered day, so a zero-impression day must not
           -- extend the range and make a stopped ad look live.
           min(a.date) filter (where a.impressions > 0),
           max(a.date) filter (where a.impressions > 0),
           sum(a.impressions)::numeric, sum(a.clicks)::numeric, sum(a.link_clicks)::numeric,
           round(sum(a.spend)::numeric, 2), sum(a.actions_lead)::numeric,
           max(a.facebook_permalink_url)::text, max(a.call_to_action_url)::text
      from ads.meta_ads_ad_demo_daily a
     where a.date >= date_trunc('month', %L::date) and a.account_id in (%s)
     group by a.account_id, a.ad_id, to_char(a.date, 'YYYY-MM')
  $q$, v_from, v_live))
  as t(platform text, external_account_id text, ad_id text, month_key text, ad_name text,
       campaign_id text, campaign text, adset_name text, first_date date, last_date date,
       impressions numeric, clicks numeric, link_clicks numeric, spend numeric,
       leads numeric, facebook_url text, landing_url text);

  delete from public.pginvoice_ads_creatives c
   where c.month_key >= to_char(date_trunc('month', v_from), 'YYYY-MM')
     and exists (select 1 from _cre s
                  where s.platform = c.platform
                    and s.external_account_id = c.external_account_id)
     and not exists (select 1 from _cre s
                      where s.platform = c.platform and s.ad_id = c.ad_id
                        and s.month_key = c.month_key);

  insert into public.pginvoice_ads_creatives
    (platform, external_account_id, ad_id, month_key, ad_name, campaign_id, campaign,
     adset_name, first_date, last_date, impressions, clicks, link_clicks, spend, leads,
     conversion_value, facebook_url, landing_url, synced_at)
  select platform, external_account_id, ad_id, month_key, ad_name, campaign_id, campaign,
         adset_name, first_date, last_date,
         impressions::bigint, clicks::bigint, link_clicks::bigint, spend, leads,
         -- Meta carries no revenue column at all, so this is null rather than 0.
         null::numeric,
         facebook_url, landing_url, now()
    from _cre
  on conflict (platform, external_account_id, ad_id, month_key) do update set
    ad_name = excluded.ad_name, campaign_id = excluded.campaign_id,
    campaign = excluded.campaign, adset_name = excluded.adset_name,
    first_date = excluded.first_date, last_date = excluded.last_date,
    impressions = excluded.impressions, clicks = excluded.clicks,
    link_clicks = excluded.link_clicks, spend = excluded.spend, leads = excluded.leads,
    facebook_url = excluded.facebook_url, landing_url = excluded.landing_url,
    synced_at = now();
  get diagnostics n_cre = row_count;

  -- 4. Running ads gallery, one row per ad over a rolling last-30-day window.
  -- `platform` is LOWERCASED here: the source view returns it capitalised ('Meta') while
  -- every other mirror table stores it lowercase, and the reader joins on
  -- platform:account_id -- a verbatim copy drops every row with no error and the section
  -- just renders empty. That shipped once; it does not ship again.
  -- image_url / thumbnail_url / carousel_urls / primary_text are deliberately NOT copied:
  -- they are temporary Meta CDN links that expire in days, and the creative is one click
  -- away behind "View ad".
  create temp table _gal on commit drop as
  select * from extensions.dblink(v_conn, format($q$
    select lower(platform)::text, account_id::text, ad_id::text, account_name::text,
           campaign_id::text, campaign::text, adset_name::text, ad_name::text,
           headline::text, call_to_action_type::text, object_type::text, video_id::text,
           status::text, ad_preview_link::text, facebook_post_link::text,
           instagram_post_link::text, last_active,
           impressions::numeric, clicks::numeric, link_clicks::numeric,
           landing_page_views::numeric, leads::numeric, spend::numeric, ctr_pct::numeric,
           cost_per_lead::numeric, cpc::numeric, ctr_change_7d_pct::numeric
      from ads.v_ad_gallery
     where account_id in (%s)
  $q$, v_live))
  as t(platform text, external_account_id text, ad_id text, account_name text,
       campaign_id text, campaign text, adset_name text, ad_name text, headline text,
       cta_type text, object_type text, video_id text, status text, preview_link text,
       facebook_post_link text, instagram_post_link text, last_active date,
       impressions numeric, clicks numeric, link_clicks numeric, landing_page_views numeric,
       leads numeric, spend numeric, ctr_pct numeric, cost_per_lead numeric, cpc numeric,
       ctr_change_7d_pct numeric);

  delete from public.pginvoice_ads_gallery g
   where exists (select 1 from _gal s
                  where s.platform = g.platform
                    and s.external_account_id = g.external_account_id)
     and not exists (select 1 from _gal s
                      where s.platform = g.platform and s.ad_id = g.ad_id);

  insert into public.pginvoice_ads_gallery
    (platform, external_account_id, ad_id, account_name, campaign_id, campaign, adset_name,
     ad_name, headline, cta_type, object_type, video_id, status, preview_link,
     facebook_post_link, instagram_post_link, last_active, impressions, clicks, link_clicks,
     landing_page_views, leads, spend, ctr_pct, cost_per_lead, cpc, ctr_change_7d_pct,
     synced_at)
  select platform, external_account_id, ad_id, account_name, campaign_id, campaign,
         adset_name, ad_name, headline, cta_type, object_type, video_id, status,
         preview_link, facebook_post_link, instagram_post_link, last_active, impressions,
         clicks, link_clicks, landing_page_views, leads, spend, ctr_pct, cost_per_lead,
         cpc, ctr_change_7d_pct, now()
    from _gal
  on conflict (platform, ad_id) do update set
    external_account_id = excluded.external_account_id,
    account_name = excluded.account_name, campaign_id = excluded.campaign_id,
    campaign = excluded.campaign, adset_name = excluded.adset_name,
    ad_name = excluded.ad_name, headline = excluded.headline,
    cta_type = excluded.cta_type, object_type = excluded.object_type,
    video_id = excluded.video_id, status = excluded.status,
    preview_link = excluded.preview_link,
    facebook_post_link = excluded.facebook_post_link,
    instagram_post_link = excluded.instagram_post_link,
    last_active = excluded.last_active, impressions = excluded.impressions,
    clicks = excluded.clicks, link_clicks = excluded.link_clicks,
    landing_page_views = excluded.landing_page_views, leads = excluded.leads,
    spend = excluded.spend, ctr_pct = excluded.ctr_pct,
    cost_per_lead = excluded.cost_per_lead, cpc = excluded.cpc,
    ctr_change_7d_pct = excluded.ctr_change_7d_pct, synced_at = now();
  get diagnostics n_gal = row_count;

  -- 5. Say when, and how much, so "no spend" and "the sync is broken" stay distinguishable.
  insert into public.pginvoice_ads_sync_meta (source, last_synced_at, first_date, last_date, row_count, status, message)
  select 'ads_daily', now(), min(date), max(date), count(*)::int, 'ok',
         format('Automatic. Trailing %s-day window re-copied (the source restates recent days).', p_days)
    from public.pginvoice_ads_daily
  on conflict (source) do update set
    last_synced_at = excluded.last_synced_at, first_date = excluded.first_date,
    last_date = excluded.last_date, row_count = excluded.row_count,
    status = excluded.status, message = excluded.message;

  insert into public.pginvoice_ads_sync_meta (source, last_synced_at, first_date, last_date, row_count, status, message)
  select 'ads_creatives', now(), min(first_date), max(last_date), count(*)::int, 'ok',
         'Automatic. Every month the window touches is recomputed in full; delivering days only.'
    from public.pginvoice_ads_creatives
  on conflict (source) do update set
    last_synced_at = excluded.last_synced_at, first_date = excluded.first_date,
    last_date = excluded.last_date, row_count = excluded.row_count,
    status = excluded.status, message = excluded.message;

  insert into public.pginvoice_ads_sync_meta (source, last_synced_at, first_date, last_date, row_count, status, message)
  select 'meta_ad_gallery', now(), min(last_active), max(last_active), count(*)::int, 'ok',
         'Automatic. Rolling last-30-day window, one row per ad. Creative links read fresh, never stored.'
    from public.pginvoice_ads_gallery
  on conflict (source) do update set
    last_synced_at = excluded.last_synced_at, first_date = excluded.first_date,
    last_date = excluded.last_date, row_count = excluded.row_count,
    status = excluded.status, message = excluded.message;

  v_note := format('accounts %s, daily %s, creatives %s, gallery %s (window from %s)',
                   n_acc, n_daily, n_cre, n_gal, v_from);
  return v_note;

exception when others then
  -- The handler rolls back to the start of this block, so the mirror keeps the last good
  -- copy and only the failure is recorded. Note that pg_cron will still log the RUN as
  -- succeeded, so pginvoice_ads_sync_meta.status is the thing to watch, not the job log.
  -- Again, last_synced_at stays where it was: it must keep naming the last copy that
  -- actually landed, not the last attempt.
  update public.pginvoice_ads_sync_meta
     set status = 'error',
         message = left('Sync failed, mirror unchanged: ' || coalesce(sqlerrm, 'unknown error'), 500)
   where source in ('ads_daily','ads_creatives','meta_ad_gallery');
  return 'Sync failed, mirror unchanged: ' || coalesce(sqlerrm, 'unknown error');
end;
$fn$;

-- Nobody's browser calls this. It is for pg_cron (and a human in the SQL editor).
revoke all on function public.pginvoice_ads_sync(int) from public, anon, authenticated;

comment on function public.pginvoice_ads_sync(int) is
  'Re-copies a trailing window of the ads project''s `ads` schema into the pginvoice_ads_* mirror over dblink. Never appends: Meta and Google both restate recent days. Reads its connection string from the Vault secret `ads_db_url`.';

-- Every six hours, at minute 13. pg_cron schedules in UTC and has no CRON_TZ, so this is
-- UTC deliberately: a fixed local time would need re-pointing twice a year for Adelaide's
-- DST, and the exact hour does not matter here. Six-hourly rather than nightly because the
-- source restates continuously, so a re-copy is the cheap way to stay correct -- one run is
-- three remote aggregates and roughly 310 upserts.
select cron.schedule(
  'pginvoice-ads-sync',
  '13 */6 * * *',
  $$select public.pginvoice_ads_sync(35);$$
);
