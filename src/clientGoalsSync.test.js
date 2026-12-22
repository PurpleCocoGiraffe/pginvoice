import { describe, it, expect } from "vitest";
import {
  rowsToReport, goalRowFrom, targetRowFrom, activityRowFrom, planWrite, isSavedId,
} from "./clientGoalsSync.js";
import { buildGoalsView, normalizeActivity } from "./clientGoalsData.js";

const UUID_A = "11111111-2222-4333-8444-555555555555";
const UUID_B = "66666666-7777-4888-8999-aaaaaaaaaaaa";

const goal = {
  client: "Aus3C", month_key: "2026-12", north_star: "65 bookings",
  plan: "Growth Retainer", cadence: "Fortnightly WIP", monthly_fee: "4800.00", clickup_ref: "HP-2026",
};

describe("rowsToReport", () => {
  it("maps a month's rows onto the module's own shape", () => {
    const r = rowsToReport({
      goal,
      targets: [{ id: UUID_A, position: 0, kind: "number", title: "4 posts", stream: "Social", goal_value: "4", unit: "posts", reported: null }],
      activities: [{ id: UUID_B, clickup_id: "CU-415", title: "IG Carousel", stream: "Social", hours: "1.00", status: "done", target_id: UUID_A, activity_date: "2026-12-03" }],
    }, { agreedHours: 24, lead: "Jess M." });

    expect(r.client).toBe("Aus3C");
    expect(r.month).toBe("2026-12");
    expect(r.placeholder).toBe(false);
    expect(r.northStar).toBe("65 bookings");
    expect(r.targets[0]).toMatchObject({ id: UUID_A, kind: "number", goal: 4, unit: "posts" });
    expect(r.activities[0]).toMatchObject({ id: UUID_B, ref: "CU-415", hours: 1, status: "done", targetId: UUID_A, date: "2026-12-03" });
  });

  it("takes agreed hours and the lead from the client record, not from the goals row", () => {
    // They are not columns on the goals table at all -- pginvoice_clients owns
    // them, and a second copy could disagree with what Accruals bills.
    expect(Object.keys(goalRowFrom({
      client: "Aus3C", month: "2026-12",
      engagement: { plan: "P", agreedHours: 24, lead: "Jess M.", fee: 4800 },
    }))).not.toContain("agreed_hours");

    const r = rowsToReport({ goal }, { agreedHours: 20, lead: "Kelly" });
    expect(r.engagement.agreedHours).toBe(20);
    expect(r.engagement.lead).toBe("Kelly");
    expect(r.engagement.fee).toBe(4800);
  });

  it("orders targets by position, so the page matches the editor", () => {
    const r = rowsToReport({
      goal,
      targets: [
        { id: UUID_B, position: 1, kind: "tasks", title: "second" },
        { id: UUID_A, position: 0, kind: "tasks", title: "first" },
      ],
    });
    expect(r.targets.map((t) => t.title)).toEqual(["first", "second"]);
  });

  it("leaves an unpinned activity unpinned rather than dropping it", () => {
    // target_id null is an ordinary state: work that serves no single target
    // still counts in the totals, because we did do it.
    const r = rowsToReport({
      goal,
      targets: [{ id: UUID_A, position: 0, kind: "tasks", title: "T" }],
      activities: [{ id: UUID_B, title: "Monthly report", hours: "1.5", status: "done", target_id: null }],
    });
    expect(r.activities[0].targetId).toBeNull();
    const view = buildGoalsView(r);
    expect(view.activityCount).toBe(1);
    expect(view.linkedCount).toBe(0);
    expect(view.hoursTotal).toBe(1.5);
  });

  it("never shows a row's uuid where a ClickUp reference belongs", () => {
    const r = rowsToReport({ goal, activities: [{ id: UUID_B, title: "No reference", status: "done", clickup_id: null }] });
    expect(r.activities[0].id).toBe(UUID_B);
    expect(r.activities[0].ref).toBeNull();
  });

  it("defaults ref to the id, which is what the sample month relies on", () => {
    expect(normalizeActivity({ id: "CU-415", title: "x" }).ref).toBe("CU-415");
  });

  it("reads a numeric string back as a number, and a missing figure as null", () => {
    const r = rowsToReport({
      goal: { ...goal, monthly_fee: null },
      targets: [{ id: UUID_A, position: 0, kind: "currency", title: "T", goal_value: "18000.00", reported: null }],
      activities: [{ id: UUID_B, title: "A", status: "done", hours: null }],
    });
    expect(r.engagement.fee).toBeNull();
    expect(r.targets[0].goal).toBe(18000);
    expect(r.targets[0].reported).toBeNull();
    expect(r.activities[0].hours).toBeNull();
  });
});

describe("row builders", () => {
  it("writes the target's list position, so order survives a reload", () => {
    expect(targetRowFrom({ kind: "tasks", title: "T" }, 3, "Aus3C", "2026-12"))
      .toMatchObject({ position: 3, client: "Aus3C", month_key: "2026-12", kind: "tasks" });
  });

  it("stores the ClickUp reference as a reference, not as the row's identity", () => {
    const row = activityRowFrom({ ref: "CU-415", title: "A", status: "done" }, "Aus3C", "2026-12", UUID_A);
    expect(row.clickup_id).toBe("CU-415");
    expect(row.target_id).toBe(UUID_A);
    expect(row).not.toHaveProperty("id");
  });

  it("blanks an empty string rather than storing one", () => {
    const row = activityRowFrom({ ref: "   ", title: "A", stream: "", status: "done" }, "Aus3C", "2026-12", null);
    expect(row.clickup_id).toBeNull();
    expect(row.stream).toBeNull();
    expect(row.target_id).toBeNull();
  });
});

describe("planWrite", () => {
  it("updates what is on file, inserts what is new and deletes what went", () => {
    const plan = planWrite([UUID_A, UUID_B], [
      { id: UUID_A, title: "kept" },
      { id: "t-new", title: "added" },
    ]);
    expect(plan.updates.map((r) => r.title)).toEqual(["kept"]);
    expect(plan.inserts.map((r) => r.title)).toEqual(["added"]);
    expect(plan.deletes).toEqual([UUID_B]);
  });

  it("treats the sample month's own ids as new rows", () => {
    // Saving the placeholder into a real client must create rows, never try to
    // update a "t1" that no database ever issued.
    const plan = planWrite([], [{ id: "t1" }, { id: "CU-415" }]);
    expect(plan.inserts).toHaveLength(2);
    expect(plan.updates).toHaveLength(0);
    expect(plan.deletes).toHaveLength(0);
  });

  it("inserts a row whose id looks saved but is not on file", () => {
    // Otherwise an update would silently match nothing and the row would vanish.
    const plan = planWrite([UUID_A], [{ id: UUID_B }]);
    expect(plan.inserts).toHaveLength(1);
    expect(plan.deletes).toEqual([UUID_A]);
  });

  it("deletes everything when the draft is empty", () => {
    expect(planWrite([UUID_A, UUID_B], []).deletes).toEqual([UUID_A, UUID_B]);
  });

  it("knows a database id from a draft one", () => {
    expect(isSavedId(UUID_A)).toBe(true);
    expect(isSavedId("t1")).toBe(false);
    expect(isSavedId("")).toBe(false);
    expect(isSavedId(null)).toBe(false);
  });
});
