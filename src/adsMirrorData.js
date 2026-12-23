// Ad Reporting — turning the mirrored ad tables into one client's month.
//
// Pure: plain functions over plain rows, no Supabase and no React, so the mapping is
// testable on its own (adsMirrorData.test.js). adsMirrorSync.js does the fetching and
// adReportSource.js decides when to call it.
//
// WHAT THIS IS FOR. pginvoice_ads_daily is per campaign per DAY and
// pginvoice_ads_creatives is per ad per month; Ad Reporting reports one client's month.
// The roll-up lives here, on the way out, which is the only direction that works: days
// roll up to a month, a month never unrolls into days. It also means a part-month stays
// describable -- see coverageOf below.
//
// NOTHING IS DERIVED TWICE. This produces campaigns and ads and nothing else; every
// headline figure, ratio and platform tab in the module is computed from those by
// adReportData.js. So the mirror cannot disagree with the page, and the page cannot
// disagree with itself.

// 'YYYY-MM-DD' -> 'YYYY-MM' by slicing the string, never by constructing a Date. The
// project has been bitten by this exact conversion before: a date read as UTC and printed
// in Adelaide lands in the previous month for anything near midnight. The source column is
// a Postgres `date` with no time or zone at all, so slicing is both correct and the only
// thing that cannot drift.
export const monthOf = (d) => (typeof d === "string" && d.length >= 7 ? d.slice(0, 7) : null);

// Days in a 'YYYY-MM'. Day 0 of the next month is the last day of this one; built from
// local parts, so no UTC boundary is involved.
export function daysInMonth(monthKey) {
  if (typeof monthKey !== "string" || !/^\d{4}-\d{2}$/.test(monthKey)) return null;
  const y = Number(monthKey.slice(0, 4));
  const m = Number(monthKey.slice(5, 7));
  if (!y || !m || m < 1 || m > 12) return null;
  return new Date(y, m, 0).getDate();
}

// Null-preserving sum, matching adReportData's own: a field no row reported stays null
// ("not tracked"), while a field some rows reported sums the ones that did. Sidewood's
// Meta account reports no leads at all, and 0 leads would be a different claim.
export function sumBy(rows, pick) {
  let total = null;
  for (const r of rows) {
    const v = pick(r);
    if (v === null || v === undefined || v === "") continue;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) continue;
    total = (total === null ? 0 : total) + n;
  }
  return total;
}

const round2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);

// A campaign id has to be unique across the whole report, not just within one account: a
// client can run more than one ad account, and two accounts can both have a campaign id of
// their own numbering. Platform and account are part of the identity.
export const campaignKey = (r) => `${r.platform}:${r.external_account_id}:${r.campaign_id ?? ""}`;

// Which days the month actually holds. The feed started on 16 December 2026, so December
// is seven days long; reporting it as "December" with no qualification would overstate a
// client's month by two thirds. partial is derived by adReportData.normalizeCoverage from
// days vs monthDays, so it cannot contradict the dates.
export function coverageOf(dailyRows, monthKey) {
  const dates = dailyRows.map((r) => r.date).filter(Boolean).sort();
  if (!dates.length) return null;
  const monthDays = daysInMonth(monthKey);
  if (monthDays === null) return null;
  return {
    firstDate: dates[0],
    lastDate: dates[dates.length - 1],
    days: new Set(dates).size,
    monthDays,
  };
}

// Roll the day rows up to one row per campaign.
export function campaignsFrom(dailyRows) {
  const groups = new Map();
  for (const r of dailyRows) {
    const key = campaignKey(r);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.entries()].map(([id, rows]) => ({
    id,
    // The campaign name can in principle change mid-month (a rename upstream); the latest
    // day's is the one to show, not an arbitrary one.
    name: rows.reduce((acc, r) => (r.date >= acc.date ? r : acc), rows[0]).campaign || "Untitled campaign",
    platform: rows[0].platform,
    spend: round2(sumBy(rows, (r) => r.spend)),
    revenue: sumBy(rows, (r) => r.conversion_value),
    leads: sumBy(rows, (r) => r.leads),
    impressions: sumBy(rows, (r) => r.impressions),
    clicks: sumBy(rows, (r) => r.clicks),
    // The feed carries no campaign status, so every campaign takes the neutral "Steady".
    // CAMPAIGN_STATES has no "unknown" and inventing Scaling or Review from the numbers
    // would be a judgement dressed up as data. Someone can correct it by hand.
    state: "steady",
    note: "",
  })).sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1));
}

