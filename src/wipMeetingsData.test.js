import { describe, it, expect } from "vitest";
import {
  buildWipView, filterRecords, normalizeAction, normalizeRecord, recordMeta,
  ratio, dayLabel, dayLabelLong, PRIORITIES,
} from "./wipMeetingsData.js";
import { WIP_PLACEHOLDER, PLACEHOLDER_CLIENT } from "./wipMeetingsPlaceholder.js";

const view = () => buildWipView(WIP_PLACEHOLDER);

describe("ratio", () => {
  it("is null, never 0 or Infinity, when the denominator is zero or missing", () => {
    expect(ratio(4, 0)).toBe(null);
    expect(ratio(4, null)).toBe(null);
    expect(ratio(null, 5)).toBe(null);
  });
  it("divides when it can", () => {
    expect(ratio(4, 5)).toBe(0.8);
  });
});

describe("day labels", () => {
  it("formats an ISO day without a timezone shifting it", () => {
    expect(dayLabel("2026-12-08")).toBe("8 Dec");
    expect(dayLabel("2027-01-01")).toBe("1 Jan");
    expect(dayLabelLong("2027-01-05")).toBe("5 January 2027");
  });
  it("returns null for anything that is not an ISO day", () => {
    expect(dayLabel(null)).toBe(null);
    expect(dayLabel("Dec 8")).toBe(null);
    expect(dayLabel("2026-12")).toBe(null);
  });
});

describe("the mockup's three contradicted figures are derived, not copied", () => {
  it("completion is three of five = 60%, not the hand-written \"78% · 4 / 5\"", () => {
    // The mockup's own five items carry status Done, Done, Done, Review,
    // Active -- three done, not four, and 60%, not 78%. No reading of its data
    // gives either number: counting items at 100% progress also gives three,
    // and the mean progress is 88%.
    const v = view().velocity;
    expect(v.total).toBe(5);
    expect(v.done).toBe(3);
    expect(v.outstanding).toBe(2);
    expect(v.rate).toBe(0.6);
  });

  it("the velocity bar's segments are each priority's share and sum to 1", () => {
    // The mockup's own segments were 40 / 38 / 12, which sum to 90 and leave a
    // tenth of the track empty.
    const { byPriority } = view().velocity;
    expect(byPriority.map((p) => p.count)).toEqual([2, 2, 1]);
    expect(byPriority.map((p) => p.share)).toEqual([0.4, 0.4, 0.2]);
    expect(byPriority.reduce((s, p) => s + p.share, 0)).toBeCloseTo(1, 10);
  });

  it("the decision count is the length of the decisions list", () => {
    const { recap } = view();
    expect(recap.decisionCount).toBe(recap.decisions.length);
    expect(recap.decisionCount).toBe(3);
  });
});

