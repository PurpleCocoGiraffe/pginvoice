// WIP Meetings -- the pure layer.
//
// Everything the page shows is DERIVED here from two lists plus a little
// scheduling, in the same spirit as clientGoalsData.js and webAnalyticsData.js:
// the action items, and the unified record stream (meetings and emails). The
// page never stores a percentage, a count, a "N items" or a roll-up sentence,
// so none of them can drift from the rows beside them.
//
// The mockup this came from hand-wrote three figures that its own data
// contradicts. All three are derived here instead of copied (and the
// placeholder's header records the arithmetic):
//
//  1. "78% · 4 / 5 Done" -- its own five items read Done, Done, Done, Review,
//     Active. Three are done, not four, and three of five is 60%, not 78%. No
//     reading of its data gives either figure: counting items at 100% progress
//     also gives three, and the mean progress is 88%. Derived: 3 / 5 = 60%.
//  2. The velocity bar's three segments were 40% / 38% / 12%, which sum to 90
//     and leave a tenth of the bar empty for no reason. The segments are each
//     priority's share of the items (2/5, 2/5, 1/5 = 40 / 40 / 20).
//  3. "3 Decisions" was typed next to a meeting whose body lists three lines,
//     so a fourth line would have left the count behind. Decisions are their
//     own list on the record and the count is its length.
//
// A missing figure is null and prints "n/a" -- never 0. A ratio with a zero or
// missing denominator is null rather than 0 or Infinity.

export const PRIORITIES = ["High", "Medium", "Low"];

// An item is finished when it says so. Everything else is outstanding, however
// far along its progress bar is: 100% sitting in Review is not done.
export const DONE_STATUS = "Done";
// Outstanding work that is waiting on somebody rather than on us.
export const REVIEW_STATUS = "Review";

export const RECORD_KINDS = [
  { key: "all", label: "All" },
  { key: "meeting", label: "Meetings" },
  { key: "email", label: "Emails" },
];

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);

export const ratio = (top, bottom) => {
  const a = num(top);
  const b = num(bottom);
  if (a === null || b === null || b === 0) return null;
  return a / b;
};

// "2026-12-08" -> "Dec 8". Noon UTC for the same reason m3Format's monthLabel
// uses it: far enough from either boundary that no timezone shifts the day.
export function dayLabel(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-AU", {
    day: "numeric", month: "short", timeZone: "UTC",
  });
}

