-- Meta "Running ads" gallery: one row per ad, mirrored from the ads project's
-- ads.v_ad_gallery (project goloobpgpobkxzczcjip, schema `ads`).
--
-- WHY A THIRD TABLE RATHER THAN MORE COLUMNS ON pginvoice_ads_creatives:
-- the grains differ and mixing them would corrupt the month figures.
--   pginvoice_ads_daily     - per campaign per DAY   (rolls up to a month)
--   pginvoice_ads_creatives - per ad per MONTH       (that month's own figures)
--   pginvoice_ads_gallery   - per ad, CURRENT creative + a rolling LAST-30-DAY window
-- The gallery's impressions/spend/leads are a 30-day window that does not line up
-- with any calendar month, so writing them onto a month row would silently restate
-- that month. The creative itself (headline, image, links) is a property of the ad,
-- not of a month, so it belongs here once rather than repeated per month.
--
-- WHY MIRRORED AND NOT READ DIRECTLY: the browser ships an anon key, so a second
-- client against the ads project would make ad spend readable by anyone who views
-- source. The `ads` schema is deliberately not exposed through the Data API and must
-- stay that way; this table is how the figures reach the app.
create table if not exists public.pginvoice_ads_gallery (
  platform            text not null,
  external_account_id text not null,
  ad_id               text not null,
  account_name        text,
  campaign_id         text,
  campaign            text,
  adset_name          text,
  ad_name             text,
  -- Creative. Any of these may be null (video/post ads carry no headline or button);
  -- the UI hides the element rather than printing a placeholder.
  headline            text,
  primary_text        text,
  image_url           text,
  thumbnail_url       text,
  carousel_urls       text[],
  cta_type            text,
  object_type         text,
  video_id            text,
  status              text,
  -- Links that VIEW THE AD (never the landing page). The preview cannot be embedded:
  -- Facebook blocks iframing it, so the UI opens it in a new tab.
  preview_link        text,
  facebook_post_link  text,
  instagram_post_link text,
  last_active         date,
  -- Rolling last 30 days, as the source view computes them.
  impressions         numeric,
  clicks              numeric,
  link_clicks         numeric,
  landing_page_views  numeric,
  leads               numeric,
  spend               numeric,
  ctr_pct             numeric,
  cost_per_lead       numeric,
  cpc                 numeric,
  ctr_change_7d_pct   numeric,
  -- When this row was last copied from the source. "No spend" and "the sync is
  -- stale" are different claims and the module says which.
  synced_at           timestamptz not null default now(),
  primary key (platform, ad_id)
);

create index if not exists pginvoice_ads_gallery_account_idx
  on public.pginvoice_ads_gallery (external_account_id);

alter table public.pginvoice_ads_gallery enable row level security;

-- Admin tier only, like the module and the rest of the mirror; and SELECT is REVOKED
-- from anon rather than merely filtered, so the key in the bundle cannot read it.
drop policy if exists pginvoice_ads_gallery_admin on public.pginvoice_ads_gallery;
create policy pginvoice_ads_gallery_admin on public.pginvoice_ads_gallery
  for all to authenticated using (pg_is_admin_tier()) with check (pg_is_admin_tier());

revoke all on public.pginvoice_ads_gallery from anon;

comment on table public.pginvoice_ads_gallery is
  'Per Meta ad: the CURRENT creative plus a rolling LAST-30-DAY metric window. A '
  'third grain on purpose -- pginvoice_ads_daily is per campaign per DAY and '
  'pginvoice_ads_creatives is per ad per MONTH. The window here aligns with no '
  'calendar month, so these figures must NEVER be written onto a month row: doing '
  'so would silently restate that month.';

-- Meta reports action counts as floats ("262.0"), so these are numeric, not bigint.
comment on column public.pginvoice_ads_gallery.landing_page_views is
  'Numeric, not bigint: Meta reports action counts as floats, same reason leads is numeric.';

-- DELIBERATELY NOT POPULATED BY THE MANUAL BACKFILL (Kelly, 23 Dec 2026: links only).
-- image_url / thumbnail_url / carousel_urls are TEMPORARY Meta CDN links that expire
-- in about 4-5 days and are refreshed nightly at the source. The ongoing sync is still
-- manual, so a hand-copied URL would 404 within the week and the gallery would look
-- broken rather than empty -- and the source's own rule is to read them fresh, never to
-- cache them. The columns stay for when the automated sync lands. Until then the cards
-- are copy + stats + a link out, and the preview link is how you see the creative.
comment on column public.pginvoice_ads_gallery.image_url is
  'Expiring Meta CDN link. Left null while the sync is manual -- read fresh, never cached.';

-- ctr_change_7d_pct is null for every ad today: the feed began 16 Dec 2026, so there
-- are not yet 14 days to compare. The "Needs refresh" pill therefore cannot fire, and
-- must not be faked from anything else.
comment on column public.pginvoice_ads_gallery.ctr_change_7d_pct is
  'CTR last 7 days vs the 7 before. Null until the feed has 14 days of history.';

-- platform is stored LOWERCASE here, matching pginvoice_ads_accounts / _daily / _creatives.
-- The source view ads.v_ad_gallery returns it capitalised ('Meta'); copying that verbatim
-- breaks the join to pginvoice_ads_accounts, and the module then renders an empty section
-- with no error at all. fetchAdsGallery also lowercases both sides as a second guard.
