// Ad & Channel Reporting — the pure layer.
//
// Everything here is a plain function over plain data: no Supabase, no React,
// no formatting of anything the caller didn't ask for. The module (AdReporting.jsx)
// renders what these return, and adReportSource.js decides where the raw report
// comes from (placeholder, a manual edit, or the external ads database later).
//
// The one design decision worth stating: THE PLATFORM TABS DERIVE, THEY DO NOT
// STORE. The mockup this came from carried four hand-written copies of every
// headline figure (one per tab), which is four chances for "All Platforms" to
// stop equalling google + meta + linkedin the first time one campaign changes.
// Here a report holds campaigns and ads; every headline number on every tab is
// computed from whichever campaigns the tab covers, so the tabs cannot disagree.

export const PLATFORMS = [
  { key: "google", label: "Google Ads", short: "Google" },
  { key: "meta", label: "Meta Ads", short: "Meta" },
  { key: "linkedin", label: "LinkedIn Ads", short: "LinkedIn" },
];

export const PLATFORM_LABELS = PLATFORMS.reduce((acc, p) => { acc[p.key] = p.label; return acc; }, {});

// Tab keys: "all" plus one per platform. Only platforms the month actually has
// spend on are offered -- an empty LinkedIn tab is noise, not information.
export const ALL_PLATFORMS = "all";

export const CAMPAIGN_STATES = [
  { key: "scaling", label: "Scaling", tone: "ok" },
  { key: "steady", label: "Steady", tone: "muted" },
  { key: "review", label: "Review", tone: "warn" },
  { key: "paused", label: "Paused", tone: "muted" },
];

export const AD_STATES = [
  { key: "active", label: "Active", tone: "ok" },
  { key: "refresh", label: "Needs refresh", tone: "warn" },
  { key: "paused", label: "Paused", tone: "muted" },
];

export const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,%\s,]/g, ""));
  return Number.isFinite(n) ? n : null;
};

const sum = (rows, pick) => {
  let total = null;
  rows.forEach((r) => {
    const v = num(pick(r));
    if (v === null) return;
    total = (total ?? 0) + v;
  });
  return total;
};

// A ratio is only meaningful when both sides are real and the denominator is
// non-zero. Returning null (rather than 0 or Infinity) is what lets the UI
// print an honest "n/a" instead of a confident wrong number.
export const ratio = (top, bottom) => {
  const t = num(top); const b = num(bottom);
  if (t === null || b === null || b === 0) return null;
  return t / b;
};

export const round1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
export const round2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);

// ---- shape -----------------------------------------------------------------
// A report is one client × one month. Campaigns are the unit of truth: ads hang
// off a campaign, and every total is a roll-up of campaigns.
//
//   {
//     client: "Harbour & Pine", month: "2026-12",
//     currency: "AUD",
//     campaigns: [{ id, name, platform, spend, revenue, leads, impressions, clicks, state, note }],
//     ads: [{ id, campaignId, platform, format, headline, body, url, cta, imageUrl,
//             impressions, clicks, leads, spend, revenue, state }],
//     notes: [{ id, title, body }],          // internal consultant notes
//     targets: { cpa, ctr, roas, budget },   // optional; budget is the month's
//                                            // planned spend, for the pacing chip
//     history: [{ month, spend, revenue, leads }],  // earlier months, for deltas + sparkline
//     coverage: { firstDate, lastDate, days, monthDays } | null,  // which days the month
//                     // actually holds; null when the source cannot say. A feed that
//                     // started mid-month must not read as a whole month.
//     source, updatedAt, updatedBy
//   }

export function emptyReport(client, month) {
  return {
    client: client || null,
    month: month || null,
    currency: "AUD",
    campaigns: [],
    ads: [],
    notes: [],
    targets: {},
    history: [],
    coverage: null,
    source: null,
    updatedAt: null,
    updatedBy: null,
  };
}