// Map the per-ad rows onto the module's ad shape.
//
// Two honest gaps, both the feed's and neither worth papering over: it carries no ad COPY
// (no headline or body text, only the ad's name) and no creative IMAGE. So `headline` is
// the ad's name, `body` is empty, and `imageUrl` is empty -- which AdReporting already
// handles by rendering no placeholder rectangle, because a row of grey boxes reads as a
// broken page.
export function adsFrom(creativeRows, coverage) {
  return creativeRows.map((r) => ({
    id: `${r.platform}:${r.external_account_id}:${r.ad_id}`,
    campaignId: `${r.platform}:${r.external_account_id}:${r.campaign_id ?? ""}`,
    platform: r.platform,
    format: r.adset_name || "",
    headline: r.ad_name || "Untitled ad",
    body: "",
    url: r.landing_url || r.facebook_url || "",
    cta: "",
    imageUrl: "",
    impressions: sumBy([r], (x) => x.impressions),
    clicks: sumBy([r], (x) => x.clicks),
    leads: sumBy([r], (x) => x.leads),
    spend: round2(sumBy([r], (x) => x.spend)),
    revenue: sumBy([r], (x) => x.conversion_value),
    // Derived from DELIVERY, not from a status field -- the feed has none. An ad whose
    // last delivering day is before the last day the month covers stopped at some point,
    // which is what "paused" says here. It is the one status claim the data supports.
    state: coverage && r.last_date && r.last_date < coverage.lastDate ? "paused" : "active",
  })).sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1));
}

// Earlier months of the same client, for the deltas and the sparkline. Only months BEFORE
// the one being viewed: adReportData treats history as the past, and including the current
// month would have the hero compare the month with itself.
export function historyFrom(historyRows, monthKey) {
  const byMonth = new Map();
  for (const r of historyRows) {
    const mk = monthOf(r.date);
    if (!mk || mk >= monthKey) continue;
    if (!byMonth.has(mk)) byMonth.set(mk, []);
    byMonth.get(mk).push(r);
  }
  return [...byMonth.entries()]
    .map(([month, rows]) => ({
      month,
      spend: round2(sumBy(rows, (r) => r.spend)),
      revenue: sumBy(rows, (r) => r.conversion_value),
      leads: sumBy(rows, (r) => r.leads),
    }))
    .sort((a, b) => (a.month < b.month ? -1 : 1));
}

// One client's month, in the shape adReportSource hands to normalizeReport.
export function buildMirrorReport({ client, month, dailyRows = [], creativeRows = [], historyRows = [] }) {
  const coverage = coverageOf(dailyRows, month);
  return {
    client,
    month,
    currency: "AUD",
    campaigns: campaignsFrom(dailyRows),
    ads: adsFrom(creativeRows, coverage),
    notes: [],
    // No targets in the mirror: a CPA or ROAS target is someone's commitment to a client,
    // not something an ad platform reports. Left empty so the module shows figures without
    // colour rather than grading them against a number nobody set.
    targets: {},
    history: historyFrom(historyRows, month),
    coverage,
  };
}

// An account switched off: its roster client is offboarded or archived, so PG is not
// reporting on it even where the ad platform still has it running and PG still holds access.
// Set when the account is deactivated; a row with no `active` column at all counts as on.
export const isLiveAccount = (a) => a && a.active !== false;

