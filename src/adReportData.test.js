import { describe, it, expect } from "vitest";
import {
  ALL_PLATFORMS, normalizeReport, buildAdView, deriveTotals, spendSplit, topAd,
  platformTabsFor, deltaVsPrevious, toneAgainstTarget, monthLabel, monthOptionsFor,
  campaignMetrics, ratio, fmtX, fmtPct, fmtMoney, fmtSignedPct, num, roasSparklineMonths,
} from "./adReportData.js";
import { PLACEHOLDER_REPORTS } from "./adReportPlaceholder.js";

const camp = (over = {}) => ({
  id: over.id || "c1", name: over.name || "Campaign", platform: over.platform || "google",
  spend: 100, revenue: 400, leads: 4, impressions: 1000, clicks: 50, state: "steady", note: "", ...over,
});

const reportOf = (campaigns, extra = {}) => normalizeReport({ client: "C", month: "2026-12", campaigns, ...extra }, { client: "C", month: "2026-12" });

describe("normalizeReport", () => {
  it("keeps missing figures as null, never 0 — 'not reported' is not 'zero'", () => {
    const r = reportOf([camp({ revenue: undefined, leads: "" })]);
    expect(r.campaigns[0].revenue).toBeNull();
    expect(r.campaigns[0].leads).toBeNull();
    expect(r.campaigns[0].spend).toBe(100);
  });

  it("strips $ and commas off pasted figures", () => {
    const r = reportOf([camp({ spend: "$1,120", impressions: "24,800" })]);
    expect(r.campaigns[0].spend).toBe(1120);
    expect(r.campaigns[0].impressions).toBe(24800);
  });

  it("re-homes an ad whose campaign no longer exists instead of dropping it", () => {
    const r = normalizeReport({
      campaigns: [camp({ id: "live" })],
      ads: [{ id: "a1", headline: "Orphan", campaignId: "deleted" }],
    }, { client: "C", month: "2026-12" });
    expect(r.ads).toHaveLength(1);
    expect(r.ads[0].campaignId).toBeNull();
  });

  it("survives junk without throwing", () => {
    expect(normalizeReport(null, { client: "C", month: "2026-12" }).campaigns).toEqual([]);
    expect(normalizeReport({ campaigns: "nope", ads: 7 }).ads).toEqual([]);
  });
});

describe("derived totals", () => {
  it("rolls campaigns up and derives the ratios", () => {
    const t = deriveTotals([camp({ id: "a" }), camp({ id: "b", spend: 300, revenue: 600, leads: 6, impressions: 3000, clicks: 50 })]);
    expect(t.spend).toBe(400);
    expect(t.revenue).toBe(1000);
    expect(t.roas).toBe(2.5);
    expect(t.cpa).toBe(40);
    expect(t.ctr).toBeCloseTo(100 / 4000);
  });

  it("returns null, not Infinity or 0, when a denominator is missing or zero", () => {
    const t = deriveTotals([camp({ spend: 0, leads: null, impressions: null })]);
    expect(t.roas).toBeNull();
    expect(t.cpa).toBeNull();
    expect(t.ctr).toBeNull();
    expect(ratio(5, 0)).toBeNull();
  });

  it("ignores a campaign's missing field rather than treating it as 0", () => {
    const t = deriveTotals([camp({ revenue: null }), camp({ id: "b", revenue: 200 })]);
    expect(t.revenue).toBe(200);
  });
});

// The whole reason the tabs derive instead of storing their own copies.
describe("platform tabs", () => {
  const report = reportOf([
    camp({ id: "g1", platform: "google", spend: 1000, revenue: 4000, leads: 10 }),
    camp({ id: "m1", platform: "meta", spend: 500, revenue: 1500, leads: 5 }),
  ]);

  it("makes each platform tab sum to the all-platforms tab", () => {
    const all = buildAdView(report, ALL_PLATFORMS).totals;
    const google = buildAdView(report, "google").totals;
    const meta = buildAdView(report, "meta").totals;
    expect(google.spend + meta.spend).toBe(all.spend);
    expect(google.revenue + meta.revenue).toBe(all.revenue);
    expect(google.leads + meta.leads).toBe(all.leads);
  });

  it("offers a tab only for platforms that actually ran", () => {
    expect(platformTabsFor(report).map((t) => t.key)).toEqual([ALL_PLATFORMS, "google", "meta"]);
  });

  it("drops the all-platforms tab when only one platform ran", () => {
    const single = reportOf([camp({ platform: "meta" })]);
    expect(platformTabsFor(single).map((t) => t.key)).toEqual(["meta"]);
  });

  it("offers no tabs at all for an empty month", () => {
    expect(platformTabsFor(reportOf([]))).toEqual([]);
  });

  it("keeps an ad out of a tab whose campaigns it doesn't belong to", () => {
    const r = normalizeReport({
      campaigns: [camp({ id: "g1", platform: "google" }), camp({ id: "m1", platform: "meta" })],
      ads: [{ id: "a1", headline: "G", platform: "google", campaignId: "g1" },
            { id: "a2", headline: "M", platform: "meta", campaignId: "m1" }],
    }, { client: "C", month: "2026-12" });
    expect(buildAdView(r, "google").ads.map((a) => a.id)).toEqual(["a1"]);
  });
});