// Coerce whatever a source hands us into the shape above. Anything missing
// becomes null/[] rather than 0 -- "we don't have this" and "this is zero" are
// different facts, and only one of them should print as a number.
export function normalizeReport(raw, { client, month } = {}) {
  const base = emptyReport(client ?? raw?.client, month ?? raw?.month);
  if (!raw || typeof raw !== "object") return base;
  const campaigns = Array.isArray(raw.campaigns) ? raw.campaigns.map(normalizeCampaign).filter(Boolean) : [];
  const campaignIds = new Set(campaigns.map((c) => c.id));
  return {
    ...base,
    currency: raw.currency || base.currency,
    campaigns,
    // An ad pointing at a campaign that no longer exists would vanish from every
    // platform tab but still inflate "N live", so it is re-homed to no campaign
    // rather than silently dropped.
    ads: (Array.isArray(raw.ads) ? raw.ads : []).map(normalizeAd).filter(Boolean)
      .map((a) => (a.campaignId && !campaignIds.has(a.campaignId) ? { ...a, campaignId: null } : a)),
    notes: (Array.isArray(raw.notes) ? raw.notes : []).filter((n) => n && (n.title || n.body))
      .map((n, i) => ({ id: n.id || `note-${i}`, title: n.title || "", body: n.body || "" })),
    targets: {
      cpa: num(raw.targets?.cpa),
      ctr: num(raw.targets?.ctr),
      roas: num(raw.targets?.roas),
      // The month's planned spend. Optional: with no budget there is no
      // pacing to report, and the chip is left off rather than guessed at.
      budget: num(raw.targets?.budget),
    },
    history: (Array.isArray(raw.history) ? raw.history : [])
      .filter((h) => h && h.month)
      .map((h) => ({ month: h.month, spend: num(h.spend), revenue: num(h.revenue), leads: num(h.leads) }))
      .sort((a, b) => (a.month < b.month ? -1 : 1)),
    coverage: normalizeCoverage(raw.coverage),
    source: raw.source || null,
    updatedAt: raw.updatedAt || null,
    updatedBy: raw.updatedBy || null,
  };
}

// Coverage is only meaningful with both ends and a month length. A partial month is one
// holding fewer days than the month has -- computed, never stored, so it cannot disagree
// with the dates beside it.
function normalizeCoverage(c) {
  if (!c) return null;
  const days = num(c.days);
  const monthDays = num(c.monthDays);
  if (!c.firstDate || !c.lastDate || days === null || monthDays === null) return null;
  return {
    firstDate: c.firstDate,
    lastDate: c.lastDate,
    days,
    monthDays,
    partial: days < monthDays,
  };
}

