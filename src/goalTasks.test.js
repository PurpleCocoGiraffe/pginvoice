import { describe, it, expect } from "vitest";
import { shapeGoalTasks, goalStatus, serviceOf, adelaideDate, looseMonthWindow } from "../supabase-functions/_shared/goalTasks.ts";
import {
  refreshActivities, tasksNotOnPage, suggestedTargetId, activityFromTask, withoutBlankRows, isTaskId,
} from "./clientGoalsTasks.js";
import { openMonths } from "./clientGoalsSource.js";

const at = (iso) => String(Date.parse(iso));
const SERVICE = { name: "PG SERVICEme", type_config: { options: [
  { id: "opt-soc", name: "SOCIAL MEDIA", orderindex: 1 }, { id: "opt-edm", name: "EDM MANAGEMENT", orderindex: 10 },
] } };
const task = (id, over = {}) => ({
  id, name: `Task ${id}`, status: { status: "to do", type: "open" }, due_date: null, date_closed: null,
  custom_fields: [{ ...SERVICE, value: "opt-soc" }], ...over,
});
const closed = { status: "complete", type: "closed" };
const entry = (task_id, minutes, billable = true) => ({ task_id, minutes, billable, task: `Logged ${task_id}` });
const shape = (over) => shapeGoalTasks({ month: "2026-12", entries: [], tasks: [], ...over });

describe("which tasks belong to a month", () => {
  it("a bulk-closed old task with no time logged is not this month's work", () => {
    const t = task("old1234", { status: closed, date_closed: at("2026-12-14T01:00:00Z"), due_date: at("2026-05-30T01:00:00Z") });
    expect(shape({ tasks: [t] })).toEqual([]);
    expect(shape({ tasks: [t], entries: [entry("old1234", 30)] })).toHaveLength(1);
  });
  it("an open task counts when due this month, and not when due later", () => {
    expect(shape({ tasks: [task("a", { due_date: at("2026-12-20T01:00:00Z") })] })).toHaveLength(1);
    expect(shape({ tasks: [task("a", { due_date: at("2027-01-20T01:00:00Z") })] })).toEqual([]);
  });
  it("cuts the month in Adelaide time, not UTC", () => {
    expect(adelaideDate(at("2026-11-30T13:30:00Z"))).toBe("2026-12-01");
    expect(shape({ tasks: [task("a", { due_date: at("2026-11-30T13:30:00Z") })] })).toHaveLength(1);
    expect(shape({ tasks: [task("a", { due_date: at("2026-12-31T13:30:00Z") })] })).toEqual([]);
    const w = looseMonthWindow("2026-12");
    expect(w.from).toBeLessThan(Date.parse("2026-11-30T13:30:00Z"));
    expect(w.to).toBeGreaterThan(Date.parse("2026-12-31T13:30:00Z"));
  });
  it("a category heading (no time, no due date) is never offered", () => {
    expect(shape({ tasks: [task("head", { name: "WEBSITE" })] })).toEqual([]);
  });
  it("still returns a task already on the page, marked as outside the month", () => {
    const t = task("a", { due_date: at("2027-02-01T01:00:00Z") });
    expect(shape({ tasks: [t], keepIds: ["a"] })).toMatchObject([{ id: "a", inMonth: false }]);
  });
});

