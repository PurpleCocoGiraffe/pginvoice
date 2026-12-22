// Where a Website Analytics month comes from, and the only place that decides.
//
// Priority, highest first:
//   1. A manual month someone typed or corrected -- a human who opened the GA4
//      property outranks a feed, exactly as in adReportSource.js.
//   2. The shipped placeholder, and ONLY for its own fictional client. A real
//      client with no data gets an honest empty state, never the sample
//      wearing their name.
//
// Not here yet: the live pull. GA4 and Search Console are separate Google APIs
// needing OAuth and a property id per client, and a pginvoice login does not
// authenticate against either -- so wiring it is `loadLive` below plus the
// decision about who may read which property, and nothing else in the module
// changes. A FAILED live read must say so rather than quietly showing the
// sample; that is why `error` is carried separately from `source`.
import { WEB_ANALYTICS_PLACEHOLDER, PLACEHOLDER_CLIENT, PLACEHOLDER_MONTH } from "./webAnalyticsPlaceholder.js";
import { WEB_ANALYTICS_MANUAL_KEY } from "./storageKeys.js";

export const WA_SOURCE_MANUAL = "manual";
export const WA_SOURCE_PLACEHOLDER = "placeholder";

export const WA_SOURCE_LABELS = {
  [WA_SOURCE_MANUAL]: "Entered by hand",
  [WA_SOURCE_PLACEHOLDER]: "Placeholder data",
};

export const DEFAULT_WA_CLIENT = PLACEHOLDER_CLIENT;
export const DEFAULT_WA_MONTH = PLACEHOLDER_MONTH;

export const isPlaceholderClient = (client) => client === PLACEHOLDER_CLIENT;

const keyFor = (client, month) => `${client}::${month}`;

export function loadManualReports() {
  try {
    const raw = window.localStorage.getItem(WEB_ANALYTICS_MANUAL_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    // A corrupt blob must not take the module down with it.
    return {};
  }
}

export function saveManualReport(client, month, report) {
  const all = loadManualReports();
  all[keyFor(client, month)] = { ...report, client, month, updatedAt: new Date().toISOString() };
  window.localStorage.setItem(WEB_ANALYTICS_MANUAL_KEY, JSON.stringify(all));
  return all[keyFor(client, month)];
}

export function clearManualReport(client, month) {
  const all = loadManualReports();
  delete all[keyFor(client, month)];
  window.localStorage.setItem(WEB_ANALYTICS_MANUAL_KEY, JSON.stringify(all));
}

/** The one entry point. { report, source, error } -- report null means nothing on file. */
export function loadWebAnalytics(client, month) {
  if (!client || !month) return { report: null, source: null, error: null };

  const manual = loadManualReports()[keyFor(client, month)];
  if (manual) return { report: manual, source: WA_SOURCE_MANUAL, error: null };

  if (client === PLACEHOLDER_CLIENT && month === PLACEHOLDER_MONTH) {
    return { report: WEB_ANALYTICS_PLACEHOLDER, source: WA_SOURCE_PLACEHOLDER, error: null };
  }
  return { report: null, source: null, error: null };
}

/** Clients with a month on file, the sample client included. */
export function webAnalyticsClients() {
  const names = new Set([PLACEHOLDER_CLIENT]);
  for (const entry of Object.values(loadManualReports())) if (entry?.client) names.add(entry.client);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** Months on file for a client, newest first. */
export function webAnalyticsMonthsFor(client) {
  const months = new Set();
  if (client === PLACEHOLDER_CLIENT) months.add(PLACEHOLDER_MONTH);
  for (const entry of Object.values(loadManualReports())) {
    if (entry?.client === client && entry?.month) months.add(entry.month);
  }
  return [...months].sort().reverse();
}
