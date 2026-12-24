// Ad Reporting — reading the mirrored ad tables out of pginvoice's own project.
//
// This is the I/O half; src/adsMirrorData.js is the pure half that shapes what comes back.
// Everything here goes through the app's ordinary authenticated client, so the existing
// session, RLS and admin-tier policies apply unchanged -- which is the whole reason the ad
// data is mirrored here rather than read from the ads project with a second anon key.
//
// The tables (supabase-migrations/20261223_ads_performance.sql):
//   pginvoice_ads_accounts    one row per ad account, with its manual mapping to a client
//   pginvoice_ads_daily       per campaign per day
//   pginvoice_ads_creatives   per ad per month
//   pginvoice_ads_sync_meta   when each source last synced, so "no spend" and "the sync is
//                             broken" can be told apart

import { supabase } from "./supabaseClient.js";
import { isLiveAccount } from "./adsMirrorData.js";

// How far back to read for the sparkline and the month-on-month deltas. Thirteen months
// covers "this month last year" and nothing more: the trend only draws a handful of months
// and an unbounded read grows forever.
const HISTORY_MONTHS = 13;

// PostgREST answers at most 1000 rows per request and says nothing about the ones it
// dropped. This project has already shipped that bug once (fetchClickupUserNames silently
// hid every name past the first page of a 49k-row table), so every read here pages.
const PAGE = 1000;

async function fetchAllRows(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
  }
}

// A migration that has not been applied yet reads as "not set up", which the module shows
// honestly, while any other error is a failed read. Conflating the two is how
// capacityStore.loadState once let a transient failure look like "nothing saved yet", and
// the caller then wrote a seed over real data.
export function isMissingAdsTables(error) {
  if (!error) return false;
  const code = error.code || "";
  const msg = `${error.message || ""} ${error.details || ""} ${error.hint || ""}`;
  if (code === "42P01") return true; // undefined_table
  return /pginvoice_ads_(accounts|daily|creatives|sync_meta|gallery)/.test(msg)
    && /does not exist|not find the table|schema cache/i.test(msg);
}

export async function fetchAdsAccounts() {
  const { data, error } = await supabase
    .from("pginvoice_ads_accounts")
    .select("platform, external_account_id, account_name, client, active")
    .order("account_name", { ascending: true });
  if (error) throw error;
  return data || [];
}