// The clients the mirror can offer: only live accounts actually mapped to a roster client.
// An unmapped account is deliberately absent rather than listed under its ad-account name,
// which would put a name that is not a client into the client picker.
export function mappedClients(accounts = []) {
  const names = accounts.filter(isLiveAccount).map((a) => a.client).filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

// Accounts with no roster client, for the "not mapped" notice. Ad spend attributed to the
// wrong client is silent and ends up in a client report, so these stay visible and
// unguessed -- but a deactivated account is a decision already taken, not an open question,
// so it does not nag.
export function unmappedAccounts(accounts = []) {
  return accounts.filter((a) => !a.client && isLiveAccount(a));
}

export function monthsFrom(rows = []) {
  const months = new Set();
  for (const r of rows) {
    const mk = monthOf(r.date) || r.month_key;
    if (mk) months.add(mk);
  }
  return [...months].sort().reverse();
}

// ---------------------------------------------------------------------------
// Running ads gallery (pginvoice_ads_gallery)
//
// A THIRD GRAIN, deliberately: pginvoice_ads_daily is per campaign per day and
// pginvoice_ads_creatives is per ad per month, while this is per ad, carrying the
// CURRENT creative and a rolling LAST-30-DAY metric window. That window aligns with no
// calendar month, so these figures are never folded into a month's: doing so would
// silently restate the month. The gallery says "last 30 days" on its face instead.
//
// Meta only. Google exists at campaign level alone (no ad-level table at all) and
// LinkedIn is not synced, so there are no cards for them rather than empty ones.
// ---------------------------------------------------------------------------

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

// Meta's call_to_action_type as a button label. An unknown type is title-cased from its
// own token rather than dropped or shown raw: Meta adds these over time, and
// "BOOK_TRAVEL" on a card reads as a bug where "Book now" reads as an ad.
export const CTA_LABELS = {
  SEE_DETAILS: "See details",
  GET_QUOTE: "Get quote",
  LEARN_MORE: "Learn more",
  BOOK_TRAVEL: "Book now",
  CONTACT_US: "Contact us",
  SHOP_NOW: "Shop now",
  SIGN_UP: "Sign up",
  SUBSCRIBE: "Subscribe",
  DOWNLOAD: "Download",
  APPLY_NOW: "Apply now",
  MESSAGE_PAGE: "Send message",
  WHATSAPP_MESSAGE: "WhatsApp",
  CALL_NOW: "Call now",
};

export function ctaLabel(type) {
  if (!type) return null;
  if (CTA_LABELS[type]) return CTA_LABELS[type];
  const words = String(type).toLowerCase().split(/[_\s]+/).filter(Boolean);
  if (!words.length) return null;
  return words[0][0].toUpperCase() + words[0].slice(1) + (words.length > 1 ? " " + words.slice(1).join(" ") : "");
}

// Where "View ad" goes. The preview link is the one that shows the ad as it runs,
// including ads that never became a public post; the two post permalinks are fallbacks in
// that order. Null when the ad can't be viewed at all -- the button is then not rendered,
// rather than rendered dead.
//
// NOTE the preview token ROTATES: 68 of the 93 backfilled ads already carry two distinct
// preview links across a week at source. Whatever is read must be the latest day's, which
// is what the source view already gives (one row per ad).
export function galleryAdLink(row) {
  return row?.preview_link || row?.instagram_post_link || row?.facebook_post_link || null;
}

// Which pair of figures the grid leads with, decided ACROSS the set rather than per card,
// so every card in a client's grid carries the same two columns and they can be compared
// down the column. A client with no lead campaigns anywhere (Sidewood: leads null on all
// 24 ads) gets CTR and landing page views; everyone else gets leads and cost per lead.
// Per card, a missing figure still prints "n/a" -- the mode does not flip for one ad.
export function galleryMetricMode(rows = []) {
  const any = rows.some((r) => r && r.leads !== null && r.leads !== undefined && Number(r.leads) > 0);
  return any ? "leads" : "traffic";
}

// Meta reports a conversion-less account's spend-per-lead as nothing at all, so a card
// with leads but no cost_per_lead derives it rather than printing n/a. Guarded both ways:
// a zero or missing denominator is null, never 0 and never Infinity.
export function costPerLeadOf(row) {
  if (row?.cost_per_lead !== null && row?.cost_per_lead !== undefined) return num(row.cost_per_lead);
  const spend = num(row?.spend);
  const leads = num(row?.leads);
  if (spend === null || !leads) return null;
  return Math.round((spend / leads) * 100) / 100;
}

// "Needs refresh" fires only on a real, measured collapse in CTR. It is NULL for every ad
// today -- the feed began 16 Dec 2026, so there are not yet 14 days to compare -- and a
// null must never be talked into a verdict by substituting some other figure. No data is
// not bad news.
export const NEEDS_REFRESH_PCT = -30;
export function needsRefresh(row) {
  const d = num(row?.ctr_change_7d_pct);
  return d !== null && d <= NEEDS_REFRESH_PCT;
}

// One card per ad, biggest spender first -- the order someone reviewing ad performance
// actually wants, and stable (ad_id breaks a tie) so the grid doesn't reshuffle between
// loads. Every creative field stays nullable: an ad with no headline or no button renders
// without that element, never with invented copy.
export function buildGalleryAds(rows = []) {
  const mode = galleryMetricMode(rows);
  const ads = rows.filter(Boolean).map((r) => ({
    id: `${r.platform}:${r.ad_id}`,
    adId: r.ad_id,
    platform: r.platform,
    accountId: r.external_account_id,
    accountName: r.account_name || null,
    campaign: r.campaign || null,
    adset: r.adset_name || null,
    name: r.ad_name || null,
    headline: r.headline || null,
    body: r.primary_text || null,
    // Null while the sync is manual: an expiring CDN link copied by hand 404s within the
    // week, and a grid of broken images reads worse than a grid with none.
    imageUrl: r.image_url || null,
    cta: ctaLabel(r.cta_type),
    link: galleryAdLink(r),
    lastActive: r.last_active || null,
    impressions: num(r.impressions),
    clicks: num(r.clicks),
    linkClicks: num(r.link_clicks),
    landingPageViews: num(r.landing_page_views),
    leads: num(r.leads),
    spend: num(r.spend),
    ctrPct: num(r.ctr_pct),
    costPerLead: costPerLeadOf(r),
    cpc: num(r.cpc),
    ctrChange7d: num(r.ctr_change_7d_pct),
    needsRefresh: needsRefresh(r),
  }));
  ads.sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1) || String(a.adId).localeCompare(String(b.adId)));
  return { ads, mode };
}
