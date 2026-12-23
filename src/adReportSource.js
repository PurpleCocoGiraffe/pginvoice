// Ad & Channel Reporting — where a report comes from.
//
// THIS FILE IS THE SWAP POINT. The module never talks to a database; it calls
// loadAdReport() and saveAdReport() and renders whatever comes back. Connecting
// the real ad database later is a change to this file and nothing else.
//
// Three sources, in priority order per client+month:
//
//   1. manual   — someone typed or corrected the figures in the app. Always wins:
//                 a human who has looked at the ad account outranks a feed.
//   2. mirror   — the ad figures mirrored into pginvoice's OWN project
//                 (pginvoice_ads_*, see adsMirrorSync.js). Live.
//   3. placeholder — the shipped sample month, so the module is explorable with
//                 nothing wired up. Always labelled as placeholder in the UI;
//                 it is never silently presented as real client data.
//
// Manual edits still persist to localStorage, which means they live in one browser. The
// mirror below is shared and in the database; a manual correction is not, yet. Moving them
// to a shared table changes only saveManualReport / loadManualReports below -- but note it
// would also need deciding what a correction MEANS against a feed that re-syncs nightly:
// whether it pins that month for good, or is superseded the next time the figures move.

import { AD_REPORT_MANUAL_KEY } from "./storageKeys.js";
import { fetchAdsAccounts, fetchAdsClientMonths, fetchAdsGallery, fetchAdsMonth, fetchAdsSyncMeta, isMissingAdsTables } from "./adsMirrorSync.js";
import { buildGalleryAds, buildMirrorReport, unmappedAccounts } from "./adsMirrorData.js";
import { normalizeReport, emptyReport } from "./adReportData.js";
import { PLACEHOLDER_REPORTS, PLACEHOLDER_CLIENTS } from "./adReportPlaceholder.js";

export const SOURCE_MANUAL = "manual";
export const SOURCE_EXTERNAL = "external";
export const SOURCE_PLACEHOLDER = "placeholder";

export const SOURCE_LABELS = {
  [SOURCE_MANUAL]: "Entered in Purple Giraffe",
  [SOURCE_EXTERNAL]: "Live ad data",
  [SOURCE_PLACEHOLDER]: "Placeholder data",
};

// ---- the mirror -------------------------------------------------------------
// The figures live in pginvoice's own project, in pginvoice_ads_* (migration
// 20261223_ads_performance.sql), filled from the separate ads project that Windsor syncs
// into. Reads go through the app's ordinary authenticated client, so the existing session
// and admin-tier RLS apply.
//
// This replaced a second browser client pointed at the ads project with its own anon key
// (VITE_ADS_SUPABASE_URL / VITE_ADS_SUPABASE_ANON_KEY). The objection that version of this
// file raised against itself turned out to be decisive: pginvoice's login does not
// authenticate against that project, so an anon key shipped in the bundle would have made
// every client's ad spend readable by anyone who viewed source. The mirror's tables refuse
// anon outright -- the SELECT grant is revoked, not merely filtered by a policy.
//
// The catalogue -- which accounts exist, which client each maps to, and which months hold
// figures -- is loaded once by loadAdsCatalogue() and cached, because knownClients() and
// knownMonths() are called synchronously while rendering.

let catalogue = { loaded: false, accounts: [], clientMonths: [], syncMeta: [], error: null, missing: false };

export function adsCatalogue() {
  return catalogue;
}

export async function loadAdsCatalogue() {
  try {
    const [accounts, clientMonths, syncMeta] = await Promise.all([
      fetchAdsAccounts(), fetchAdsClientMonths(), fetchAdsSyncMeta(),
    ]);
    catalogue = { loaded: true, accounts, clientMonths, syncMeta, error: null, missing: false };
  } catch (e) {
    // A migration that has not been applied is "not set up yet"; anything else is a failed
    // read. Reporting one as the other is how a transient failure gets mistaken for "no
    // data", which in this codebase has already cost real rows once.
    const missing = isMissingAdsTables(e);
    catalogue = {
      loaded: true, accounts: [], clientMonths: [], syncMeta: [],
      error: missing ? null : (e?.message || "Couldn't read the ad tables."),
      missing,
    };
  }
  return catalogue;
}

// Configured means: the tables are readable and at least one ad account is mapped to a
// client. An unmapped account is not a configured client -- its figures belong to nobody
// until someone says whose they are.
export function externalConfigured() {
  return catalogue.loaded && !catalogue.missing && catalogue.accounts.some((a) => a.client);
}

// When the mirror last took a copy. Shown as plain information rather than a warning:
// there is no recurring sync yet, so a staleness alarm would fire permanently and teach
// everyone to ignore it. It becomes a real check once the nightly job exists.
export function adsLastSynced() {
  const stamps = catalogue.syncMeta.map((r) => r.last_synced_at).filter(Boolean).sort();
  return stamps.length ? stamps[stamps.length - 1] : null;
}

export function unmappedAdAccounts() {
  return unmappedAccounts(catalogue.accounts);
}