let seq = 0;
export const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(seq += 1).toString(36)}`;

function normalizeCampaign(c) {
  if (!c || (!c.name && !c.id)) return null;
  return {
    id: c.id || newId("camp"),
    name: c.name || "Untitled campaign",
    platform: PLATFORM_LABELS[c.platform] ? c.platform : "google",
    spend: num(c.spend),
    revenue: num(c.revenue),
    leads: num(c.leads),
    impressions: num(c.impressions),
    clicks: num(c.clicks),
    state: CAMPAIGN_STATES.some((s) => s.key === c.state) ? c.state : "steady",
    note: c.note || "",
  };
}

function normalizeAd(a) {
  if (!a || (!a.headline && !a.id)) return null;
  return {
    id: a.id || newId("ad"),
    campaignId: a.campaignId || null,
    platform: PLATFORM_LABELS[a.platform] ? a.platform : "google",
    format: a.format || "",
    headline: a.headline || "",
    body: a.body || "",
    url: a.url || "",
    cta: a.cta || "",
    imageUrl: a.imageUrl || "",
    impressions: num(a.impressions),
    clicks: num(a.clicks),
    leads: num(a.leads),
    spend: num(a.spend),
    revenue: num(a.revenue),
    state: AD_STATES.some((s) => s.key === a.state) ? a.state : "active",
  };
}

// ---- derivation ------------------------------------------------------------

export function campaignMetrics(c) {
  return {
    ...c,
    roas: round2(ratio(c.revenue, c.spend)),
    cpa: round2(ratio(c.spend, c.leads)),
    ctr: ratio(c.clicks, c.impressions),
  };
}

// Which tabs to offer: "All platforms" only when more than one platform has a
// campaign, and a platform tab only when that platform is actually running.
export function platformTabsFor(report) {
  const live = PLATFORMS.filter((p) => report.campaigns.some((c) => c.platform === p.key));
  if (live.length === 0) return [];
  const tabs = live.map((p) => ({ key: p.key, label: p.label }));
  return live.length > 1 ? [{ key: ALL_PLATFORMS, label: "All Platforms" }, ...tabs] : tabs;
}

export function deriveTotals(campaigns) {
  const spend = sum(campaigns, (c) => c.spend);
  const revenue = sum(campaigns, (c) => c.revenue);
  const leads = sum(campaigns, (c) => c.leads);
  const impressions = sum(campaigns, (c) => c.impressions);
  const clicks = sum(campaigns, (c) => c.clicks);
  return {
    spend, revenue, leads, impressions, clicks,
    roas: round2(ratio(revenue, spend)),
    cpa: round2(ratio(spend, leads)),
    ctr: ratio(clicks, impressions),
    conversionRate: ratio(leads, clicks),
  };
}

// Share of spend, for the allocation ring. On "all" it splits by platform; on a
// single platform it splits by that platform's campaigns, which is the question
// you actually have once you're inside one channel.
export function spendSplit(report, platform) {
  const rows = platform === ALL_PLATFORMS
    ? PLATFORMS.map((p) => ({
        key: p.key,
        label: p.label,
        spend: sum(report.campaigns.filter((c) => c.platform === p.key), (c) => c.spend),
      }))
    : report.campaigns.filter((c) => c.platform === platform)
        .map((c) => ({ key: c.id, label: c.name, spend: c.spend }));
  const present = rows.filter((r) => r.spend !== null && r.spend > 0);
  const total = present.reduce((a, r) => a + r.spend, 0);
  return present
    .map((r) => ({ ...r, share: total ? r.spend / total : null }))
    .sort((a, b) => b.spend - a.spend);
}

// Best ad by ROAS, falling back to lowest cost per lead when nobody reports
// revenue -- a lead-gen client has no revenue figure and still has a best ad.
export function topAd(ads) {
  const scored = ads.map((a) => ({
    ...a,
    roas: round2(ratio(a.revenue, a.spend)),
    cpa: round2(ratio(a.spend, a.leads)),
    ctr: ratio(a.clicks, a.impressions),
  }));
  const byRoas = scored.filter((a) => a.roas !== null);
  if (byRoas.length) return byRoas.sort((a, b) => b.roas - a.roas)[0];
  const byCpa = scored.filter((a) => a.cpa !== null);
  if (byCpa.length) return byCpa.sort((a, b) => a.cpa - b.cpa)[0];
  return scored[0] || null;
}

export function funnelFor(totals) {
  return [
    { key: "impressions", label: "Impressions", value: totals.impressions, rate: null },
    { key: "clicks", label: "Clicks", value: totals.clicks, rate: totals.ctr },
    { key: "leads", label: "Qualified leads", value: totals.leads, rate: totals.conversionRate },
  ];
}

// Month-on-month movement. Returns null (not 0) when there's nothing to compare
// against, so a client's first month doesn't claim a flat trend it can't know.
export function deltaVsPrevious(report, platform, totals) {
  // History is whole-month and platform-blind, so a platform tab can only honestly
  // compare when the month has a single platform in the first place.
  if (platform !== ALL_PLATFORMS && platformTabsFor(report).length > 1) return null;
  const prev = report.history.filter((h) => h.month < report.month).slice(-1)[0];
  if (!prev) return null;
  const prevRoas = ratio(prev.revenue, prev.spend);
  const out = { month: prev.month };
  if (prevRoas !== null && totals.roas !== null && prevRoas !== 0) out.roasPct = (totals.roas - prevRoas) / prevRoas;
  const prevCpa = ratio(prev.spend, prev.leads);
  if (prevCpa !== null && totals.cpa !== null && prevCpa !== 0) out.cpaPct = (totals.cpa - prevCpa) / prevCpa;
  if (prev.spend !== null && totals.spend !== null && prev.spend !== 0) out.spendPct = (totals.spend - prev.spend) / prev.spend;
  return Object.keys(out).length > 1 ? out : null;
}

export function roasSparkline(report, totals) {
  const pts = report.history
    .filter((h) => h.month <= report.month)
    .map((h) => ratio(h.revenue, h.spend));
  const own = totals.roas;
  const last = report.history.filter((h) => h.month === report.month).length > 0;
  const series = last ? pts : [...pts, own];
  return series.filter((v) => v !== null).length >= 2 ? series : null;
}

// The months behind roasSparkline's points: same order, same rule, index for
// index (nulls included), so the trend can name its own ends without the
// component redoing the filtering and drifting out of step with it.
export function roasSparklineMonths(report) {
  const months = report.history.filter((h) => h.month <= report.month).map((h) => h.month);
  const last = report.history.filter((h) => h.month === report.month).length > 0;
  return last ? months : [...months, report.month];
}

// The whole view for one tab, in one call -- so the component does no maths.
export function buildAdView(report, platform) {
  const tab = platform || ALL_PLATFORMS;
  const campaigns = (tab === ALL_PLATFORMS ? report.campaigns : report.campaigns.filter((c) => c.platform === tab))
    .map(campaignMetrics)
    .sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1));
  const campaignIds = new Set(campaigns.map((c) => c.id));
  const ads = report.ads.filter((a) => (tab === ALL_PLATFORMS ? true : a.platform === tab))
    // An ad whose campaign is filtered out of this tab shouldn't appear in it.
    .filter((a) => !a.campaignId || campaignIds.has(a.campaignId));
  const totals = deriveTotals(campaigns);
  return {
    platform: tab,
    campaigns,
    ads,
    totals,
    split: spendSplit(report, tab),
    funnel: funnelFor(totals),
    top: topAd(ads),
    delta: deltaVsPrevious(report, tab, totals),
    sparkline: roasSparkline(report, totals),
    sparklineMonths: roasSparkline(report, totals) ? roasSparklineMonths(report) : null,
    targets: report.targets || {},
    accountCount: new Set(campaigns.map((c) => c.platform)).size,
    isEmpty: campaigns.length === 0 && ads.length === 0,
  };
}

// ---- tone ------------------------------------------------------------------
// Against a target: a figure you want HIGH (ROAS, CTR) is good at or above it,
// one you want LOW (CPA) is good at or below. No target means no colour -- we
// don't invent a judgement the client never agreed to.
export function toneAgainstTarget(value, target, { lowerIsBetter = false } = {}) {
  if (value === null || value === undefined || target === null || target === undefined) return null;
  const good = lowerIsBetter ? value <= target : value >= target;
  if (good) return "ok";
  const miss = lowerIsBetter ? (value - target) / target : (target - value) / target;
  return miss > 0.15 ? "over" : "warn";
}

export const TONE_COLORS = {
  ok: "var(--status-ok)",
  warn: "var(--status-warn)",
  over: "var(--status-over)",
  muted: "var(--fg-tertiary)",
};

// ---- formatting ------------------------------------------------------------
// These live in m3Format.js, shared with Client Goals so the two modules cannot
// print the same figure two different ways. Re-exported here, so this module's
// own callers and tests see no change.
export { NA, fmtMoney, fmtMoney2, fmtNum, fmtPct, fmtSignedPct, fmtHours, monthLabel } from "./m3Format.js";
import { NA, monthLabel } from "./m3Format.js";

// A ROAS multiple -- ad-specific, so it stays here.
export const fmtX = (v) => (v === null || v === undefined ? NA : `${v.toFixed(1)}x`);

// Months to offer in the picker: every month the client has a report or history
// for, plus the current month, newest first.
export function monthOptionsFor(months, currentMonth) {
  const set = new Set((months || []).filter(Boolean));
  if (currentMonth) set.add(currentMonth);
  return [...set].sort().reverse();
}