describe("spend split", () => {
  it("splits by platform on the all tab and by campaign inside one platform", () => {
    const r = reportOf([
      camp({ id: "g1", platform: "google", spend: 750 }),
      camp({ id: "g2", platform: "google", spend: 250, name: "Second" }),
      camp({ id: "m1", platform: "meta", spend: 3000 }),
    ]);
    const byPlatform = spendSplit(r, ALL_PLATFORMS);
    // Biggest spender first, and the google slice is the sum of its two campaigns.
    expect(byPlatform.map((s) => s.key)).toEqual(["meta", "google"]);
    expect(byPlatform[0].share).toBeCloseTo(0.75);
    expect(byPlatform[1].spend).toBe(1000);
    const byCampaign = spendSplit(r, "google");
    expect(byCampaign.map((s) => s.key)).toEqual(["g1", "g2"]);
    expect(byCampaign[0].share).toBeCloseTo(0.75);
  });

  it("leaves out platforms with no spend rather than drawing a 0% slice", () => {
    expect(spendSplit(reportOf([camp({ spend: null })]), ALL_PLATFORMS)).toEqual([]);
  });
});

describe("top ad", () => {
  const ad = (over) => ({ id: "x", headline: "h", platform: "google", spend: 100, revenue: 200, leads: 2, impressions: 100, clicks: 10, ...over });

  it("picks the best ROAS", () => {
    expect(topAd([ad({ id: "a", revenue: 200 }), ad({ id: "b", revenue: 900 })]).id).toBe("b");
  });

  it("falls back to the cheapest lead when nobody reports revenue (lead-gen clients)", () => {
    const best = topAd([ad({ id: "a", revenue: null, leads: 2 }), ad({ id: "b", revenue: null, leads: 10 })]);
    expect(best.id).toBe("b");
  });

  it("returns null for no ads at all", () => {
    expect(topAd([])).toBeNull();
  });
});

describe("month-on-month delta", () => {
  const withHistory = reportOf([camp({ spend: 100, revenue: 400 })], {
    history: [{ month: "2026-11", spend: 100, revenue: 200 }],
  });

  it("compares against the previous month", () => {
    const totals = deriveTotals([camp({ spend: 100, revenue: 400 })]);
    const d = deltaVsPrevious(withHistory, ALL_PLATFORMS, totals);
    expect(d.month).toBe("2026-11");
    expect(d.roasPct).toBeCloseTo(1); // 2.0x -> 4.0x
  });

  it("returns null with no earlier month rather than implying a flat trend", () => {
    const totals = deriveTotals([camp()]);
    expect(deltaVsPrevious(reportOf([camp()]), ALL_PLATFORMS, totals)).toBeNull();
  });

  it("refuses a per-platform comparison when history is whole-month", () => {
    const multi = reportOf([camp({ id: "g", platform: "google" }), camp({ id: "m", platform: "meta" })], {
      history: [{ month: "2026-11", spend: 100, revenue: 200 }],
    });
    expect(deltaVsPrevious(multi, "google", deriveTotals([camp()]))).toBeNull();
  });
});

describe("tone against target", () => {
  it("reads high-is-good and low-is-good the right way round", () => {
    expect(toneAgainstTarget(5, 4)).toBe("ok");            // ROAS above target
    expect(toneAgainstTarget(50, 65, { lowerIsBetter: true })).toBe("ok"); // CPA under target
    expect(toneAgainstTarget(110, 65, { lowerIsBetter: true })).toBe("over");
    expect(toneAgainstTarget(3.8, 4)).toBe("warn");        // a near miss is amber, not red
  });

  it("gives no colour without a target — we don't invent a judgement", () => {
    expect(toneAgainstTarget(5, null)).toBeNull();
    expect(toneAgainstTarget(null, 4)).toBeNull();
  });
});