// ---- running ads ------------------------------------------------------------
//
// The gallery is NOT part of the month report, and is loaded separately on purpose: its
// figures are a rolling last-30-day window, which matches no calendar month. Folding it
// into loadAdReport would put a 30-day number next to a monthly one under one heading.
//
// Meta only -- Google has no ad-level table at all and LinkedIn is not synced -- so a
// client with Google alone gets no cards rather than empty ones, and the module says why.
export async function loadRunningAds(client) {
  if (!client) return { ads: [], mode: "traffic", error: null, missing: false };
  if (!catalogue.loaded || catalogue.missing) {
    return { ads: [], mode: "traffic", error: null, missing: catalogue.missing };
  }
  try {
    const rows = await fetchAdsGallery(catalogue.accounts, client);
    return { ...buildGalleryAds(rows), error: null, missing: false };
  } catch (e) {
    // A read that failed must never look like "this client has no ads running".
    if (isMissingAdsTables(e)) return { ads: [], mode: "traffic", error: null, missing: true };
    return { ads: [], mode: "traffic", error: e?.message || "Couldn't read the running ads.", missing: false };
  }
}

async function loadExternal(client, month) {
  const { dailyRows, creativeRows, historyRows } = await fetchAdsMonth(catalogue.accounts, client, month);
  if (!dailyRows.length && !creativeRows.length) return null;
  return normalizeReport(
    { ...buildMirrorReport({ client, month, dailyRows, creativeRows, historyRows }), source: SOURCE_EXTERNAL },
    { client, month },
  );
}

// ---- manual entries ---------------------------------------------------------

export function loadManualReports() {
  try {
    const raw = window.localStorage.getItem(AD_REPORT_MANUAL_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    // A corrupt blob must not take the module down with it; the user can
    // re-enter the month, which is better than a white screen.
    return {};
  }
}

const keyFor = (client, month) => `${client}::${month}`;

export function saveManualReport(client, month, report) {
  const all = loadManualReports();
  all[keyFor(client, month)] = {
    ...report,
    client,
    month,
    source: SOURCE_MANUAL,
    updatedAt: new Date().toISOString(),
  };
  window.localStorage.setItem(AD_REPORT_MANUAL_KEY, JSON.stringify(all));
  return all[keyFor(client, month)];
}

export function clearManualReport(client, month) {
  const all = loadManualReports();
  delete all[keyFor(client, month)];
  window.localStorage.setItem(AD_REPORT_MANUAL_KEY, JSON.stringify(all));
}

// ---- the one entry point ----------------------------------------------------

export async function loadAdReport(client, month) {
  if (!client || !month) return { report: normalizeReport(emptyReport(client, month)), source: null, error: null };

  const manual = loadManualReports()[keyFor(client, month)];
  if (manual) {
    return { report: normalizeReport(manual, { client, month }), source: SOURCE_MANUAL, error: null };
  }

  if (externalConfigured()) {
    try {
      const external = await loadExternal(client, month);
      if (external) return { report: external, source: SOURCE_EXTERNAL, error: null };
    } catch (e) {
      // Fall through to the placeholder, but say so: a failed live load that
      // silently showed sample numbers would be the worst outcome here.
      return {
        report: normalizeReport(PLACEHOLDER_REPORTS[keyFor(client, month)] || emptyReport(client, month), { client, month }),
        source: SOURCE_PLACEHOLDER,
        error: e?.message || "Couldn't reach the ad database.",
      };
    }
  }

  const placeholder = PLACEHOLDER_REPORTS[keyFor(client, month)];
  return {
    report: normalizeReport(placeholder || emptyReport(client, month), { client, month }),
    source: placeholder ? SOURCE_PLACEHOLDER : null,
    error: null,
  };
}

// Clients and months the module can offer: whatever has been entered manually,
// plus the placeholder set. Once the external project is connected this should
// also list its clients.
export function knownClients() {
  const manual = Object.values(loadManualReports()).map((r) => r.client).filter(Boolean);
  const mirrored = catalogue.clientMonths.map((r) => r.client).filter(Boolean);
  // The placeholder client stays on the list alongside the real ones, always labelled as a
  // sample, so the module can still be shown and explored without opening a client's
  // actual figures.
  return [...new Set([...mirrored, ...manual, ...PLACEHOLDER_CLIENTS])].sort((a, b) => a.localeCompare(b));
}

export function knownMonths(client) {
  const manual = Object.values(loadManualReports()).filter((r) => r.client === client).map((r) => r.month);
  const placeholder = Object.values(PLACEHOLDER_REPORTS).filter((r) => r.client === client).map((r) => r.month);
  const mirrored = catalogue.clientMonths.filter((r) => r.client === client).map((r) => r.month_key);
  return [...new Set([...mirrored, ...manual, ...placeholder].filter(Boolean))].sort().reverse();
}

// What the mirror holds for a client-month, for the coverage line: a month the feed only
// partly covers must not be presented as a whole one.
export function mirroredMonth(client, month) {
  return catalogue.clientMonths.find((r) => r.client === client && r.month_key === month) || null;
}
