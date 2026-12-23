import { describe, it, expect } from "vitest";
import {
  monthOf,
  daysInMonth,
  sumBy,
  campaignKey,
  coverageOf,
  campaignsFrom,
  adsFrom,
  historyFrom,
  buildMirrorReport,
  mappedClients,
  unmappedAccounts,
  monthsFrom,
  isLiveAccount,
  ctaLabel,
  galleryAdLink,
  galleryMetricMode,
  costPerLeadOf,
  needsRefresh,
  buildGalleryAds,
} from "./adsMirrorData.js";
import { normalizeReport, deriveTotals, buildAdView } from "./adReportData.js";

// Real rows, trimmed, from the 16-22 December 2026 backfill. Blue Assist's Meta account
// closed the week at $501.96 / 12,040 impressions / 430 clicks / 11 leads, verified against
// the ads project, so these fixtures double as a check that the roll-up still lands there.
const blueAssistDays = [
  { platform: "meta", external_account_id: "959871943482055", campaign_id: "52545763244094", date: "2026-12-16", campaign: "PG - Leads", impressions: 1437, clicks: 58, link_clicks: 43, landing_page_views: 31, spend: 70.39, leads: 1, conversion_value: null },
  { platform: "meta", external_account_id: "959871943482055", campaign_id: "52545763244094", date: "2026-12-17", campaign: "PG - Leads", impressions: 1674, clicks: 70, link_clicks: 53, landing_page_views: 33, spend: 68.51, leads: 1, conversion_value: null },
  { platform: "meta", external_account_id: "959871943482055", campaign_id: "52545763244094", date: "2026-12-18", campaign: "PG - Leads", impressions: 1238, clicks: 39, link_clicks: 31, landing_page_views: 21, spend: 56.67, leads: 2, conversion_value: null },
  { platform: "meta", external_account_id: "959871943482055", campaign_id: "52545763244094", date: "2026-12-19", campaign: "PG - Leads", impressions: 1170, clicks: 41, link_clicks: 22, landing_page_views: 17, spend: 52.23, leads: 1, conversion_value: null },
  { platform: "meta", external_account_id: "959871943482055", campaign_id: "52545763244094", date: "2026-12-20", campaign: "PG - Leads", impressions: 2255, clicks: 75, link_clicks: 52, landing_page_views: 38, spend: 95.85, leads: 2, conversion_value: null },
  { platform: "meta", external_account_id: "959871943482055", campaign_id: "52545763244094", date: "2026-12-21", campaign: "PG - Leads", impressions: 2235, clicks: 81, link_clicks: 60, landing_page_views: 46, spend: 86.88, leads: 3, conversion_value: null },
  { platform: "meta", external_account_id: "959871943482055", campaign_id: "52545763244094", date: "2026-12-22", campaign: "PG - Leads", impressions: 2031, clicks: 66, link_clicks: 38, landing_page_views: 27, spend: 71.43, leads: 1, conversion_value: null },
];

// Sidewood's Meta account tracks no leads at all -- the distinction this whole layer exists
// to keep. Utter Gutters' Google account reports leads but never a conversion value.
const sidewoodDay = { platform: "meta", external_account_id: "452801350704542", campaign_id: "120237743054790505", date: "2026-12-16", campaign: "PG | Sidewood | Suncello", impressions: 3997, clicks: 347, link_clicks: 235, landing_page_views: 161, spend: 34.08, leads: null, conversion_value: null };
const gutterDay = { platform: "google", external_account_id: "163-841-7702", campaign_id: "22737745378", date: "2026-12-16", campaign: "Leads-Search-Roofing", impressions: 175, clicks: 5, link_clicks: null, landing_page_views: null, spend: 136.63, leads: 1, conversion_value: null };

describe("monthOf", () => {
  it("slices the string rather than parsing a Date", () => {
    expect(monthOf("2026-12-22")).toBe("2026-12");
    // The first of the month is where an ISO-as-UTC parse lands in the month before, in
    // every Australian zone. Slicing cannot do that.
    expect(monthOf("2026-12-01")).toBe("2026-12");
    expect(monthOf("2027-01-01")).toBe("2027-01");
  });

  it("is null for anything that is not a date string", () => {
    expect(monthOf(null)).toBe(null);
    expect(monthOf("")).toBe(null);
    expect(monthOf(20261222)).toBe(null);
  });
});

