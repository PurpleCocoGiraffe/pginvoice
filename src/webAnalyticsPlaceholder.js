// The sample month Website Analytics ships with, so the module has something
// real-shaped to draw before a GA4 / Search Console connection exists.
//
// ONE FICTIONAL CLIENT, and the UI always labels it "Placeholder data". It is
// never offered for a real client: a made-up month wearing a real client's
// name is the one thing this module must not do.
//
// It holds BASE FACTS ONLY -- the counts GA4 and Search Console actually
// report. Every rate, share, split and delta on the page is derived from these
// by buildAnalyticsView, so the sample cannot disagree with itself.
//
// Two places where the design this came from DID disagree with itself, and
// what was done about them:
//
//  1. Key events were drawn as "142, +23 MoM" and the Key Rate stat as
//     "2.31%, +0.38 pts". +23 means last month was 119; +0.38 points against
//     6,140 and 5,532 sessions means last month was about 107. They cannot
//     both be true. 119 is the one kept: the page's own headline chip says
//     "+19% MoM", and 142/119 is exactly +19%, while 142/107 is +33%. The key
//     rate's movement is now derived from it and comes out at +0.16 points.
//  2. The channel legend's percentages added to 100% but its implied sessions
//     added to 6,090 against a stated 6,140. The per-channel sessions here add
//     to 6,140 and the percentages are computed from them, so the ring, the
//     legend and the headline are one figure.

export const PLACEHOLDER_CLIENT = "Harbour & Pine";
export const PLACEHOLDER_MONTH = "2026-12";

// Daily sessions for December. The sum IS the month's stated sessions (6,140
// now, 5,532 before) -- pinned by webAnalyticsData.test.js, because a chart
// that quietly adds up to something other than the headline is exactly the
// kind of drift this module is built to make impossible.
const DAILY_NOW = [135, 136, 135, 123, 108, 102, 155, 179, 177, 175, 159, 138, 131, 197, 232, 229, 225, 204, 176, 166, 250, 269, 265, 260, 234, 202, 190, 285, 307, 301, 295];
const DAILY_PRIOR = [148, 146, 142, 128, 111, 104, 156, 178, 174, 170, 153, 132, 123, 184, 214, 209, 204, 183, 157, 146, 217, 232, 226, 220, 196, 168, 156, 232, 248, 241, 234];

const daily = DAILY_NOW.map((sessions, i) => ({
  date: `2026-12-${String(i + 1).padStart(2, "0")}`,
  sessions,
  priorSessions: DAILY_PRIOR[i],
}));

export const WEB_ANALYTICS_PLACEHOLDER = {
  client: PLACEHOLDER_CLIENT,
  month: PLACEHOLDER_MONTH,
  property: "harbourandpine.com.au",

  // {keyEventsDelta} is filled in from the derived figure when this is shown,
  // so the sentence cannot claim a different movement from the cards under it.
  signal: "Organic & referral sessions lifted key events {keyEventsDelta} MoM while filtering low-intent direct spikes.",

  totals: {
    users: 4820,
    sessions: 6140,
    engagedSessions: 4200,   // -> 68.4% engagement
    newUsers: 3567,          // -> 74% new
    returningUsers: 1253,    // -> 26% returning
  },
  prior: {
    users: 4228,             // -> +14% users
    sessions: 5532,          // -> +11% sessions
    engagedSessions: 3607,   // -> 65.2%, so +3.2 points
    keyEvents: 119,          // -> +23, and +19% MoM
  },

  channels: [
    { key: "organic", label: "Organic", sessions: 2333, avgEngagementSec: 60 },
    { key: "direct", label: "Direct", sessions: 1719, avgEngagementSec: 48 },
    { key: "paid", label: "Paid", sessions: 1105, avgEngagementSec: 54 },
    { key: "referral", label: "Referral", sessions: 675, avgEngagementSec: 70 },
    // No engagement time is published for the AI assistants bucket yet, so the
    // row shows its growth instead of a blank. Not a different unit sneaking
    // in: avgEngagementSec is genuinely absent, and the card says so by
    // falling back rather than printing 0s.
    { key: "ai", label: "AI Tools", sessions: 308, priorSessions: 217 },
  ],

  devices: [
    { key: "mobile", label: "Mobile", sessions: 3930 },
    { key: "desktop", label: "Desktop", sessions: 2026 },
    { key: "tablet", label: "Tablet", sessions: 184 },
  ],

  // Shares are of all users (4,820), not of these three rows -- Australia is
  // 80.7% of everyone, which is what the card claims. The rest is the long tail.
  countries: [
    { code: "AU", label: "Australia", users: 3890 },
    { code: "SG", label: "Singapore", users: 410 },
    { code: "US", label: "United States", users: 312 },
  ],

  daily,
  annotations: [
    { date: "2026-12-08", label: "Pricing UX" },
    { date: "2026-12-15", label: "Meta Ads" },
  ],

  events: [
    { key: "generate_lead", name: "generate_lead (Form)", shortName: "Form", mode: "lead_gen", count: 64, spam: 11, recent48h: 6, goal: "G1", goalLabel: "Enquiries", group: "Forms" },
    { key: "book_consultation", name: "book_consultation", shortName: "Booking", mode: "lead_gen", count: 49, spam: 4, recent48h: 4, goal: "G2", goalLabel: "Bookings", group: "Books" },
    { key: "click_to_call", name: "click_to_call", shortName: "Call", mode: "lead_gen", count: 29, spam: 5, recent48h: 3, goal: "G1", goalLabel: "Enquiries", group: "Calls" },
    // Fired nothing all month and nothing in the last 48 hours: the PDF
    // download tag is broken. The header's warning chip is this row.
    { key: "download_brochure", name: "download_brochure", shortName: "PDF tag", mode: "lead_gen", count: 0, spam: 0, recent48h: 0, goal: "G3", goalLabel: "Nurture" },
  ],

  funnels: {
    lead_gen: [
      { key: "land", label: "Land", count: 6140 },
      { key: "services", label: "Svc", count: 2890 },
      { key: "start", label: "Start", count: 310, flagged: true },
      { key: "sent", label: "Sent", count: 142 },
    ],
  },

  search: {
    clicks: 2410,
    impressions: 50208,      // -> 4.80% CTR
    brandClicks: 771,        // -> 32% brand, 68% non-brand
    avgPosition: 6.2,
    aiReferrals: 248,
    priorAiReferrals: 175,   // -> +42%
  },

  siteHealth: { cwvPass: 9998, cwvTotal: 10000 },

  pages: [
    { path: "/services/charters", views: 1840, keyEvents: 70, avgTimeSec: 102, trend: [38, 42, 46, 52, 58, 63, 70] },
    { path: "/pricing", views: 1120, keyEvents: 42, avgTimeSec: 78, note: "Dec 8 UX update", trend: [22, 24, 23, 31, 36, 39, 42] },
    { path: "/ (Home)", views: 2310, keyEvents: 18, avgTimeSec: 52, note: "Primary Entry", trend: [14, 15, 14, 16, 17, 17, 18] },
    { path: "/contact", views: 640, keyEvents: 12, avgTimeSec: 65, note: "Enquiry Hub", trend: [7, 8, 9, 9, 11, 11, 12] },
  ],
};

export default WEB_ANALYTICS_PLACEHOLDER;
