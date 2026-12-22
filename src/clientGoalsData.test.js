import { describe, it, expect } from "vitest";
import {
  buildGoalsView, targetProgress, normalizeTarget, normalizeActivity,
  monthElapsed, paceAgainst, healthFor, weeklyTrend, streamBreakdown, wipNote,
} from "./clientGoalsData.js";
import { PLACEHOLDER_GOAL_REPORT } from "./clientGoalsPlaceholder.js";

const T = (o) => normalizeTarget(o);
const A = (o) => normalizeActivity(o);
// Mid-December 2026, so the placeholder month is the current month.
const NOW = new Date("2026-12-22T03:00:00Z");

describe("targetProgress", () => {
  it("counts only delivered work, never work in progress", () => {
    const linked = [A({ status: "done" }), A({ status: "in_progress" }), A({ status: "scheduled" })];
    expect(targetProgress(T({ kind: "tasks" }), linked)).toMatchObject({ current: 1, goal: 3, pct: 1 / 3 });
  });

  it("is unmeasured, not zero, when a target has nothing linked", () => {
    for (const kind of ["tasks", "true_false"]) {
      expect(targetProgress(T({ kind }), []).pct).toBeNull();
    }
  });

  it("a milestone ships only when every linked piece is done", () => {
    expect(targetProgress(T({ kind: "true_false" }), [A({ status: "done" }), A({ status: "done" })]))
      .toMatchObject({ pct: 1, label: "Done" });
    expect(targetProgress(T({ kind: "true_false" }), [A({ status: "done" }), A({ status: "scheduled" })]))
      .toMatchObject({ pct: 0, label: "Not yet" });
  });

  it("a reported figure beats the task count for a number target", () => {
    const linked = [A({ status: "done" }), A({ status: "done" })];
    // 68 bookings is something the task list cannot know.
    expect(targetProgress(T({ kind: "number", goal: 65, reported: 68 }), linked).current).toBe(68);
    expect(targetProgress(T({ kind: "number", goal: 4 }), linked).current).toBe(2);
  });

  it("never divides by a zero or missing goal", () => {
    expect(targetProgress(T({ kind: "currency", goal: 0, reported: 500 }), []).pct).toBeNull();
    expect(targetProgress(T({ kind: "currency", reported: 500 }), []).pct).toBeNull();
    expect(targetProgress(T({ kind: "number", goal: 0 }), [A({ status: "done" })]).pct).toBeNull();
  });

  it("labels a currency target with both amounts, so the row never reads 'not measured' beside a percentage", () => {
    const p = targetProgress(T({ kind: "currency", goal: 18000, reported: 15916 }), []);
    expect(p.label).toBe("$15,916 / $18,000");
    expect(Math.round(p.pct * 100)).toBe(88);
  });

  it("does not cap progress at the goal", () => {
    expect(targetProgress(T({ kind: "currency", goal: 100, reported: 150 }), []).pct).toBe(1.5);
  });
});

describe("the parent goal rolls up from its targets", () => {
  it("averages only the targets that can be measured", () => {
    const view = buildGoalsView({
      month: "2026-12",
      targets: [{ id: "a", kind: "currency", goal: 100, reported: 50 }, { id: "b", kind: "tasks" }],
      activities: [],
    }, NOW);
    // The tasks target has nothing linked, so it is left out rather than
    // counted as a zero that drags the parent to 25%.
    expect(view.parentPct).toBe(0.5);
  });

  it("is null when nothing at all can be measured", () => {
    expect(buildGoalsView({ month: "2026-12", targets: [{ id: "a", kind: "tasks" }], activities: [] }, NOW).parentPct)
      .toBeNull();
  });

  it("is null, not zero, for a month with no targets", () => {
    expect(buildGoalsView({ month: "2026-12", targets: [], activities: [] }, NOW).parentPct).toBeNull();
  });
});

