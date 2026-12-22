// Website Analytics — every figure on the page, derived from one month's base facts.
//
// THE RULE THIS FILE EXISTS FOR, the same one adReportData.js and
// clientGoalsData.js follow: a report holds only what a platform actually
// reports (GA4 session/user/event counts, Search Console clicks and
// impressions). Every rate, share, split, delta and total on the page is
// computed here, so the same figure cannot appear twice with two values. The
// mockup this came from hand-wrote all of them and already disagreed with
// itself: its channel shares add to 100% but its per-channel sessions add to
// 6,090 against a stated 6,140, and its funnel's last step is the same 142 key
// events the hero counts, written out twice.
//
// Nulls: a figure we were not given is null and prints "n/a", never 0. A ratio
// whose denominator is missing or zero is null, never 0 and never Infinity --
// a month with no sessions has no engagement rate, it does not have a 0% one.
import { NA } from "./m3Format.js";

// The two ways a property converts. The segmented control picks one, and every
// key-event figure on the page is computed from the events tagged with it --
// so the tabs cannot disagree, in the same way Ad Reporting's platform tabs
// cannot. A property with no events of a mode has nothing to show for it,
// which is said out loud rather than drawn as zeroes.
export const MODES = [
  { key: "lead_gen", label: "Lead Gen" },
  { key: "store", label: "Store" },
];
export const DEFAULT_MODE = "lead_gen";

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const sum = (list, pick) => {
  let total = null;
  for (const item of list || []) {
    const v = num(pick(item));
    if (v === null) continue;
    total = (total ?? 0) + v;
  }
  return total;
};
// A share/rate with no denominator is unknown, not zero.
export const ratio = (top, bottom) => {
  const a = num(top); const b = num(bottom);
  if (a === null || b === null || b === 0) return null;
  return a / b;
};
// Month on month, as a proportion: (now - before) / before.
export const delta = (now, before) => {
  const a = num(now); const b = num(before);
  if (a === null || b === null || b === 0) return null;
  return (a - b) / b;
};
// A difference in percentage points, for two rates. Kept apart from `delta`
// on purpose: "engagement rose 3.2 points" and "engagement rose 4.9%" are
// different claims, and the card says which it means.
export const points = (now, before) => {
  const a = num(now); const b = num(before);
  if (a === null || b === null) return null;
  return a - b;
};

// "1m 00s" / "48s". Seconds are always two digits once there are minutes, so a
// column of times lines up.
export function fmtDuration(seconds) {
  const s = num(seconds);
  if (s === null) return NA;
  const whole = Math.round(s);
  const m = Math.floor(whole / 60);
  const rest = whole % 60;
  return m > 0 ? `${m}m ${String(rest).padStart(2, "0")}s` : `${rest}s`;
}

// Share of a list, each row carrying its own portion of the total. The total is
// summed from the rows themselves rather than taken from a stated figure, so a
// legend's percentages always add up to what the ring draws.
//
// `against` overrides that for a list which is only the top few of something
// bigger: the countries shown are the top three, and Australia is 80.7% of ALL
// users, not 84.3% of the three that fit on the card. Getting this wrong is
// quiet -- the figure stays plausible and is simply too high.
function withShares(rows, pick, against) {
  const listed = sum(rows, pick);
  const total = against === undefined ? listed : num(against);
  return {
    listed,
    total,
    rows: (rows || []).map((r) => ({ ...r, value: num(pick(r)), share: ratio(pick(r), total) })),
  };
}

export const eventsForMode = (events, mode) => (events || []).filter((e) => (e.mode || DEFAULT_MODE) === mode);

// An event nobody has fired recently. The header's warning chip and the row's
// own badge are this same list read twice, not two separate judgements -- the
// mockup had a "PDF tag · 0 in 48h" chip at the top and a "0 in 48h" badge on
// download_brochure further down, with nothing tying them together.
export const staleEvents = (events) => (events || []).filter((e) => num(e.recent48h) === 0);

/**
 * Everything the page draws, for one report and one mode.
 * Returns null for no report at all, so a caller cannot mistake "nothing
 * loaded" for "a month of zeroes".
 */
