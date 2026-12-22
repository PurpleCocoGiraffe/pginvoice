import { describe, it, expect } from "vitest";
import {
  buildAnalyticsView, fmtDuration, ratio, delta, points, eventsForMode, staleEvents, MODES,
} from "./webAnalyticsData.js";
import { WEB_ANALYTICS_PLACEHOLDER as P } from "./webAnalyticsPlaceholder.js";

const view = (mode = "lead_gen") => buildAnalyticsView(P, mode);
const pct = (v, dp = 1) => (v === null ? null : Number((v * 100).toFixed(dp)));

describe("the arithmetic helpers refuse to invent a figure", () => {
  it("a ratio with no denominator is null, not 0 and not Infinity", () => {
    expect(ratio(5, 0)).toBe(null);
    expect(ratio(5, null)).toBe(null);
    expect(ratio(null, 10)).toBe(null);
    expect(ratio(0, 10)).toBe(0);          // a real zero stays a zero
  });
  it("a delta against a missing or zero prior month is null", () => {
    expect(delta(10, 0)).toBe(null);
    expect(delta(10, undefined)).toBe(null);
    expect(delta(110, 100)).toBeCloseTo(0.1, 10);
  });
  it("points is a difference, not a growth rate", () => {
    expect(points(0.684, 0.652)).toBeCloseTo(0.032, 10);
    expect(points(0.1, null)).toBe(null);
  });
  it("durations read the way the cards print them", () => {
    expect(fmtDuration(60)).toBe("1m 00s");
    expect(fmtDuration(102)).toBe("1m 42s");
    expect(fmtDuration(48)).toBe("48s");
    expect(fmtDuration(null)).toBe("n/a");
  });
});

describe("buildAnalyticsView", () => {
  it("returns null for no report, so nothing can read as a month of zeroes", () => {
    expect(buildAnalyticsView(null)).toBe(null);
  });

  it("derives the headline stats the design states", () => {
    const v = view().headline;
    expect(v.users).toBe(4820);
    expect(v.sessions).toBe(6140);
    expect(pct(v.usersDelta, 0)).toBe(14);
    expect(pct(v.sessionsDelta, 0)).toBe(11);
    expect(pct(v.engagementRate)).toBe(68.4);
    expect(pct(v.engagementPoints)).toBe(3.2);
    expect(pct(v.keyRate, 2)).toBe(2.31);
    expect(v.keyEvents).toBe(142);
    expect(v.keyEventsChange).toBe(23);
    expect(pct(v.keyEventsDelta, 0)).toBe(19);   // the title chip
  });

  it("splits key events into real and spam without storing the rate", () => {
    const q = view().quality;
    expect(q.total).toBe(142);
    expect(q.spam).toBe(20);
    expect(q.real).toBe(122);
    expect(pct(q.realRate, 0)).toBe(86);
  });

  it("channel shares come from the sessions themselves, so legend and ring agree", () => {
    const v = view();
    expect(v.channelSessions).toBe(6140);
    expect(v.channelSessions).toBe(v.headline.sessions);
    const shares = v.channels.map((c) => c.share).reduce((a, b) => a + b, 0);
    expect(shares).toBeCloseTo(1, 10);
    expect(v.channels.map((c) => pct(c.share, 0))).toEqual([38, 28, 18, 11, 5]);
  });

  it("country share is of all users, not just the listed countries", () => {
    const v = view();
    // 3,890 of 4,820 is 80.7%; of the three rows alone it would read 84.3%.
    expect(pct(v.topCountry.share)).toBe(80.7);
    expect(v.topCountry.label).toBe("Australia");
  });

  it("device and visitor splits derive from their own counts", () => {
    const v = view();
    expect(v.devices.map((d) => pct(d.share, 0))).toEqual([64, 33, 3]);
    expect(v.topDevice.label).toBe("Mobile");
    expect(pct(v.visitors.newShare, 0)).toBe(74);
    expect(pct(v.visitors.returningShare, 0)).toBe(26);
  });

  it("search CTR and the brand split are computed, never stored", () => {
    const s = view().search;
    expect(pct(s.ctr)).toBe(4.8);
    expect(s.nonBrandClicks).toBe(1639);
    expect(pct(s.brandShare, 0)).toBe(32);
    expect(pct(s.nonBrandShare, 0)).toBe(68);
    expect(pct(s.brandShare + s.nonBrandShare, 0)).toBe(100);
    expect(pct(s.aiReferralsDelta, 0)).toBe(42);
  });

  it("the funnel carries step rates and ends on the same key events the hero counts", () => {
    const v = view();
    const last = v.funnel[v.funnel.length - 1];
    expect(last.count).toBe(v.headline.keyEvents);
    expect(v.funnel[0].fromPrev).toBe(null);          // nothing precedes the first step
    expect(pct(v.funnel[1].fromPrev)).toBe(47.1);
    expect(pct(v.funnel[3].fromTop)).toBe(2.3);
  });

  it("each event's share is of sessions, and the header's warning is the rows' own", () => {
    const v = view();
    expect(v.events.map((e) => pct(e.share, 2))).toEqual([1.04, 0.8, 0.47, 0]);
    expect(v.alerts).toEqual([{ key: "download_brochure", label: "PDF tag" }]);
    expect(v.events.find((e) => e.key === "download_brochure").stale).toBe(true);
    expect(v.events.find((e) => e.key === "generate_lead").stale).toBe(false);
  });

  it("a page's key rate comes from its own views and events", () => {
    const p = view().pages.find((x) => x.path === "/services/charters");
    expect(pct(p.keyRate)).toBe(3.8);
  });

  it("site health is a pass rate, not a stored percentage", () => {
    expect(pct(view().siteHealth.cwvPassRate, 2)).toBe(99.98);
  });
});