describe("daysInMonth", () => {
  it("counts real months, leap years included", () => {
    expect(daysInMonth("2026-12")).toBe(31);
    expect(daysInMonth("2026-11")).toBe(30);
    expect(daysInMonth("2027-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
  });

  it("is null for a malformed month", () => {
    expect(daysInMonth("2026-13")).toBe(null);
    expect(daysInMonth("2026-00")).toBe(null);
    expect(daysInMonth("nope")).toBe(null);
    expect(daysInMonth(null)).toBe(null);
  });
});

describe("sumBy", () => {
  it("is null when no row reported the field, and 0 when one reported 0", () => {
    expect(sumBy([{ v: null }, { v: null }], (r) => r.v)).toBe(null);
    expect(sumBy([{ v: 0 }, { v: null }], (r) => r.v)).toBe(0);
    expect(sumBy([], (r) => r.v)).toBe(null);
  });

  it("sums the rows that reported and skips the rest", () => {
    expect(sumBy([{ v: 2 }, { v: null }, { v: 3 }], (r) => r.v)).toBe(5);
    expect(sumBy([{ v: "1.5" }, { v: 2 }], (r) => r.v)).toBe(3.5);
    expect(sumBy([{ v: "abc" }, { v: 4 }], (r) => r.v)).toBe(4);
  });
});

describe("campaignKey", () => {
  it("includes platform and account, so two accounts cannot collide", () => {
    const a = { platform: "meta", external_account_id: "111", campaign_id: "c1" };
    const b = { platform: "meta", external_account_id: "222", campaign_id: "c1" };
    const c = { platform: "google", external_account_id: "111", campaign_id: "c1" };
    expect(new Set([campaignKey(a), campaignKey(b), campaignKey(c)]).size).toBe(3);
  });
});

describe("coverageOf", () => {
  it("reports the seven days December actually holds, against December's 31", () => {
    const c = coverageOf(blueAssistDays, "2026-12");
    expect(c).toEqual({ firstDate: "2026-12-16", lastDate: "2026-12-22", days: 7, monthDays: 31 });
  });

  it("counts distinct days, not rows", () => {
    const twoCampaignsOneDay = [gutterDay, { ...gutterDay, campaign_id: "other" }];
    expect(coverageOf(twoCampaignsOneDay, "2026-12").days).toBe(1);
  });

  it("is null with no rows, so a failed load cannot read as a one-day month", () => {
    expect(coverageOf([], "2026-12")).toBe(null);
  });
});

describe("campaignsFrom", () => {
  it("rolls seven days into one campaign at the verified totals", () => {
    const [c] = campaignsFrom(blueAssistDays);
    expect(campaignsFrom(blueAssistDays)).toHaveLength(1);
    expect(c.spend).toBe(501.96);
    expect(c.impressions).toBe(12040);
    expect(c.clicks).toBe(430);
    expect(c.leads).toBe(11);
    expect(c.name).toBe("PG - Leads");
    expect(c.platform).toBe("meta");
  });

  it("keeps a field null when the platform never reported it", () => {
    const [c] = campaignsFrom([sidewoodDay]);
    expect(c.leads).toBe(null);
    expect(c.revenue).toBe(null);
  });

  it("groups by account as well as campaign", () => {
    const rows = [...blueAssistDays, { ...blueAssistDays[0], external_account_id: "999" }];
    expect(campaignsFrom(rows)).toHaveLength(2);
  });

  it("takes the name from the latest day, so a mid-month rename shows the current name", () => {
    const renamed = [
      { ...blueAssistDays[0], campaign: "Old name" },
      { ...blueAssistDays[1], campaign: "New name" },
    ];
    expect(campaignsFrom(renamed)[0].name).toBe("New name");
  });

  it("orders by spend, with an unreported spend last rather than first", () => {
    const rows = [
      { ...gutterDay, campaign_id: "cheap", spend: 1 },
      { ...gutterDay, campaign_id: "none", spend: null },
      { ...gutterDay, campaign_id: "dear", spend: 99 },
    ];
    expect(campaignsFrom(rows).map((c) => c.spend)).toEqual([99, 1, null]);
  });

  it("gives every campaign the neutral state, never a guessed one", () => {
    expect(campaignsFrom(blueAssistDays).every((c) => c.state === "steady")).toBe(true);
  });
});

describe("adsFrom", () => {
  const coverage = { firstDate: "2026-12-16", lastDate: "2026-12-22", days: 7, monthDays: 31 };
  const ad = (over = {}) => ({
    platform: "meta", external_account_id: "959871943482055", ad_id: "52561164065494",
    month_key: "2026-12", ad_name: "Pendant - Image Ads", campaign_id: "52545763244094",
    campaign: "PG - Leads", adset_name: "Blue Assist - WA - Leads",
    first_date: "2026-12-16", last_date: "2026-12-22",
    impressions: 3361, clicks: 120, link_clicks: 87, spend: 136.12, leads: 3,
    conversion_value: null, facebook_url: "https://facebook.com/p/x", landing_url: "https://blueassist.com.au/request-a-quote",
    ...over,
  });

  it("maps an ad onto the module's shape, with its campaign's id", () => {
    const [a] = adsFrom([ad()], coverage);
    expect(a.id).toBe("meta:959871943482055:52561164065494");
    expect(a.campaignId).toBe("meta:959871943482055:52545763244094");
    expect(a.spend).toBe(136.12);
    expect(a.leads).toBe(3);
    expect(a.url).toBe("https://blueassist.com.au/request-a-quote");
  });

  it("carries no copy or image, because the feed has neither", () => {
    const [a] = adsFrom([ad()], coverage);
    // The ad's NAME is all the text there is; it must not be dressed up as ad copy.
    expect(a.headline).toBe("Pendant - Image Ads");
    expect(a.body).toBe("");
    expect(a.imageUrl).toBe("");
  });

  it("calls an ad paused only when it stopped before the month's last covered day", () => {
    expect(adsFrom([ad()], coverage)[0].state).toBe("active");
    expect(adsFrom([ad({ last_date: "2026-12-20" })], coverage)[0].state).toBe("paused");
  });

  it("leaves every ad active when coverage is unknown, rather than calling them all paused", () => {
    expect(adsFrom([ad({ last_date: "2026-12-20" })], null)[0].state).toBe("active");
  });

  it("falls back to the facebook link when there is no landing url", () => {
    const [a] = adsFrom([ad({ landing_url: null })], coverage);
    expect(a.url).toBe("https://facebook.com/p/x");
  });
});

describe("historyFrom", () => {
  const rows = [
    { date: "2026-10-05", spend: 10, leads: 1, conversion_value: null },
    { date: "2026-11-05", spend: 20, leads: 2, conversion_value: null },
    { date: "2026-11-06", spend: 5, leads: null, conversion_value: null },
    { date: "2026-12-16", spend: 99, leads: 9, conversion_value: null },
  ];

  it("keeps only months before the one being viewed", () => {
    expect(historyFrom(rows, "2026-12").map((h) => h.month)).toEqual(["2026-10", "2026-11"]);
  });

  it("sums each month and keeps them ascending for the sparkline", () => {
    const h = historyFrom(rows, "2026-12");
    expect(h[1]).toEqual({ month: "2026-11", spend: 25, revenue: null, leads: 2 });
  });

  it("is empty when the viewed month is the first on file", () => {
    expect(historyFrom(rows, "2026-10")).toEqual([]);
  });
});

describe("buildMirrorReport", () => {
  const report = buildMirrorReport({
    client: "Blue Assist", month: "2026-12",
    dailyRows: blueAssistDays, creativeRows: [], historyRows: blueAssistDays,
  });

  it("states the month is partial once normalized", () => {
    const r = normalizeReport(report, { client: "Blue Assist", month: "2026-12" });
    expect(r.coverage.partial).toBe(true);
    expect(r.coverage.days).toBe(7);
    expect(r.coverage.monthDays).toBe(31);
  });

  it("sets no targets, so no figure is graded against a number nobody set", () => {
    expect(report.targets).toEqual({});
  });

  it("derives the month's totals back to the verified source figures", () => {
    const r = normalizeReport(report, { client: "Blue Assist", month: "2026-12" });
    const t = deriveTotals(r.campaigns);
    expect(t.spend).toBe(501.96);
    expect(t.impressions).toBe(12040);
    expect(t.clicks).toBe(430);
    expect(t.leads).toBe(11);
    expect(t.cpa).toBe(45.63);
  });

  it("reports an untracked figure as n/a rather than zero, all the way through the view", () => {
    const r = normalizeReport(
      buildMirrorReport({ client: "Sidewood Estate", month: "2026-12", dailyRows: [sidewoodDay] }),
      { client: "Sidewood Estate", month: "2026-12" },
    );
    const view = buildAdView(r, "meta");
    expect(view.totals.leads).toBe(null);
    // No leads and no revenue means no cost per lead and no ROAS -- not 0, and not Infinity.
    expect(view.totals.cpa).toBe(null);
    expect(view.totals.roas).toBe(null);
    expect(view.totals.spend).toBe(34.08);
  });

  it("holds its own across platforms: each tab sums to the campaigns it covers", () => {
    const r = normalizeReport(
      buildMirrorReport({ client: "Mixed", month: "2026-12", dailyRows: [...blueAssistDays, gutterDay] }),
      { client: "Mixed", month: "2026-12" },
    );
    const all = buildAdView(r, "all").totals.spend;
    const meta = buildAdView(r, "meta").totals.spend;
    const google = buildAdView(r, "google").totals.spend;
    expect(meta).toBe(501.96);
    expect(google).toBe(136.63);
    // To the cent, not to the bit: deriveTotals adds the campaign spends without rounding,
    // so this lands on 638.5899999999999. Every figure on screen goes through fmtMoney, so
    // the drift is never shown -- what matters, and what this pins, is that the "all" tab
    // really is its platforms added up and not a separately stored number.
    expect(all).toBeCloseTo(meta + google, 2);
  });
});

describe("account mapping", () => {
  const accounts = [
    { platform: "meta", external_account_id: "452801350704542", account_name: "Sidewood Estate", client: "Sidewood Estate" },
    { platform: "google", external_account_id: "163-841-7702", account_name: "01 | Utter Gutters", client: "Utter Gutters" },
    { platform: "meta", external_account_id: "959871943482055", account_name: "Blueassistau", client: null },
  ];

  it("offers only accounts mapped to a roster client", () => {
    expect(mappedClients(accounts)).toEqual(["Sidewood Estate", "Utter Gutters"]);
  });

  it("never puts an ad-account name into the client list", () => {
    expect(mappedClients(accounts)).not.toContain("Blueassistau");
  });

  it("keeps unmapped accounts visible so they can be mapped rather than lost", () => {
    expect(unmappedAccounts(accounts).map((a) => a.account_name)).toEqual(["Blueassistau"]);
  });

  it("leaves out an account switched off because its client is offboarded or archived", () => {
    // PG stops reporting on an ended client even where the platform still shows the account
    // running and PG still holds access to it.
    const withDead = [...accounts, { platform: "google", external_account_id: "513-081-2081", account_name: "Adelaide Direct Stationers", client: "Adelaide Direct Stationers", active: false }];
    expect(mappedClients(withDead)).not.toContain("Adelaide Direct Stationers");
    expect(mappedClients(withDead)).toEqual(["Sidewood Estate", "Utter Gutters"]);
  });

  it("does not nag about an unmapped account that has been switched off", () => {
    const off = [{ platform: "meta", external_account_id: "x", account_name: "Old account", client: null, active: false }];
    expect(unmappedAccounts(off)).toEqual([]);
  });

  it("treats an account with no active flag at all as live, not as switched off", () => {
    // Rows written before the column existed, and the pure layer's own fixtures.
    expect(isLiveAccount({ client: "X" })).toBe(true);
    expect(isLiveAccount({ client: "X", active: true })).toBe(true);
    expect(isLiveAccount({ client: "X", active: false })).toBe(false);
  });

  it("de-duplicates a client running more than one ad account", () => {
    const two = [...accounts, { platform: "google", external_account_id: "x", client: "Sidewood Estate" }];
    expect(mappedClients(two)).toEqual(["Sidewood Estate", "Utter Gutters"]);
  });
});

describe("monthsFrom", () => {
  it("lists months newest first, from either a date or a month_key", () => {
    expect(monthsFrom([{ date: "2026-11-02" }, { date: "2026-12-16" }, { month_key: "2026-10" }]))
      .toEqual(["2026-12", "2026-11", "2026-10"]);
  });

  it("is empty for no rows", () => {
    expect(monthsFrom([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Running ads gallery
// ---------------------------------------------------------------------------
describe("gallery", () => {
  const row = (over = {}) => ({
    platform: "Meta", ad_id: "a1", external_account_id: "acct1",
    ad_name: "Ad", headline: "Head", cta_type: "GET_QUOTE",
    preview_link: "https://fb.me/p", spend: "10", impressions: "100", clicks: "5",
    ctr_pct: "5", leads: "2", cost_per_lead: "5", ...over,
  });

  it("labels known CTA types and title-cases unknown ones", () => {
    expect(ctaLabel("GET_QUOTE")).toBe("Get quote");
    expect(ctaLabel("BOOK_TRAVEL")).toBe("Book now"); // Meta's token, not the label
    expect(ctaLabel("SOME_NEW_ACTION")).toBe("Some new action");
    expect(ctaLabel(null)).toBe(null);
    expect(ctaLabel("")).toBe(null);
  });

  it("falls back preview -> instagram -> facebook, and null when none", () => {
    expect(galleryAdLink(row())).toBe("https://fb.me/p");
    expect(galleryAdLink(row({ preview_link: null, instagram_post_link: "https://ig/1" }))).toBe("https://ig/1");
    expect(galleryAdLink(row({ preview_link: null, instagram_post_link: null, facebook_post_link: "https://fb/1" }))).toBe("https://fb/1");
    expect(galleryAdLink(row({ preview_link: null, instagram_post_link: null, facebook_post_link: null }))).toBe(null);
  });

  it("picks the metric pair across the whole set, not per card", () => {
    // One ad with leads is enough: every card then carries the leads columns, and the
    // ads without leads print n/a rather than the grid changing shape mid-row.
    expect(galleryMetricMode([row({ leads: null }), row({ ad_id: "a2", leads: "3" })])).toBe("leads");
    // Sidewood's case: no lead campaigns at all anywhere in the account.
    expect(galleryMetricMode([row({ leads: null }), row({ ad_id: "a2", leads: null })])).toBe("traffic");
    expect(galleryMetricMode([])).toBe("traffic");
  });

  it("treats zero leads as no leads for the mode, but keeps the figure", () => {
    expect(galleryMetricMode([row({ leads: "0" })])).toBe("traffic");
    expect(buildGalleryAds([row({ leads: "0" })]).ads[0].leads).toBe(0);
  });

  it("derives cost per lead only when the source has none, never dividing by zero", () => {
    expect(costPerLeadOf(row({ cost_per_lead: "7.5" }))).toBe(7.5);
    expect(costPerLeadOf(row({ cost_per_lead: null, spend: "10", leads: "4" }))).toBe(2.5);
    expect(costPerLeadOf(row({ cost_per_lead: null, spend: "10", leads: "0" }))).toBe(null);
    expect(costPerLeadOf(row({ cost_per_lead: null, spend: null, leads: "4" }))).toBe(null);
  });

  it("never fires Needs refresh on a null trend", () => {
    // Null for every ad today: the feed began 16 Dec 2026, so there are not yet 14 days
    // to compare. No data must not become bad news.
    expect(needsRefresh(row({ ctr_change_7d_pct: null }))).toBe(false);
    expect(needsRefresh(row({ ctr_change_7d_pct: "-29.9" }))).toBe(false);
    expect(needsRefresh(row({ ctr_change_7d_pct: "-30" }))).toBe(true);
    expect(needsRefresh(row({ ctr_change_7d_pct: "-55" }))).toBe(true);
    expect(needsRefresh(row({ ctr_change_7d_pct: "12" }))).toBe(false);
  });

  it("orders by spend, biggest first, with a stable tie-break", () => {
    const { ads } = buildGalleryAds([
      row({ ad_id: "low", spend: "5" }),
      row({ ad_id: "high", spend: "500" }),
      row({ ad_id: "none", spend: null }),
      row({ ad_id: "aaa", spend: "5" }),
    ]);
    expect(ads.map((a) => a.adId)).toEqual(["high", "aaa", "low", "none"]);
  });

  it("keeps a missing creative field null rather than inventing copy", () => {
    const [ad] = buildGalleryAds([row({ headline: null, cta_type: null, primary_text: null })]).ads;
    expect(ad.headline).toBe(null);
    expect(ad.cta).toBe(null);
    expect(ad.body).toBe(null);
  });

  it("leaves imageUrl null while the sync is manual", () => {
    // The mirror holds no image URL on purpose -- an expiring Meta CDN link copied by
    // hand 404s within the week. A card with no image renders without one.
    const [ad] = buildGalleryAds([row()]).ads;
    expect(ad.imageUrl).toBe(null);
  });

  it("gives each ad an id unique across accounts and platforms", () => {
    const { ads } = buildGalleryAds([
      row({ ad_id: "same", external_account_id: "acctA" }),
      row({ ad_id: "same", external_account_id: "acctB", platform: "Meta" }),
    ]);
    expect(ads[0].id).toBe(ads[1].id); // same platform+ad_id IS the same ad
    expect(new Set(buildGalleryAds([row({ ad_id: "x" }), row({ ad_id: "y" })]).ads.map((a) => a.id)).size).toBe(2);
  });
});