describe("buildWipView", () => {
  it("names the client and both meeting dates", () => {
    const v = view();
    expect(v.client).toBe(PLACEHOLDER_CLIENT);
    expect(v.lastMeetingDate).toBe("2026-12-08");
    expect(v.nextMeetingDate).toBe("2027-01-05");
  });

  it("takes the recap from the latest MEETING, not the latest record", () => {
    // The two newest records are emails; the recap must skip them.
    const v = view();
    expect(v.records[0].kind).toBe("email");
    expect(v.recap.date).toBe("2026-12-08");
    expect(v.recap.durationMin).toBe(35);
    expect(v.recap.peopleCount).toBe(3);
  });

  it("sorts the stream newest first", () => {
    const dates = view().records.map((r) => r.date);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it("counts each kind", () => {
    const v = view();
    expect(v.meetingCount).toBe(3);
    expect(v.emailCount).toBe(2);
    expect(v.meetingCount + v.emailCount).toBe(v.records.length);
  });

  it("puts every action in exactly one lane, and the lanes hold them all", () => {
    const v = view();
    expect(v.lanes.map((l) => l.priority)).toEqual(PRIORITIES);
    const laned = v.lanes.flatMap((l) => l.items.map((i) => i.id));
    expect(laned.sort()).toEqual(v.actions.map((a) => a.id).sort());
    expect(new Set(laned).size).toBe(laned.length);
  });

  it("names who an outstanding item is waiting on", () => {
    const { awaiting, awaitingOwners } = view().velocity;
    expect(awaiting).toBe(1);
    expect(awaitingOwners).toContain("Sarah T.");
  });

  it("counts a 100%-progress item still in Review as outstanding", () => {
    // Progress is not status. An item parked at 100% awaiting sign-off is not
    // done, and counting it as done is how a review queue disappears.
    const v = buildWipView({
      actions: [
        { id: "A", title: "a", priority: "High", progress: 100, status: "Review" },
        { id: "B", title: "b", priority: "High", progress: 10, status: "Done" },
      ],
    });
    expect(v.velocity.done).toBe(1);
    expect(v.velocity.outstanding).toBe(1);
    expect(v.velocity.rate).toBe(0.5);
    expect(v.velocity.awaiting).toBe(1);
  });

  it("an empty workspace is empty, not a crash and not a zero-division", () => {
    const v = buildWipView({ client: "Nobody" });
    expect(v.velocity.total).toBe(0);
    expect(v.velocity.rate).toBe(null);
    expect(v.recap).toBe(null);
    expect(v.lanes.every((l) => l.items.length === 0)).toBe(true);
    expect(v.velocity.byPriority.every((p) => p.share === null)).toBe(true);
  });

  it("survives null and a workspace of the wrong shape", () => {
    for (const bad of [null, undefined, {}, { actions: "nope", records: 7 }]) {
      const v = buildWipView(bad);
      expect(v.actions).toEqual([]);
      expect(v.records).toEqual([]);
    }
  });

  it("keeps a record that has no date rather than dropping it", () => {
    const v = buildWipView({ records: [{ id: "X", kind: "meeting", title: "No date" }, ...WIP_PLACEHOLDER.records] });
    expect(v.records.map((r) => r.id)).toContain("X");
    expect(v.records[v.records.length - 1].id).toBe("X");
  });
});

describe("normalizeAction", () => {
  it("defaults an unknown priority to Medium rather than inventing a lane", () => {
    expect(normalizeAction({ priority: "Urgent" }).priority).toBe("Medium");
    expect(normalizeAction({}).priority).toBe("Medium");
  });
  it("treats only the Done status as done", () => {
    expect(normalizeAction({ status: "Done" }).done).toBe(true);
    expect(normalizeAction({ status: "Active", progress: 100 }).done).toBe(false);
  });
  it("leaves a missing progress null, never 0", () => {
    expect(normalizeAction({}).progress).toBe(null);
    expect(normalizeAction({ progress: 0 }).progress).toBe(0);
  });
  it("drops an empty note but keeps a note with no date", () => {
    const a = normalizeAction({ notes: [{ author: "X", text: "" }, { author: "Y", text: "hi" }] });
    expect(a.notes).toHaveLength(1);
    expect(a.notes[0]).toMatchObject({ author: "Y", text: "hi", date: null, client: false });
  });
  it("keeps a ClickUp reference as free text and null when absent", () => {
    expect(normalizeAction({ clickupId: "CU-448" }).clickupId).toBe("CU-448");
    expect(normalizeAction({}).clickupId).toBe(null);
  });
});

describe("normalizeRecord", () => {
  it("accepts a plain string line as well as a structured one", () => {
    const r = normalizeRecord({ kind: "meeting", lines: ["just text", { speaker: "A", text: "said" }] });
    expect(r.lines).toEqual([
      { speaker: null, date: null, text: "just text" },
      { speaker: "A", date: null, text: "said" },
    ]);
  });
  it("defaults an unknown kind to meeting", () => {
    expect(normalizeRecord({ kind: "carrier-pigeon" }).kind).toBe("meeting");
  });
});

describe("recordMeta", () => {
  it("describes a meeting by its length and who was there", () => {
    expect(recordMeta(normalizeRecord({ kind: "meeting", durationMin: 35, people: ["A", "B"] })))
      .toBe("35 min \u00b7 A, B");
  });
  it("describes an email thread by its message count, singular when it is one", () => {
    expect(recordMeta(normalizeRecord({ kind: "email", messageCount: 3, people: ["S"] }))).toBe("3 emails \u00b7 S");
    expect(recordMeta(normalizeRecord({ kind: "email", messageCount: 1 }))).toBe("1 email");
  });
  it("is null rather than an empty string when there is nothing to say", () => {
    expect(recordMeta(normalizeRecord({ kind: "meeting" }))).toBe(null);
  });
});

describe("filterRecords", () => {
  it("splits the stream and the parts add back up to the whole", () => {
    const all = view().records;
    const m = filterRecords(all, "meeting");
    const e = filterRecords(all, "email");
    expect(filterRecords(all, "all")).toHaveLength(all.length);
    expect(m.length + e.length).toBe(all.length);
    expect(m.every((r) => r.kind === "meeting")).toBe(true);
    expect(e.every((r) => r.kind === "email")).toBe(true);
  });
});

describe("the placeholder is self-consistent", () => {
  const v = view();

  it("every action id is unique", () => {
    const ids = v.actions.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every record id is unique", () => {
    const ids = v.records.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every date is a real ISO day that formats", () => {
    for (const r of v.records) expect(dayLabel(r.date)).toBeTruthy();
    for (const a of v.actions) for (const n of a.notes) {
      if (n.date) expect(dayLabel(n.date)).toBeTruthy();
    }
    expect(dayLabel(v.nextMeetingDate)).toBeTruthy();
  });

  it("the next meeting is after the last one", () => {
    expect(v.nextMeetingDate > v.lastMeetingDate).toBe(true);
  });

  it("every meeting carries a summary, a duration and its attendees", () => {
    for (const r of v.records.filter((x) => x.kind === "meeting")) {
      expect(r.summary).toBeTruthy();
      expect(r.durationMin).toBeGreaterThan(0);
      expect(r.people.length).toBeGreaterThan(0);
    }
  });

  it("a done item is at 100% and an outstanding one is not above it", () => {
    for (const a of v.actions) {
      if (a.done) expect(a.progress).toBe(100);
      expect(a.progress).toBeLessThanOrEqual(100);
      expect(a.progress).toBeGreaterThanOrEqual(0);
    }
  });

  it("every note's author is someone the records also mention", () => {
    const known = new Set(v.records.flatMap((r) => [...r.people, ...r.lines.map((l) => l.speaker)]).filter(Boolean));
    for (const a of v.actions) for (const n of a.notes) expect(known.has(n.author)).toBe(true);
  });

  it("an owner of every action is someone the records mention too", () => {
    const known = new Set(v.records.flatMap((r) => [...r.people, ...r.lines.map((l) => l.speaker)]).filter(Boolean));
    for (const a of v.actions) expect(a.owners.some((o) => known.has(o))).toBe(true);
  });

  it("has a talking point for the item still awaiting sign-off", () => {
    expect(v.talkingPoints.length).toBeGreaterThan(0);
    expect(v.talkingPoints.join(" ").toLowerCase()).toContain("welcome");
  });
});
