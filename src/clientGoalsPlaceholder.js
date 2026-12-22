// Client Goals — the shipped sample month.
//
// One fictional client, so the module is explorable with nothing wired up. It
// is labelled "Placeholder data" everywhere it appears and is never allowed to
// stand in for a real client's figures.
//
// This is the design mockup's own month, transcribed. Only the two lists are
// here -- targets and activities -- because every headline figure in that
// mockup is derivable from them, and clientGoalsData.js derives it:
//
//   4 targets at 75% / 67% / 88% / 100%      -> parent goal 83%
//   10 of the activities linked to a target  -> "10 linked"
//   1.0 + 1.0 + 0.75 + 0.75 + ... hours      -> 18.5h of the 24h package (77%)
//
// Transcribing it turned up two things worth recording, both of which are the
// case FOR deriving everything:
//
//   1. The mockup's activity count does not add up. Its own panel lists 4
//      social + 6 paid + 4 SEO + 3 email + 2 reporting, which is 19, and then
//      says "18 total" twice. The hours in the same panel do add up exactly to
//      18.5h, so the hours were right and one activity went missing from the
//      count. Here the count is derived, so it is 19 and it cannot drift.
//   2. The same workstream was called "Reporting & Analytics" on the target
//      card and "Reporting & WIP" in the activities panel. There is one name
//      here, because there is one stream.

export const PLACEHOLDER_GOAL_CLIENT = "Harbour & Pine (sample)";
const MONTH = "2026-12";

const SOCIAL = "Social Media";
const PAID = "Paid Search & Meta";
const SEO = "SEO & Content";
const EMAIL = "Email & CRM";
const REPORTING = "Reporting & Analytics";

export const PLACEHOLDER_GOAL_REPORT = {
  client: PLACEHOLDER_GOAL_CLIENT,
  month: MONTH,
  placeholder: true,
  engagement: {
    plan: "Growth Retainer",
    agreedHours: 24,
    fee: 4800,
    lead: "Jess M.",
    cadence: "Fortnightly WIP",
    clickupRef: "HP-2026",
  },
  northStar: "65+ qualified harbour bookings / mo under $65 CPA",

  targets: [
    { id: "t1", kind: "number", stream: SOCIAL, unit: "posts", goal: 4,
      title: "Publish 4 social media posts for Summer Charters" },
    { id: "t2", kind: "tasks", stream: PAID,
      title: "Scale Google Brand & Sunset Tours to 35+ bookings" },
    { id: "t3", kind: "currency", stream: REPORTING, goal: 18000, reported: 15916,
      title: "Generate $18,000 attributed charter revenue" },
    { id: "t4", kind: "true_false", stream: SEO,
      title: "Launch Q1 Corporate Offsite landing page & Lead Gen form" },
  ],

  activities: [
    // Social Media -- four posts, three shipped. Drives target 1 to 3/4.
    { id: "CU-415", title: "IG Carousel: Golden Hour Harbour Views", stream: SOCIAL, hours: 1.0, status: "done", targetId: "t1", date: "2026-12-03" },
    { id: "CU-419", title: "Reels: Captain & Crew Sunset Prep", stream: SOCIAL, hours: 1.0, status: "done", targetId: "t1", date: "2026-12-09" },
    { id: "CU-422", title: "LinkedIn: Corporate Q1 Offsite Spotlight", stream: SOCIAL, hours: 0.75, status: "done", targetId: "t1", date: "2026-12-16" },
    { id: "CU-428", title: "IG Story & Feed: New Year Eve Charter Countdown", stream: SOCIAL, hours: 0.75, status: "scheduled", targetId: "t1", date: "2026-12-29" },

    // Paid -- three linked to target 2 (two done), three more on the account.
    { id: "CU-431", title: "Google Brand: exact-match build & negatives", stream: PAID, hours: 1.5, status: "done", targetId: "t2", date: "2026-12-04" },
    { id: "CU-433", title: "Sunset Tours: budget lift to $45/day", stream: PAID, hours: 1.0, status: "done", targetId: "t2", date: "2026-12-11" },
    { id: "CU-437", title: "Meta: Summer Charters lead form refresh", stream: PAID, hours: 1.5, status: "in_progress", targetId: "t2", date: "2026-12-18" },
    { id: "CU-440", title: "Weekly bid & placement review", stream: PAID, hours: 1.0, status: "done", date: "2026-12-08" },
    { id: "CU-441", title: "Audience exclusions: past 30-day converters", stream: PAID, hours: 0.75, status: "done", date: "2026-12-12" },
    { id: "CU-446", title: "Pmax asset group: Corporate Offsite", stream: PAID, hours: 0.75, status: "scheduled", date: "2026-12-30" },

    // SEO -- two linked to the milestone, both shipped, so target 4 is Done.
    { id: "CU-450", title: "Corporate Offsite landing page build", stream: SEO, hours: 1.0, status: "done", targetId: "t4", date: "2026-12-10" },
    { id: "CU-452", title: "Lead Gen form & thank-you tracking", stream: SEO, hours: 1.0, status: "done", targetId: "t4", date: "2026-12-15" },
    { id: "CU-455", title: "Blog: Best harbour spots for summer events", stream: SEO, hours: 1.0, status: "done", date: "2026-12-17" },
    { id: "CU-458", title: "Internal links & schema for charter pages", stream: SEO, hours: 0.5, status: "scheduled", date: "2026-12-29" },

    // Email -- serves the parent goal, no target of its own.
    { id: "CU-460", title: "December newsletter: NYE charter offer", stream: EMAIL, hours: 1.25, status: "done", date: "2026-12-05" },
    { id: "CU-463", title: "Abandoned enquiry follow-up sequence", stream: EMAIL, hours: 1.0, status: "done", date: "2026-12-14" },
    { id: "CU-466", title: "CRM tidy: tag corporate enquiries", stream: EMAIL, hours: 0.75, status: "scheduled", date: "2026-12-28" },

    // Reporting -- one linked to the revenue target.
    { id: "CU-470", title: "Attributed revenue reconciliation", stream: REPORTING, hours: 1.0, status: "done", targetId: "t3", date: "2026-12-19" },
    { id: "CU-472", title: "Fortnightly WIP pack", stream: REPORTING, hours: 1.0, status: "done", date: "2026-12-12" },
  ],
};

export const PLACEHOLDER_GOAL_REPORTS = { [PLACEHOLDER_GOAL_CLIENT]: { [MONTH]: PLACEHOLDER_GOAL_REPORT } };
export const PLACEHOLDER_GOAL_CLIENTS = [PLACEHOLDER_GOAL_CLIENT];
export const PLACEHOLDER_GOAL_MONTH = MONTH;