describe("formatting", () => {
  it("prints n/a for null, never 0", () => {
    expect(fmtX(null)).toBe("n/a");
    expect(fmtPct(null)).toBe("n/a");
    expect(fmtMoney(null)).toBe("n/a");
    expect(fmtX(0)).toBe("0.0x");
  });

  it("signs a delta", () => {
    expect(fmtSignedPct(0.18)).toBe("+18%");
    expect(fmtSignedPct(-0.12)).toBe("−12%");
  });

  it("labels a month without the UTC off-by-one that bit this codebase before", () => {
    expect(monthLabel("2026-01")).toBe("January 2026");
    expect(monthLabel("2026-12")).toBe("December 2026");
    expect(monthLabel(null)).toBe("n/a");
  });

  it("lists months newest first and includes the current one", () => {
    expect(monthOptionsFor(["2026-10", "2026-12"], "2027-01")).toEqual(["2027-01", "2026-12", "2026-10"]);
  });

  it("parses pasted numbers", () => {
    expect(num("$1,120")).toBe(1120);
    expect(num("")).toBeNull();
    expect(num("nonsense")).toBeNull();
  });
});

describe("the shipped placeholder month", () => {
  const raw = PLACEHOLDER_REPORTS["Harbour & Pine (sample)::2026-12"];
  const report = normalizeReport(raw, { client: raw.client, month: raw.month });

  it("is internally consistent — headlines roll up from its own campaign rows", () => {
    const view = buildAdView(report, ALL_PLATFORMS);
    expect(view.totals.spend).toBe(3460);
    expect(view.totals.leads).toBe(59);
    expect(view.totals.revenue).toBe(14772);
    expect(view.totals.roas).toBe(4.27);
  });

  it("hotlinks no third-party creative images", () => {
    expect(report.ads.every((a) => !a.imageUrl)).toBe(true);
  });

  it("has every ad pointing at a campaign that exists", () => {
    const ids = new Set(report.campaigns.map((c) => c.id));
    expect(report.ads.every((a) => ids.has(a.campaignId))).toBe(true);
  });
});

describe("campaignMetrics", () => {
  it("adds the derived figures without touching the reported ones", () => {
    const c = campaignMetrics(camp({ spend: 200, revenue: 500, leads: 4, clicks: 40, impressions: 2000 }));
    expect(c.spend).toBe(200);
    expect(c.roas).toBe(2.5);
    expect(c.cpa).toBe(50);
    expect(c.ctr).toBe(0.02);
  });
});

// The trend's axis names its own ends from sparklineMonths. If that array ever
// stops lining up index-for-index with sparkline's points, the chart keeps
// drawing and silently labels the wrong months -- exactly the kind of quiet
// wrongness this suite exists to pin.
describe("roasSparklineMonths", () => {
  const withHistory = (months, month) => normalizeReport({
    client: "C", month, currency: "AUD",
    campaigns: [camp({})],
    history: months.map((m) => ({ month: m, spend: 100, revenue: 400, leads: 4 })),
  });

  it("gives one month per sparkline point, in the same order", () => {
    const r = withHistory(["2026-09", "2026-10", "2026-11"], "2026-12");
    const view = buildAdView(r, ALL_PLATFORMS);
    expect(view.sparkline).not.toBeNull();
    expect(view.sparklineMonths).toHaveLength(view.sparkline.length);
    expect(view.sparklineMonths[0]).toBe("2026-09");
    // The month being viewed has no history row, so it is appended last.
    expect(view.sparklineMonths[view.sparklineMonths.length - 1]).toBe("2026-12");
  });

  it("does not append the viewed month twice when history already holds it", () => {
    const r = withHistory(["2026-11", "2026-12"], "2026-12");
    const view = buildAdView(r, ALL_PLATFORMS);
    expect(view.sparklineMonths).toEqual(["2026-11", "2026-12"]);
    expect(view.sparklineMonths).toHaveLength(view.sparkline.length);
  });

  it("drops history after the month being viewed, as the points do", () => {
    const r = withHistory(["2026-10", "2026-11", "2027-03"], "2026-12");
    expect(roasSparklineMonths(r)).toEqual(["2026-10", "2026-11", "2026-12"]);
  });

  it("is null alongside a sparkline that has too few points to be a trend", () => {
    const r = withHistory([], "2026-12");
    const view = buildAdView(r, ALL_PLATFORMS);
    expect(view.sparkline).toBeNull();
    expect(view.sparklineMonths).toBeNull();
  });
});
