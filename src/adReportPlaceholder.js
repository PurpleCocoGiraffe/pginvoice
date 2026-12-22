// Ad & Channel Reporting — the shipped sample month.
//
// One fictional client so the module is explorable before any real data is
// connected. It is always labelled "Placeholder data" in the UI and is never
// merged with, or allowed to stand in for, a real client's figures.
//
// Two deliberate differences from the design mockup these numbers came from:
//
//  - The headline figures are NOT stored. Campaign rows are, and the headlines
//    roll up from them, so the sample can't drift the way the mockup did (its
//    hand-written $15,916 / 4.6x didn't match its own campaign rows, which come
//    to $14,772 / 4.3x -- exactly the bug deriving avoids).
//  - No creative images. The mockup hotlinked generated photos from a Google
//    CDN; shipping those would mean every client report quietly fetching a
//    third-party URL. Creatives render as a neutral tile until a real image
//    lands with the real data.

const CLIENT = "Harbour & Pine (sample)";
const MONTH = "2026-12";

const campaigns = [
  { id: "camp-brand", name: "Google Search — Brand & Tours", platform: "google",
    spend: 1120, revenue: 5824, leads: 24, impressions: 24800, clicks: 1091, state: "scaling",
    note: "Exact-match harbour tour terms drove 18 of 24 enquiries. 82% impression share." },
  { id: "camp-local", name: "Google Search — Local Charters", platform: "google",
    spend: 720, revenue: 2736, leads: 12, impressions: 20600, clicks: 700, state: "steady",
    note: "Steady regional demand. Negative keyword list trimmed wasted clicks by 14%." },
  { id: "camp-retarget", name: "Meta — Harbour Carousel Retargeting", platform: "meta",
    spend: 680, revenue: 3332, leads: 11, impressions: 24000, clicks: 672, state: "scaling",
    note: "30-day site visitors at 2.4 frequency. Sunset carousel beat the static ad." },
  { id: "camp-offer", name: "Meta — Welcome Offer Lead Form", platform: "meta",
    spend: 440, revenue: 924, leads: 4, impressions: 18000, clicks: 342, state: "review",
    note: "Cost per lead climbed to $110 at 3.1 frequency while the new offer waits on approval." },
  { id: "camp-li-corp", name: "LinkedIn — Corporate Charter Lead Gen", platform: "linkedin",
    spend: 340, revenue: 1428, leads: 6, impressions: 16000, clicks: 256, state: "scaling",
    note: "Native lead form completed by 12.1% of openers, mostly 50-500 headcount event planners." },
  { id: "camp-li-events", name: "LinkedIn — Event Planner Retargeting", platform: "linkedin",
    spend: 160, revenue: 528, leads: 2, impressions: 9000, clicks: 130, state: "steady",
    note: "Retargeting visitors from the corporate charter landing page." },
];

const ads = [
  { id: "ad-1", campaignId: "camp-brand", platform: "google", format: "Responsive search ad",
    headline: "Harbour Sunset Tours | Book Direct & Save", url: "harbourandpine.com.au", cta: "Book now",
    body: "Two-hour golden hour sailing across the inner harbour. Small groups, local skippers, instant confirmation.",
    impressions: 12400, clicks: 546, leads: 14, spend: 620, revenue: 3224, state: "active" },
  { id: "ad-2", campaignId: "camp-local", platform: "google", format: "Responsive search ad",
    headline: "Private Harbour Charters | Custom Group Trips", url: "harbourandpine.com.au/charters", cta: "Get a quote",
    body: "Tailored half-day and full-day boat charters for celebrations and private groups. Flexible catering options.",
    impressions: 20600, clicks: 700, leads: 12, spend: 720, revenue: 2736, state: "active" },
  { id: "ad-3", campaignId: "camp-retarget", platform: "meta", format: "Carousel · 4 cards",
    headline: "Sunset Harbour Cruise", url: "harbourandpine.com.au/sunset", cta: "Book now",
    body: "Golden hour views, chilled drinks on deck, and departures every Friday to Sunday.",
    impressions: 24000, clicks: 672, leads: 11, spend: 680, revenue: 3332, state: "active" },
  { id: "ad-4", campaignId: "camp-offer", platform: "meta", format: "Single image · lead form",
    headline: "10% Off Your First Booking", url: "harbourandpine.com.au/welcome", cta: "Claim offer",
    body: "Sign up in 10 seconds to unlock a welcome voucher on any summer harbour departure.",
    impressions: 18000, clicks: 342, leads: 4, spend: 440, revenue: 924, state: "refresh" },
  { id: "ad-5", campaignId: "camp-li-corp", platform: "linkedin", format: "Single image · lead gen",
    headline: "Corporate Harbour Charters (20–80 Guests)", url: "harbourandpine.com.au/corporate", cta: "Request a quote",
    body: "Host Q1 offsites and client entertaining on the water, with full AV and catering.",
    impressions: 16000, clicks: 256, leads: 6, spend: 340, revenue: 1428, state: "active" },
];

const report = {
  client: CLIENT,
  month: MONTH,
  currency: "AUD",
  campaigns,
  ads,
  targets: { cpa: 65, ctr: 0.032, roas: 4, budget: 4000 },
  notes: [
    { id: "note-1", title: "Reallocate $250 to Brand Search",
      body: "Brand & Tours converts at $47 a lead with impression share left on the table." },
    { id: "note-2", title: "Swap the Welcome Offer creative",
      body: "The Meta lead form has drifted to $110 a lead at 3.1 frequency; refresh once the new offer is signed off." },
  ],
  history: [
    { month: "2026-09", spend: 2700, revenue: 9100, leads: 38 },
    { month: "2026-10", spend: 2950, revenue: 10400, leads: 44 },
    { month: "2026-11", spend: 3200, revenue: 12100, leads: 52 },
  ],
};

export const PLACEHOLDER_CLIENTS = [CLIENT];

export const PLACEHOLDER_REPORTS = {
  [`${CLIENT}::${MONTH}`]: report,
};