describe("hours and status", () => {
  it("hours are billable only, summed once even if ClickUp lists the task twice", () => {
    const [t] = shape({ tasks: [task("a"), task("a")], entries: [entry("a", 60), entry("a", 30), entry("a", 45, false)] });
    expect(t).toMatchObject({ hours: 1.5, loggedHours: 2.25 });
  });
  it("no time logged is null hours, not zero", () => {
    expect(shape({ tasks: [task("a", { due_date: at("2026-12-20T01:00:00Z") })] })[0].hours).toBeNull();
  });
  it("maps PG's own statuses", () => {
    const s = (status, type = "custom") => goalStatus({ status: { status, type } }, "2026-12");
    expect(s("to do", "open")).toBe("scheduled");
    expect(s("commenced/ in progress")).toBe("in_progress");
    expect(s("internal/ peer review")).toBe("in_review");
    expect(s("with client/ 3rd party")).toBe("with_client");
    expect(s("on hold/ blocked")).toBe("blocked");
  });
  it("a task finished after the month ended was not done in that month", () => {
    const t = { status: closed, date_closed: at("2026-12-03T01:00:00Z") };
    expect(goalStatus(t, "2026-11")).toBe("in_progress");
    expect(goalStatus(t, "2026-12")).toBe("done");
  });
  it("keeps the hours of a task ClickUp won't show, and says the status is unknown", () => {
    expect(shape({ entries: [entry("gone123", 60)] })).toMatchObject([{ title: "Logged gone123", hours: 1, statusKnown: false }]);
  });
  it("reads the service by option id or by orderindex", () => {
    expect(serviceOf(task("a"))).toBe("Social Media");
    expect(serviceOf({ custom_fields: [{ ...SERVICE, value: 10 }] })).toBe("EDM Management");
    expect(serviceOf({ custom_fields: [{ ...SERVICE }] })).toBeNull();
  });
});

describe("merging into the month", () => {
  const t = { id: "86d4aug67", title: "New name", service: "Social Media", status: "done", statusKnown: true, hours: 2, date: "2026-12-10", inMonth: true };
  const mine = { id: "u", ref: "86d4aug67", title: "Old", stream: "Organic", hours: 1, status: "scheduled", targetId: "t9", date: null };
  it("updates ClickUp's fields and leaves the person's own choices alone", () => {
    expect(refreshActivities([mine], [t])[0]).toEqual({ id: "u", ref: "86d4aug67", title: "New name", stream: "Organic", hours: 2, status: "done", targetId: "t9", date: "2026-12-10" });
  });
  it("leaves typed activities and tasks ClickUp no longer returns untouched", () => {
    const typed = { id: "x", ref: null, title: "Typed" };
    expect(refreshActivities([typed, mine], [])).toEqual([typed, mine]);
  });
  it("a guessed status never overwrites a known one", () => {
    expect(refreshActivities([{ ...mine, status: "done" }], [{ ...t, status: "in_progress", statusKnown: false }])[0].status).toBe("done");
  });
  it("never offers a task twice, or one from another month", () => {
    expect(tasksNotOnPage([mine], [t])).toEqual([]);
    expect(tasksNotOnPage([], [t, { ...t, id: "b", inMonth: false }])).toEqual([t]);
  });
  it("suggests a target only when exactly one is on that workstream", () => {
    const a = { id: "1", stream: "social media " }, b = { id: "2", stream: "Social Media" };
    expect(suggestedTargetId(t, [a])).toBe("1");
    expect(suggestedTargetId(t, [a, b])).toBeNull();
    expect(suggestedTargetId({ service: null }, [{ id: "3", stream: null }])).toBeNull();
    expect(activityFromTask(t, [a])).toMatchObject({ ref: "86d4aug67", targetId: "1", stream: "Social Media" });
  });
  it("doesn't save rows nobody filled in", () => {
    const r = withoutBlankRows({ targets: [{ title: "" }, { title: "A" }], activities: [{ title: " ", ref: "" }] });
    expect(r).toEqual({ targets: [{ title: "A" }], activities: [] });
  });
  it("tells a ClickUp id from a typed reference", () => {
    expect(isTaskId("14ynqxzq7cg")).toBe(true);
    for (const x of ["CU-415", "", null, "newsletter"]) expect(isTaskId(x)).toBe(false);
  });
});

it("offers last month, this month and next, across a year end", () => {
  expect(openMonths("2026-12")).toEqual(["2026-11", "2026-12", "2027-01"]);
});