describe("totals are derived from the activities, never stored", () => {
  const view = buildGoalsView(PLACEHOLDER_GOAL_REPORT, NOW);

  it("the hero figures and the per-stream rows are the same arithmetic", () => {
    expect(view.hoursTotal).toBe(view.streams.reduce((n, s) => n + s.hours, 0));
    expect(view.activityCount).toBe(view.streams.reduce((n, s) => n + s.count, 0));
    expect(view.streamCount).toBe(view.streams.length);
  });

  it("package utilisation is the delivered hours against the agreed hours", () => {
    expect(view.utilisation.used).toBe(18.5);
    expect(view.utilisation.agreed).toBe(24);
    expect(view.utilisation.remaining).toBe(5.5);
    expect(Math.round(view.utilisation.pct * 100)).toBe(77);
  });

  it("reproduces the design's own roll-up: 75 / 67 / 88 / 100 -> 83%", () => {
    expect(view.targets.map((t) => Math.round(t.pct * 100))).toEqual([75, 67, 88, 100]);
    expect(Math.round(view.parentPct * 100)).toBe(83);
  });

  it("counts the activities pinned to a target", () => {
    expect(view.linkedCount).toBe(10);
    expect(view.linkedCount).toBe(view.targets.reduce((n, t) => n + t.linkedCount, 0));
  });

  it("an activity linked to a target that does not exist still counts in the totals", () => {
    const view2 = buildGoalsView({
      month: "2026-12", targets: [],
      activities: [{ id: "x", hours: 2, status: "done", targetId: "ghost", stream: "SEO" }],
    }, NOW);
    expect(view2.activityCount).toBe(1);
    expect(view2.hoursTotal).toBe(2);
    expect(view2.linkedCount).toBe(0);
  });

  it("hours are null, not zero, when no activity reports any", () => {
    const view2 = buildGoalsView({
      month: "2026-12", targets: [], activities: [{ id: "x", status: "done", stream: "SEO" }],
    }, NOW);
    expect(view2.hoursTotal).toBeNull();
    expect(view2.utilisation.pct).toBeNull();
    expect(view2.utilisation.remaining).toBeNull();
  });
});

describe("streamBreakdown", () => {
  it("names the one target a stream serves, and refuses to pick when there are two", () => {
    const targets = [
      { ...T({ id: "t1", kind: "tasks" }), kindLabel: "Tasks", label: "1 / 1 tasks" },
      { ...T({ id: "t2", kind: "number" }), kindLabel: "Number", label: null },
    ];
    const rows = streamBreakdown([
      A({ stream: "SEO", targetId: "t1", status: "done" }),
      A({ stream: "Paid", targetId: "t1" }), A({ stream: "Paid", targetId: "t2" }),
      A({ stream: "Email" }),
    ], targets);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by.SEO.targetLabel).toBe("Target 01 · Tasks");
    expect(by.Paid.targetLabel).toBe("2 targets");
    expect(by.Email.targetLabel).toBe("Parent goal");
  });

  it("a stream's measure is its target's own label, so the two cannot disagree", () => {
    const targets = [{ ...T({ id: "t1", kind: "number" }), kindLabel: "Number", label: "3 / 4 posts" }];
    const [row] = streamBreakdown([A({ stream: "Social", targetId: "t1", status: "done" })], targets);
    expect(row.measure).toBe("3 / 4 posts");
  });

  it("groups activities with no stream rather than dropping them", () => {
    const rows = streamBreakdown([A({ id: "a" }), A({ id: "b" })], []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Unassigned", count: 2 });
  });
});