export function buildAnalyticsView(report, mode = DEFAULT_MODE) {
  if (!report) return null;
  const t = report.totals || {};
  const prior = report.prior || {};

  const sessions = num(t.sessions);
  const users = num(t.users);
  const engaged = num(t.engagedSessions);

  const modeEvents = eventsForMode(report.events, mode);
  const keyEvents = sum(modeEvents, (e) => e.count);
  const spam = sum(modeEvents, (e) => e.spam);
  const real = keyEvents === null ? null : keyEvents - (spam ?? 0);

  // Prior-month key events are counted the same way, from the same mode, so the
  // MoM figure compares like with like instead of this mode against every mode.
  const priorEvents = eventsForMode(prior.events, mode);
  const priorKeyEvents = priorEvents.length ? sum(priorEvents, (e) => e.count) : num(prior.keyEvents);

  const engagementRate = ratio(engaged, sessions);
  const priorEngagementRate = ratio(prior.engagedSessions, prior.sessions);
  const keyRate = ratio(keyEvents, sessions);
  const priorKeyRate = ratio(priorKeyEvents, prior.sessions);

  const channels = withShares(report.channels, (c) => c.sessions);
  const devices = withShares(report.devices, (d) => d.sessions);
  // Top countries only, so the share is of every user the property had.
  const countries = withShares(report.countries, (c) => c.users, users);

  const newUsers = num(t.newUsers);
  const returningUsers = num(t.returningUsers);
  const visitorTotal = newUsers === null && returningUsers === null ? null : (newUsers ?? 0) + (returningUsers ?? 0);

  const s = report.search || {};
  const clicks = num(s.clicks);
  const brandClicks = num(s.brandClicks);
  const nonBrandClicks = clicks === null || brandClicks === null ? null : clicks - brandClicks;

  // Funnel: each step also carries how many of the previous step reached it, and
  // how many of the first did. Neither is stored -- a stored step rate is one
  // more thing free to disagree with the counts printed beside it.
  const rawFunnel = (report.funnels || {})[mode] || [];
  const funnelTop = rawFunnel.length ? num(rawFunnel[0].count) : null;
  const funnel = rawFunnel.map((step, i) => ({
    ...step,
    count: num(step.count),
    fromPrev: i === 0 ? null : ratio(step.count, rawFunnel[i - 1].count),
    fromTop: i === 0 ? null : ratio(step.count, funnelTop),
  }));

  const events = modeEvents.map((e) => ({
    ...e,
    count: num(e.count),
    share: ratio(e.count, sessions),
    stale: num(e.recent48h) === 0,
  }));

  const pages = (report.pages || []).map((p) => ({
    ...p,
    views: num(p.views),
    keyEvents: num(p.keyEvents),
    keyRate: ratio(p.keyEvents, p.views),
  }));

  const stale = staleEvents(modeEvents);

  return {
    client: report.client || null,
    month: report.month || null,
    mode,
    modeLabel: MODES.find((m) => m.key === mode)?.label || mode,
    hasMode: modeEvents.length > 0,

    headline: {
      users, sessions,
      usersDelta: delta(users, prior.users),
      sessionsDelta: delta(sessions, prior.sessions),
      engagementRate,
      engagementPoints: points(engagementRate, priorEngagementRate),
      keyRate,
      keyRatePoints: points(keyRate, priorKeyRate),
      keyEvents,
      keyEventsDelta: delta(keyEvents, priorKeyEvents),
      keyEventsChange: keyEvents === null || priorKeyEvents === null ? null : keyEvents - priorKeyEvents,
    },

    quality: {
      total: keyEvents, real, spam,
      realRate: ratio(real, keyEvents),
    },

    channels: channels.rows,
    channelSessions: channels.total,
    devices: devices.rows,
    topDevice: devices.rows.slice().sort((a, b) => (b.share ?? -1) - (a.share ?? -1))[0] || null,
    countries: countries.rows,
    countriesListedUsers: countries.listed,
    topCountry: countries.rows.slice().sort((a, b) => (b.share ?? -1) - (a.share ?? -1))[0] || null,
    visitors: {
      newUsers, returningUsers,
      newShare: ratio(newUsers, visitorTotal),
      returningShare: ratio(returningUsers, visitorTotal),
    },

    search: {
      clicks,
      impressions: num(s.impressions),
      ctr: ratio(clicks, s.impressions),
      brandClicks, nonBrandClicks,
      brandShare: ratio(brandClicks, clicks),
      nonBrandShare: ratio(nonBrandClicks, clicks),
      avgPosition: num(s.avgPosition),
      aiReferrals: num(s.aiReferrals),
      aiReferralsDelta: delta(s.aiReferrals, s.priorAiReferrals),
    },

    siteHealth: { cwvPassRate: ratio(report.siteHealth?.cwvPass, report.siteHealth?.cwvTotal) },

    funnel,
    events,
    pages,
    daily: (report.daily || []).map((d) => ({ ...d, sessions: num(d.sessions), priorSessions: num(d.priorSessions) })),
    annotations: report.annotations || [],
    // What the header warns about: the same stale events the rows badge.
    alerts: stale.map((e) => ({ key: e.key, label: e.shortName || e.name })),
    signal: report.signal || null,
  };
}
