// The shipped sample WIP workspace: one fictional client, always labelled
// "Placeholder data" in the UI and never offered for a real client.
//
// It holds BASE FACTS ONLY -- the action items, the records, the talking points
// and the next meeting date. Every figure the page prints on top of those
// (completion rate, the velocity bar's segments, the decision count, the
// "N items awaiting X" line, the record counts) is derived by
// wipMeetingsData.js. The mockup this came from hand-wrote three of them and
// its own data contradicted all three:
//
//  * "78% · 4 / 5 Done" -- the five items below read Done, Done, Done, Review,
//    Active. Three are done, not four, and three of five is 60%, not 78%.
//    Neither number follows from its data on any reading (items at 100%
//    progress also number three; the mean progress is 88%), so the items are
//    the source of truth and the page reads 60%.
//  * The velocity bar's segments read 40% / 38% / 12%, which sum to 90 and
//    leave a tenth of the track empty. They are now each priority's share of
//    the five items: 2/5, 2/5, 1/5 = 40 / 40 / 20.
//  * "3 Decisions" sat beside a meeting body of three lines, so the two were
//    the same number by coincidence. Decisions are their own list here and the
//    count is its length.
//
// Dates are ISO so they sort and format in one place; the UI never stores
// "Dec 8".

export const PLACEHOLDER_CLIENT = "Harbour & Pine";

export const WIP_PLACEHOLDER = {
  client: PLACEHOLDER_CLIENT,
  nextMeetingDate: "2027-01-05",

  actions: [
    {
      id: "ACT-01",
      title: "Approve 10% welcome incentive lead form copy",
      priority: "High",
      owners: ["Sarah T.", "Jess M."],
      progress: 65,
      status: "Review",
      clickupId: null,
      notes: [
        { author: "Sarah T.", client: true, date: "2026-12-14", text: "Love the sunset hero - let us keep the 10% offer for Jan bookings too." },
      ],
    },
    {
      id: "ACT-02",
      title: "Launch Harbour Sunset carousel creative refresh on Meta",
      priority: "High",
      owners: ["Liam K."],
      progress: 100,
      status: "Done",
      clickupId: "CU-448",
      notes: [
        { author: "Liam K.", date: "2026-12-12", text: "Live across 30-day retargeting; 4.9x ROAS in week 2." },
      ],
    },
    {
      id: "ACT-03",
      title: "Update corporate charter AV & catering FAQ block",
      priority: "Medium",
      owners: ["Maya R."],
      progress: 75,
      status: "Active",
      clickupId: null,
      notes: [
        { author: "Sarah T.", client: true, date: "2026-12-16", text: "Please include the 80-guest twilight deck seating diagram." },
      ],
    },
    {
      id: "ACT-04",
      title: "Configure post-cruise review & referral flow in Klaviyo",
      priority: "Medium",
      owners: ["Maya R."],
      progress: 100,
      status: "Done",
      clickupId: null,
      notes: [],
    },
    {
      id: "ACT-05",
      title: "Archive Q4 generic ferry negative keyword list",
      priority: "Low",
      owners: ["Jess M."],
      progress: 100,
      status: "Done",
      clickupId: null,
      notes: [],
    },
  ],

  records: [
    {
      id: "EML-11",
      kind: "email",
      date: "2026-12-18",
      title: "Re: January Corporate Charter deck & 10% offer",
      people: ["Sarah T."],
      messageCount: 3,
      lines: [
        { speaker: "Jess M.", date: "2026-12-17", text: "Attaching the revised 10% welcome lead copy + corporate FAQ layout." },
        { speaker: "Sarah T.", date: "2026-12-18", text: "Confirmed the updated 80-guest floorplan PDF - ready for Maya to drop onto the FAQ block." },
      ],
    },
    {
      id: "EML-10",
      kind: "email",
      date: "2026-12-11",
      title: "December Sunset Gift Voucher results + referral idea",
      people: ["Sarah T."],
      messageCount: 4,
      lines: [
        { speaker: "Maya R.", date: "2026-12-10", text: "Gift voucher campaign hit 38% open rate across 4,200 past passengers." },
        { speaker: "Sarah T.", date: "2026-12-11", text: "We saw 11 voucher bookings in 72h - can we trigger a $25 friend referral 48h post-cruise?" },
      ],
    },
    {
      id: "MTG-04",
      kind: "meeting",
      date: "2026-12-08",
      title: "Fortnightly WIP #14 - December Push",
      durationMin: 35,
      people: ["Jess M.", "Liam K.", "Sarah T."],
      summary: "Approved the Meta Sunset Carousel, paused 42 non-booking ferry terms, and greenlit Q1 LinkedIn corporate lead gen.",
      decisions: [
        "Approved the Sunset Carousel creative for a 30-day retargeting run.",
        "Carry the 10% welcome offer into the January corporate push.",
        "Greenlit LinkedIn lead gen for 50-500 headcount event planners.",
      ],
      lines: [
        { speaker: "Jess M.", text: "CPA dropped to $59 after excluding 42 generic ferry queries." },
        { speaker: "Sarah T.", text: "Approved Sunset Carousel; requested the 10% welcome offer carry into Jan corporate." },
        { speaker: "Liam K.", text: "LinkedIn lead gen form live for 50-500 headcount event planners." },
      ],
    },
    {
      id: "MTG-03",
      kind: "meeting",
      date: "2026-11-24",
      title: "Fortnightly WIP #13 - Black Friday & Summer",
      durationMin: 40,
      people: ["Jess M.", "Maya R.", "Sarah T."],
      summary: "Signed off the mobile-first Sunset Cruise lander and confirmed summer twilight fleet availability.",
      decisions: [
        "Keep the mobile-first lander as the default for all paid traffic.",
        "Open twilight package inventory for January and February.",
      ],
      lines: [
        { speaker: "Maya R.", text: "Mobile-first Sunset Cruise lander lifted CVR from 1.2% to 1.74%." },
        { speaker: "Sarah T.", text: "Confirmed summer fleet availability for twilight packages." },
      ],
    },
    {
      id: "MTG-02",
      kind: "meeting",
      date: "2026-11-10",
      title: "Fortnightly WIP #12 - Creative & Reels Shoot",
      durationMin: 30,
      people: ["Liam K.", "Sarah T."],
      summary: "Reviewed the Reels cuts from the November shoot and approved deck dining clips for retargeting.",
      decisions: [
        "Approved the deck dining clips for corporate retargeting.",
      ],
      lines: [
        { speaker: "Liam K.", text: "4 vertical Reels cuts delivered 28% lower CPM than static Feed." },
        { speaker: "Sarah T.", text: "Approved deck dining clips for corporate retargeting." },
      ],
    },
  ],

  talkingPoints: [
    "Sign off 10% welcome lead copy",
    "Q1 corporate charter ad budget",
    "Klaviyo referral launch timing",
  ],
};