describe("the two modes cannot disagree", () => {
  it("each mode counts only its own events", () => {
    const lead = view("lead_gen");
    expect(lead.hasMode).toBe(true);
    expect(lead.events).toHaveLength(4);
    expect(lead.headline.keyEvents).toBe(142);
  });

  it("a mode with no events says so rather than drawing zeroes", () => {
    const store = view("store");
    expect(store.hasMode).toBe(false);
    expect(store.headline.keyEvents).toBe(null);
    expect(store.headline.keyRate).toBe(null);
    expect(store.funnel).toEqual([]);
    expect(store.events).toEqual([]);
    // Site-wide figures are property-level and do not change with the mode.
    expect(store.headline.sessions).toBe(6140);
  });

  it("MoM compares a mode against the same mode", () => {
    const report = {
      totals: { sessions: 100 },
      prior: { sessions: 100, events: [{ key: "a", mode: "store", count: 10 }, { key: "b", mode: "lead_gen", count: 90 }] },
      events: [{ key: "a", mode: "store", count: 20 }],
    };
    // 20 against the store's own 10, not against last month's 100 of everything.
    expect(buildAnalyticsView(report, "store").headline.keyEventsChange).toBe(10);
  });

  it("every mode in MODES is a real key, and events default to lead gen", () => {
    expect(MODES.map((m) => m.key)).toEqual(["lead_gen", "store"]);
    expect(eventsForMode([{ key: "x" }], "lead_gen")).toHaveLength(1);
    expect(staleEvents([{ recent48h: 0 }, { recent48h: 3 }, {}])).toHaveLength(1);
  });
});

// The sample month is the one month shipped in the bundle, so it is the one
// most likely to drift as the module is edited. These pin it against itself.
describe("the placeholder month agrees with itself", () => {
  it("the daily chart adds up to the month's stated sessions", () => {
    expect(P.daily.reduce((a, d) => a + d.sessions, 0)).toBe(P.totals.sessions);
    expect(P.daily.reduce((a, d) => a + d.priorSessions, 0)).toBe(P.prior.sessions);
  });

  it("the daily series covers December day for day, in order", () => {
    expect(P.daily).toHaveLength(31);
    expect(P.daily[0].date).toBe("2026-12-01");
    expect(P.daily[30].date).toBe("2026-12-31");
    const dates = P.daily.map((d) => d.date);
    expect([...dates].sort()).toEqual(dates);
  });

  it("every annotation lands on a day the chart actually draws", () => {
    const dates = new Set(P.daily.map((d) => d.date));
    for (const a of P.annotations) expect(dates.has(a.date)).toBe(true);
  });

  it("the grouped event tiles add up to the headline total", () => {
    const grouped = P.events.filter((e) => e.group).reduce((a, e) => a + e.count, 0);
    expect(grouped).toBe(view().headline.keyEvents);
  });

  it("no event reports more spam than it reports events", () => {
    for (const e of P.events) expect(e.spam ?? 0).toBeLessThanOrEqual(e.count);
  });

  it("brand clicks never exceed total clicks, and clicks never exceed impressions", () => {
    expect(P.search.brandClicks).toBeLessThanOrEqual(P.search.clicks);
    expect(P.search.clicks).toBeLessThanOrEqual(P.search.impressions);
  });

  it("the funnel only ever narrows", () => {
    const counts = P.funnels.lead_gen.map((s) => s.count);
    for (let i = 1; i < counts.length; i += 1) expect(counts[i]).toBeLessThanOrEqual(counts[i - 1]);
  });

  it("new and returning users add up to the user count", () => {
    expect(P.totals.newUsers + P.totals.returningUsers).toBe(P.totals.users);
  });

  it("the listed countries never claim more users than the property had", () => {
    expect(P.countries.reduce((a, c) => a + c.users, 0)).toBeLessThanOrEqual(P.totals.users);
  });

  it("device sessions add up to the month's sessions", () => {
    expect(P.devices.reduce((a, d) => a + d.sessions, 0)).toBe(P.totals.sessions);
  });

  it("the signal sentence leaves its figure to be filled in, not written twice", () => {
    expect(P.signal).toContain("{keyEventsDelta}");
    expect(P.signal).not.toMatch(/\d+%/);
  });
});
