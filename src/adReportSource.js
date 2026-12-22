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
//   2. external — the ads Supabase project (a DIFFERENT account from pginvoice's
//                 own). Not connected yet; see adsClient() below.
//   3. placeholder — the shipped sample month, so the module is explorable with
//                 nothing wired up. Always labelled as placeholder in the UI;
//                 it is never silently presented as real client data.
//
// Manual edits currently persist to localStorage, which means they live in one
// browser. That is deliberate for now: writing them to the shared pginvoice
// database needs a migration and an RLS policy, and the table shape should be
// settled against the real ad data first. `supabase-migrations/.../ad_reporting`
// is not written yet for that reason -- when it is, only saveManualReport /
// loadManualReports below change.

import { createClient } from "@supabase/supabase-js";
import { AD_REPORT_MANUAL_KEY } from "./storageKeys.js";
import { normalizeReport, emptyReport } from "./adReportData.js";
import { PLACEHOLDER_REPORTS, PLACEHOLDER_CLIENTS } from "./adReportPlaceholder.js";

export const SOURCE_MANUAL = "manual";
export const SOURCE_EXTERNAL = "external";
export const SOURCE_PLACEHOLDER = "placeholder";

export const SOURCE_LABELS = {
  [SOURCE_MANUAL]: "Entered in Purple Giraffe",
  [SOURCE_EXTERNAL]: "Live ad database",
  [SOURCE_PLACEHOLDER]: "Placeholder data",
};

// ---- the external ads project ----------------------------------------------
// A second Supabase project, under a different account, holding the real
// platform data. Configured by env so no key is hardcoded and the module simply
// stays in placeholder mode until someone sets them:
//
//   VITE_ADS_SUPABASE_URL=https://<ref>.supabase.co
//   VITE_ADS_SUPABASE_ANON_KEY=<publishable key>
//
// Two things to settle before switching it on, neither of which can be guessed
// from here: (1) that project's RLS has to decide who may read which client's
// rows -- pginvoice's own login does not authenticate against it, so an anon
// key alone would expose every client's ad spend to anyone with the bundle;
// (2) its table and column names, which fillExternal() below maps to our shape.
let adsClientCache;
export function adsClient() {
  if (adsClientCache !== undefined) return adsClientCache;
  const url = import.meta.env?.VITE_ADS_SUPABASE_URL;
  const key = import.meta.env?.VITE_ADS_SUPABASE_ANON_KEY;
  adsClientCache = url && key ? createClient(url, key) : null;
  return adsClientCache;
}

export function externalConfigured() {
  return !!adsClient();
}

// Map the external project's rows onto our report shape. Written as one function
// on purpose: when the real schema is known, this is the only thing to rewrite.
async function loadExternal(client, month) {
  const db = adsClient();
  if (!db) return null;
  const [campaigns, ads] = await Promise.all([
    db.from("ad_campaigns").select("*").eq("client", client).eq("month", month),
    db.from("ad_creatives").select("*").eq("client", client).eq("month", month),
  ]);
  if (campaigns.error) throw campaigns.error;
  if (ads.error) throw ads.error;
  if (!campaigns.data?.length && !ads.data?.length) return null;
  return normalizeReport({
    client, month,
    campaigns: campaigns.data || [],
    ads: ads.data || [],
    source: SOURCE_EXTERNAL,
  }, { client, month });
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
  return [...new Set([...manual, ...PLACEHOLDER_CLIENTS])].sort((a, b) => a.localeCompare(b));
}

export function knownMonths(client) {
  const manual = Object.values(loadManualReports()).filter((r) => r.client === client).map((r) => r.month);
  const placeholder = Object.values(PLACEHOLDER_REPORTS).filter((r) => r.client === client).map((r) => r.month);
  return [...new Set([...manual, ...placeholder].filter(Boolean))].sort().reverse();
}