// Which client has figures in which month, from the view that derives it. One small read
// instead of every daily row, and it cannot disagree with those rows because it is computed
// from them.
export async function fetchAdsClientMonths() {
  const { data, error } = await supabase
    .from("pginvoice_ads_client_months")
    .select("client, month_key, first_date, last_date, days, spend")
    .order("month_key", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchAdsSyncMeta() {
  const { data, error } = await supabase
    .from("pginvoice_ads_sync_meta")
    .select("source, last_synced_at, first_date, last_date, row_count, status, message");
  if (error) throw error;
  return data || [];
}

// 'YYYY-MM' n months earlier, by plain integer arithmetic on the parts. No Date, so no
// chance of the month-boundary drift this codebase keeps a whole module (dateMath.js) to
// avoid.
export function monthMinus(monthKey, n) {
  const y = Number(monthKey.slice(0, 4));
  const m = Number(monthKey.slice(5, 7));
  const total = y * 12 + (m - 1) - n;
  const yy = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  return `${String(yy).padStart(4, "0")}-${String(mm).padStart(2, "0")}`;
}

const firstDayOf = (monthKey) => `${monthKey}-01`;
// The last day, without needing to know the month's length: everything before the 1st of
// the next month.
const firstDayAfter = (monthKey) => firstDayOf(monthMinus(monthKey, -1));

// Accounts belonging to one client. A client may run more than one, and an account whose
// mapping is still empty belongs to nobody -- never to whoever looks closest. A deactivated
// account is skipped: an offboarded or archived client is not reported on, even where the
// platform still shows the account running and PG still holds access to it.
export function accountsForClient(accounts, client) {
  return accounts.filter((a) => a.client && a.client === client && isLiveAccount(a));
}

// One client's month, plus the months before it for the trend. Returns raw rows; shaping
// them is adsMirrorData's job.
export async function fetchAdsMonth(accounts, client, month) {
  const mine = accountsForClient(accounts, client);
  if (!mine.length) return { dailyRows: [], creativeRows: [], historyRows: [], accounts: mine };

  const ids = [...new Set(mine.map((a) => a.external_account_id))];
  const pairs = new Set(mine.map((a) => `${a.platform}:${a.external_account_id}`));
  // An id is filtered server-side and the platform re-checked here: two platforms could in
  // principle issue the same account id, and that would quietly add one client's spend to
  // another's.
  const mineOnly = (rows) => rows.filter((r) => pairs.has(`${r.platform}:${r.external_account_id}`));

  const [daily, creatives] = await Promise.all([
    fetchAllRows(() => supabase
      .from("pginvoice_ads_daily")
      .select("platform, external_account_id, campaign_id, date, campaign, impressions, clicks, link_clicks, landing_page_views, spend, leads, conversion_value")
      .in("external_account_id", ids)
      .gte("date", firstDayOf(monthMinus(month, HISTORY_MONTHS - 1)))
      .lt("date", firstDayAfter(month))
      .order("date", { ascending: true })),
    fetchAllRows(() => supabase
      .from("pginvoice_ads_creatives")
      .select("platform, external_account_id, ad_id, month_key, ad_name, campaign_id, campaign, adset_name, first_date, last_date, impressions, clicks, link_clicks, spend, leads, conversion_value, facebook_url, landing_url")
      .in("external_account_id", ids)
      .eq("month_key", month)),
  ]);

  const all = mineOnly(daily);
  return {
    // The month itself, and everything before it as history. One read serves both so the
    // two cannot be fetched from different states of the table.
    dailyRows: all.filter((r) => r.date >= firstDayOf(month)),
    historyRows: all,
    creativeRows: mineOnly(creatives),
    accounts: mine,
  };
}

// Every month the mirror holds for a client, newest first, for the month picker.
export async function fetchAdsMonthsForClient(accounts, client) {
  const mine = accountsForClient(accounts, client);
  if (!mine.length) return [];
  const ids = [...new Set(mine.map((a) => a.external_account_id))];
  const pairs = new Set(mine.map((a) => `${a.platform}:${a.external_account_id}`));
  const rows = await fetchAllRows(() => supabase
    .from("pginvoice_ads_daily")
    .select("platform, external_account_id, date")
    .in("external_account_id", ids)
    .order("date", { ascending: false }));
  const months = new Set();
  for (const r of rows) {
    if (!pairs.has(`${r.platform}:${r.external_account_id}`)) continue;
    if (r.date) months.add(r.date.slice(0, 7));
  }
  return [...months].sort().reverse();
}

// Every Meta ad currently running for one client, with its last-30-day figures
// (pginvoice_ads_gallery, supabase-migrations/20261223b_ads_gallery.sql). Keyed by account
// and NOT by month on purpose: the window is a rolling 30 days, so there is no month to
// filter by, and the module labels it as such rather than implying it matches the month
// picker.
export async function fetchAdsGallery(accounts, client) {
  const mine = accountsForClient(accounts, client);
  if (!mine.length) return [];
  const ids = [...new Set(mine.map((a) => a.external_account_id))];
  // Lowercased on both sides. The source view returns 'Meta' capitalised while
  // pginvoice_ads_accounts stores 'meta', and an exact match on those drops every row
  // without an error -- the section just renders empty, which is exactly the kind of
  // silent miss this codebase keeps getting bitten by.
  const pairs = new Set(mine.map((a) => `${String(a.platform).toLowerCase()}:${a.external_account_id}`));
  const rows = await fetchAllRows(() => supabase
    .from("pginvoice_ads_gallery")
    .select("platform, external_account_id, ad_id, account_name, campaign_id, campaign, adset_name, ad_name, headline, primary_text, image_url, cta_type, status, preview_link, facebook_post_link, instagram_post_link, last_active, impressions, clicks, link_clicks, landing_page_views, leads, spend, ctr_pct, cost_per_lead, cpc, ctr_change_7d_pct, synced_at")
    .in("external_account_id", ids)
    .order("spend", { ascending: false, nullsFirst: false }));
  // Platform re-checked here for the same reason as fetchAdsMonth: two platforms could in
  // principle issue the same account id, and that would put one client's ads on another's
  // page.
  return rows.filter((r) => pairs.has(`${String(r.platform).toLowerCase()}:${r.external_account_id}`));
}