describe("pace and health are derived from where the month is", () => {
  it("a past month is judged against the whole month, a future one not at all", () => {
    expect(monthElapsed("2026-11", NOW)).toBe(1);
    expect(monthElapsed("2027-01", NOW)).toBe(0);
    expect(monthElapsed("2026-12", NOW)).toBeCloseTo(22 / 31, 5);
  });

  it("allows ten points either way before calling a client off-track", () => {
    expect(paceAgainst(0.77, 0.71).key).toBe("on");
    expect(paceAgainst(0.95, 0.71).key).toBe("ahead");
    expect(paceAgainst(0.4, 0.71).key).toBe("behind");
  });

  it("has no opinion when there is nothing to measure", () => {
    expect(paceAgainst(null, 0.5)).toBeNull();
    expect(healthFor(null, 0.5)).toBeNull();
    expect(healthFor(0.5, null)).toBeNull();
  });

  it("reads the design's own month as healthy", () => {
    const view = buildGoalsView(PLACEHOLDER_GOAL_REPORT, NOW);
    expect(view.health.key).toBe("healthy");
    expect(view.utilisation.pace.key).toBe("on");
  });

  it("calls a month that has barely moved at risk", () => {
    expect(healthFor(0.1, 0.9).key).toBe("risk");
    expect(healthFor(0.75, 0.9).key).toBe("watch");
  });
});

describe("weeklyTrend", () => {
  it("is cumulative and never falls", () => {
    const { points } = buildGoalsView(PLACEHOLDER_GOAL_REPORT, NOW).trend;
    expect(points.length).toBeGreaterThan(1);
    for (let i = 1; i < points.length; i++) expect(points[i]).toBeGreaterThanOrEqual(points[i - 1]);
    expect(points[points.length - 1]).toBeLessThanOrEqual(1);
  });

  it("keeps a label for every point, so the axis cannot name the wrong week", () => {
    const { points, labels } = buildGoalsView(PLACEHOLDER_GOAL_REPORT, NOW).trend;
    expect(labels).toHaveLength(points.length);
  });

  it("splits any month into four, so a 31-day month has no stub final week", () => {
    for (const month of ["2026-02", "2026-04", "2026-12"]) {
      const t = weeklyTrend([A({ status: "done", date: `${month}-02` })], month);
      expect(t.labels).toEqual(["W1", "W2", "W3", "W4"]);
      expect(t.points).toHaveLength(4);
    }
  });

  it("counts an activity on the last day of the month in the last bucket", () => {
    const t = weeklyTrend([A({ status: "done", date: "2026-12-31" })], "2026-12");
    expect(t.points[3]).toBe(1);
  });

  it("leaves an undated activity out of the line rather than putting it in week 1", () => {
    const dated = weeklyTrend([A({ status: "done", date: "2026-12-02" }), A({ status: "done" })], "2026-12");
    // Two activities, one of them dated and done: the line tops out at a half.
    expect(dated.points[0]).toBe(0.5);
    expect(dated.points[dated.points.length - 1]).toBe(0.5);
  });

  it("draws nothing at all rather than a flat line when no activity is dated", () => {
    expect(weeklyTrend([A({ status: "done" })], "2026-12")).toEqual({ points: [], labels: [] });
  });
});

describe("wipNote", () => {
  const note = wipNote(buildGoalsView(PLACEHOLDER_GOAL_REPORT, NOW));

  it("lists every target and what is still outstanding under it", () => {
    expect(note).toContain("Publish 4 social media posts for Summer Charters - 3 / 4 posts (75%)");
    expect(note).toContain("CU-428 IG Story & Feed: New Year Eve Charter Countdown [Scheduled]");
    // Work that is done is not worth agenda time.
    expect(note).not.toContain("CU-415");
  });

  it("uses plain hyphens and no em dashes, like the PDF exports", () => {
    expect(note).not.toMatch(/[—–]/);
  });

  it("prints n/a rather than 0 for a month with nothing in it", () => {
    const empty = wipNote(buildGoalsView({ client: "X", month: "2026-12", targets: [], activities: [] }, NOW));
    expect(empty).toContain("Overall: n/a");
    expect(empty).toContain("Hours: n/a of n/a used");
  });
});