export function dayLabelLong(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-AU", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}

// Newest first. A record with no date sorts last rather than being dropped --
// it is still a record of something, and silently hiding it is worse than
// showing it at the bottom.
const byDateDesc = (a, b) => String(b.date || "").localeCompare(String(a.date || ""));

export function normalizeAction(raw, i = 0) {
  const a = raw || {};
  const priority = PRIORITIES.includes(a.priority) ? a.priority : "Medium";
  const status = str(a.status) || "Active";
  return {
    id: str(a.id) || `ACT-${String(i + 1).padStart(2, "0")}`,
    title: str(a.title) || "Untitled action",
    priority,
    // Owners are a list so the card can show several without the page having to
    // parse a "Sarah T. · Jess M." string back apart to know who is on it.
    owners: list(a.owners).map(str).filter(Boolean),
    progress: num(a.progress),
    status,
    done: status === DONE_STATUS,
    // A free-text ClickUp reference, exactly as Client Goals keeps one: this app
    // has no way to create a ClickUp task (the API token is an Edge Function
    // secret and clickup-sync only reads time entries), so this records the id
    // of a task someone made there. It is never a foreign key.
    clickupId: str(a.clickupId),
    notes: list(a.notes).map((n) => ({
      author: str(n?.author) || "Unknown",
      // Whether the note came from the client's side. Client view keeps notes
      // visible -- they are the client's own words -- so this only drives the
      // label, not whether the note is shown.
      client: n?.client === true,
      date: str(n?.date),
      text: str(n?.text) || "",
    })).filter((n) => n.text),
  };
}

export function normalizeRecord(raw, i = 0) {
  const r = raw || {};
  const kind = r.kind === "email" ? "email" : "meeting";
  return {
    id: str(r.id) || `${kind === "email" ? "EML" : "MTG"}-${String(i + 1).padStart(2, "0")}`,
    kind,
    date: str(r.date),
    title: str(r.title) || "Untitled record",
    // Meetings carry a length and who was there; emails carry how many messages
    // are in the thread. Each is null when it does not apply, so the meta line
    // can be built from whichever the record actually has.
    durationMin: num(r.durationMin),
    people: list(r.people).map(str).filter(Boolean),
    messageCount: num(r.messageCount),
    summary: str(r.summary),
    decisions: list(r.decisions).map(str).filter(Boolean),
    lines: list(r.lines).map((l) => (typeof l === "string"
      ? { speaker: null, date: null, text: l }
      : { speaker: str(l?.speaker), date: str(l?.date), text: str(l?.text) || "" })).filter((l) => l.text),
    // A transcript someone uploaded, kept as text. Nothing reads it apart from
    // the reader: there is no extraction step, so it must not pretend to be one.
    transcript: str(r.transcript),
    transcriptName: str(r.transcriptName),
  };
}

// The meta line under a record's title. Built from whichever fields the record
// has rather than stored, so it cannot disagree with them.
export function recordMeta(rec) {
  const bits = [];
  if (rec.kind === "meeting") {
    if (rec.durationMin !== null) bits.push(`${rec.durationMin} min`);
    if (rec.people.length) bits.push(rec.people.join(", "));
  } else {
    if (rec.messageCount !== null) bits.push(`${rec.messageCount} ${rec.messageCount === 1 ? "email" : "emails"}`);
    if (rec.people.length) bits.push(rec.people.join(", "));
  }
  return bits.length ? bits.join(" \u00b7 ") : null;
}

// Each priority's share of the items, which is what the velocity bar's segments
// are. Shares are of the whole list, so they always sum to 1 -- the mockup's
// own three segments summed to 0.9 and left the bar short.
function priorityBreakdown(actions) {
  return PRIORITIES.map((priority) => {
    const items = actions.filter((a) => a.priority === priority);
    return {
      priority,
      count: items.length,
      done: items.filter((a) => a.done).length,
      share: ratio(items.length, actions.length),
    };
  });
}

export function buildWipView(workspace) {
  const w = workspace || {};
  const actions = list(w.actions).map(normalizeAction);
  const records = list(w.records).map(normalizeRecord).sort(byDateDesc);

  const meetings = records.filter((r) => r.kind === "meeting");
  const emails = records.filter((r) => r.kind === "email");
  const lastMeeting = meetings[0] || null;

  const done = actions.filter((a) => a.done);
  // Outstanding items sitting in Review are waiting on somebody else to sign
  // off. Naming them is the whole point of the line: "1 item awaiting X".
  const awaitingItems = actions.filter((a) => !a.done && a.status === REVIEW_STATUS);
  const awaitingOwners = [...new Set(awaitingItems.flatMap((a) => a.owners))];

  const lanes = PRIORITIES.map((priority) => ({
    priority,
    items: actions.filter((a) => a.priority === priority),
  }));

  const talkingPoints = list(w.talkingPoints).map(str).filter(Boolean);

  return {
    client: str(w.client),
    // The chip over the title: the last meeting we have a record of, and the
    // next one in the diary. Either can be missing and reads "n/a" rather than
    // inventing a date.
    lastMeetingDate: lastMeeting?.date ?? null,
    nextMeetingDate: str(w.nextMeetingDate),

    recap: lastMeeting ? {
      date: lastMeeting.date,
      summary: lastMeeting.summary,
      durationMin: lastMeeting.durationMin,
      people: lastMeeting.people,
      peopleCount: lastMeeting.people.length || null,
      decisions: lastMeeting.decisions,
      decisionCount: lastMeeting.decisions.length,
    } : null,

    velocity: {
      total: actions.length,
      done: done.length,
      outstanding: actions.length - done.length,
      // 4 of 5 is 0.8. Nothing else.
      rate: ratio(done.length, actions.length),
      byPriority: priorityBreakdown(actions),
      awaiting: awaitingItems.length,
      awaitingOwners,
    },

    lanes,
    actions,
    records,
    meetingCount: meetings.length,
    emailCount: emails.length,
    talkingPoints,
  };
}

// The stream list, filtered by the chosen tab. Kept out of buildWipView because
// the filter is a view state that changes without the data changing.
export function filterRecords(records, kind) {
  if (!kind || kind === "all") return list(records);
  return list(records).filter((r) => r.kind === kind);
}
