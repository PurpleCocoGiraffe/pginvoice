// Client Goals — the pure shape-and-maths layer. No React, no network.
//
// THE RULE THIS MODULE IS BUILT ON: nothing is stored twice. A month holds two
// lists -- the targets agreed with the client, and the ClickUp activities
// delivered against them -- and EVERY other figure on the page is derived from
// those: the parent goal's roll-up percentage, each target's progress, the
// activity and hour totals, the per-stream breakdown, package utilisation, the
// weekly trend and the health pill.
//
// That is deliberate, and it is what the design mockup did not do. The mockup
// wrote the parent goal's 83% as text, and separately wrote four target
// percentages that happen to average 82.5%, and separately wrote "18
// activities · 18.5h" beside a list of activities whose hours also happen to
// add to 18.5. Three hand-kept copies of the same arithmetic is three chances
// for a client-facing page to contradict itself -- the same trap Ad Reporting
// was rebuilt to avoid.
//
// Nulls: a figure we were not given is null and prints as "n/a". It is never 0,
// and a ratio with a zero or missing denominator is null rather than 0 or
// Infinity. A target with no measurable progress simply does not pull the
// parent roll-up around.

import { monthOffsetFor, adelaideDayOfMonth } from "./dateMath.js";
import { fmtMoney } from "./m3Format.js";

// ---- vocabulary ------------------------------------------------------------
// The four kinds of target, matching the design. How each one measures
// progress is the whole difference between them:
//
//   number     — a count of deliverables against a goal ("4 posts"). Measured
//                from the linked activities that are done, unless someone
//                reports a figure the tasks can't know (leads, bookings).
//   tasks      — "all the linked work finished". Always from the activities.
//   currency   — money attributed. Cannot be derived from a task list, so this
//                is the one kind that must carry a reported figure.
//   true_false — a milestone: shipped, or not.
export const TARGET_KINDS = ["number", "tasks", "currency", "true_false"];
export const TARGET_KIND_LABELS = {
  number: "Number", tasks: "Tasks", currency: "Currency", true_false: "True / False",
};

export const ACTIVITY_STATES = {
  done: "Done", in_progress: "In progress", in_review: "In review", with_client: "With client",
  scheduled: "Scheduled", blocked: "Blocked",
};
// Only `done` counts as delivered. "In progress" is not a half-deliverable:
// counting it would make every target creep upward without anything shipping.
export const isDelivered = (a) => a?.status === "done";

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const str = (v) => (v === null || v === undefined ? null : String(v).trim() || null);
const ratio = (top, bottom) => (top === null || bottom === null || bottom === 0 ? null : top / bottom);
const round2 = (v) => (v === null ? null : Math.round(v * 100) / 100);

// ---- normalising -----------------------------------------------------------

export function normalizeActivity(raw, i = 0) {
  return {
    id: str(raw?.id) || `A${i + 1}`,
    // The ClickUp reference shown beside the task. It defaults to the id,
    // because in the sample month the id IS the reference ("CU-415"); a row
    // from the database passes its own `ref` (often null) and keeps its uuid
    // id for React, so a uuid never appears where a reference belongs.
    ref: "ref" in Object(raw) ? str(raw.ref) : str(raw?.id),
    title: str(raw?.title) || "Untitled",
    stream: str(raw?.stream),
    hours: num(raw?.hours),
    status: ACTIVITY_STATES[raw?.status] ? raw.status : "scheduled",
    // Which target this work counts towards. null = real client work that
    // isn't pinned to one of this month's targets; it still counts in the
    // activity and hour totals, because we did do it.
    targetId: str(raw?.targetId),
    date: str(raw?.date),
  };
}

export function normalizeTarget(raw, i = 0) {
  const kind = TARGET_KINDS.includes(raw?.kind) ? raw.kind : "tasks";
  return {
    id: str(raw?.id) || `T${i + 1}`,
    kind,
    title: str(raw?.title) || "Untitled target",
    stream: str(raw?.stream),
    goal: num(raw?.goal),
    unit: str(raw?.unit),
    // A reported figure, for what a task list cannot tell us. Left null for
    // `tasks`, and normally null for `number` too.
    reported: num(raw?.reported),
  };
}

export function normalizeGoalReport(raw) {
  const e = raw?.engagement || {};
  return {
    client: str(raw?.client),
    month: str(raw?.month),
    placeholder: raw?.placeholder === true,
    engagement: {
      plan: str(e.plan),
      agreedHours: num(e.agreedHours),
      fee: num(e.fee),
      lead: str(e.lead),
      cadence: str(e.cadence),
      clickupRef: str(e.clickupRef),
    },
    // What the retainer is ultimately for. One sentence, in the client's words.
    northStar: str(raw?.northStar),
    targets: (raw?.targets || []).map(normalizeTarget),
    activities: (raw?.activities || []).map(normalizeActivity),
  };
}

export const emptyGoalReport = (client, month) =>
  normalizeGoalReport({ client, month, targets: [], activities: [] });

// ---- a target's progress ---------------------------------------------------
// Returns { current, goal, pct, label } with pct null when it cannot be
// measured. pct is NOT clamped -- 5 posts against a goal of 4 is 125%, and the
// page should be able to say so; it is the progress BAR that clamps.

export function targetProgress(target, linked = []) {
  const done = linked.filter(isDelivered).length;
  const total = linked.length;

  if (target.kind === "tasks") {
    const pct = ratio(done, total);
    return { current: done, goal: total || null, pct, label: total ? `${done} / ${total} tasks` : null };
  }

  if (target.kind === "true_false") {
    // Shipped when every piece of linked work is done. With nothing linked
    // there is no evidence either way, so it is unmeasured rather than "no".
    if (!total) return { current: null, goal: null, pct: null, label: null };
    const shipped = done === total;
    return { current: shipped ? 1 : 0, goal: 1, pct: shipped ? 1 : 0, label: shipped ? "Done" : "Not yet" };
  }

  if (target.kind === "currency") {
    const pct = ratio(target.reported, target.goal);
    const label = target.reported === null || target.goal === null
      ? null : `${fmtMoney(target.reported)} / ${fmtMoney(target.goal)}`;
    return { current: target.reported, goal: target.goal, pct, label };
  }

  // number: a reported figure wins over the task count -- someone who read the
  // ad account knows the booking count, and the task list never will.
  const current = target.reported !== null ? target.reported : (total ? done : null);
  const pct = ratio(current, target.goal);
  const unit = target.unit ? ` ${target.unit}` : "";
  const label = current === null || target.goal === null ? null : `${current} / ${target.goal}${unit}`;
  return { current, goal: target.goal, pct, label };
}

// ---- pace and health -------------------------------------------------------

// How much of the month has gone, 0..1. A month already past is 1 and a future
// month is 0, so a closed month is judged against the whole month and a month
// that hasn't started isn't judged as "behind" on day zero.
export function monthElapsed(month, now = new Date()) {
  const offset = monthOffsetFor(month, now);
  if (offset === null || offset === undefined || Number.isNaN(offset)) return null;
  if (offset > 0) return 1;
  if (offset < 0) return 0;
  const [y, m] = String(month).split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Math.min(1, adelaideDayOfMonth(now) / days);
}

// Comparing anything to "where we should be by now" needs a tolerance, or every
// client reads as off-track for most of the month. Ten points either way.
const PACE_TOLERANCE = 0.1;

export function paceAgainst(share, elapsed) {
  if (share === null || elapsed === null) return null;
  const gap = share - elapsed;
  if (gap > PACE_TOLERANCE) return { key: "ahead", label: "Ahead of plan", gap };
  if (gap < -PACE_TOLERANCE) return { key: "behind", label: "Behind plan", gap };
  return { key: "on", label: "On pace", gap };
}

// The health pill. Derived, not typed: a stored "Healthy" is one more copy of
// the same judgement, free to disagree with the figures right beside it.
export function healthFor(parentPct, elapsed) {
  if (parentPct === null || elapsed === null) return null;
  const gap = parentPct - elapsed;
  if (gap >= -0.05) return { key: "healthy", label: "Healthy" };
  if (gap >= -0.2) return { key: "watch", label: "Needs a push" };
  return { key: "risk", label: "At risk" };
}

// Package hours used against hours agreed.
export function utilisationFor(hoursUsed, agreedHours, elapsed) {
  const pct = ratio(hoursUsed, agreedHours);
  return {
    used: hoursUsed,
    agreed: agreedHours,
    pct,
    remaining: agreedHours === null || hoursUsed === null ? null : round2(agreedHours - hoursUsed),
    pace: paceAgainst(pct, elapsed),
  };
}

// ---- the weekly trend ------------------------------------------------------
// Cumulative share of the month's deliverables completed, week by week. It is
// the one thing on the hero card that isn't a single number, and it is derived
// from the activities' own dates -- an activity with no date simply isn't
// plotted, rather than being dropped into week 1 and bending the line.
// Four buckets, always: a month is reported in quarters here, not in calendar
// weeks. Dividing 31 days into sevens leaves a three-day "W5" that the line
// flattens out on, which reads as a stall rather than as a short week.
export const WEEKS = 4;
export const WEEK_LABELS = ["W1", "W2", "W3", "W4"];

export function weeklyTrend(activities, month) {
  const dated = activities.filter((a) => a.date && String(a.date).startsWith(`${month}-`));
  if (!dated.length || !/^\d{4}-\d{2}$/.test(month || "")) return { points: [], labels: [] };
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const total = activities.length;
  const points = [];
  for (let w = 0; w < WEEKS; w++) {
    const until = Math.round((days * (w + 1)) / WEEKS);
    const doneBy = dated.filter((a) => isDelivered(a) && Number(String(a.date).slice(8, 10)) <= until).length;
    points.push(ratio(doneBy, total));
  }
  return { points, labels: WEEK_LABELS.slice(0, points.length) };
}

// ---- the view --------------------------------------------------------------

export function buildGoalsView(rawReport, now = new Date()) {
  const report = normalizeGoalReport(rawReport);
  const { targets, activities, month } = report;

  const byTarget = new Map(targets.map((t) => [t.id, []]));
  for (const a of activities) if (a.targetId && byTarget.has(a.targetId)) byTarget.get(a.targetId).push(a);

  const targetViews = targets.map((t) => {
    const linked = byTarget.get(t.id) || [];
    const progress = targetProgress(t, linked);
    return {
      ...t, ...progress,
      kindLabel: TARGET_KIND_LABELS[t.kind],
      linked,
      linkedCount: linked.length,
      doneCount: linked.filter(isDelivered).length,
      hours: sumHours(linked),
    };
  });

  // The parent goal is the mean of the targets that can be measured. Targets
  // that can't are left out of the average entirely rather than counted as
  // zero -- an unmeasured target is not a failed one.
  const measured = targetViews.map((t) => t.pct).filter((p) => p !== null);
  const parentPct = measured.length ? measured.reduce((a, b) => a + b, 0) / measured.length : null;

  const streams = streamBreakdown(activities, targetViews);
  const hoursTotal = sumHours(activities);
  const elapsed = monthElapsed(month, now);

  return {
    client: report.client,
    month,
    placeholder: report.placeholder,
    engagement: report.engagement,
    northStar: report.northStar,

    targets: targetViews,
    targetCount: targetViews.length,
    parentPct,
    // How much of the delivered work is pinned to a target. The gap between
    // this and the activity count is the work that isn't serving a stated goal
    // -- worth being able to see, not worth hiding.
    linkedCount: activities.filter((a) => a.targetId && byTarget.has(a.targetId)).length,

    activities,
    activityCount: activities.length,
    hoursTotal,
    streams,
    streamCount: streams.length,

    utilisation: utilisationFor(hoursTotal, report.engagement.agreedHours, elapsed),
    trend: weeklyTrend(activities, month),
    elapsed,
    health: healthFor(parentPct, elapsed),
  };
}

function sumHours(list) {
  const known = list.map((a) => a.hours).filter((h) => h !== null);
  return known.length ? round2(known.reduce((a, b) => a + b, 0)) : null;
}

// Per-workstream rollup, in order of volume. Each stream names the target its
// work serves, where it serves exactly one -- a stream spread across two
// targets names neither, rather than picking one and being quietly wrong.
export function streamBreakdown(activities, targetViews = []) {
  const order = [];
  const map = new Map();
  for (const a of activities) {
    const name = a.stream || "Unassigned";
    if (!map.has(name)) { map.set(name, { name, count: 0, doneCount: 0, hours: [], targetIds: new Set() }); order.push(name); }
    const s = map.get(name);
    s.count += 1;
    if (isDelivered(a)) s.doneCount += 1;
    if (a.hours !== null) s.hours.push(a.hours);
    if (a.targetId) s.targetIds.add(a.targetId);
  }
  const index = new Map(targetViews.map((t, i) => [t.id, { ...t, position: i + 1 }]));
  return order.map((name) => {
    const s = map.get(name);
    const ids = [...s.targetIds].filter((id) => index.has(id));
    const only = ids.length === 1 ? index.get(ids[0]) : null;
    return {
      name,
      count: s.count,
      doneCount: s.doneCount,
      hours: s.hours.length ? round2(s.hours.reduce((a, b) => a + b, 0)) : null,
      // "Target 02 · Tasks", or "Parent goal" for a stream serving no target.
      targetLabel: only
        ? `Target ${String(only.position).padStart(2, "0")} · ${only.kindLabel}`
        : ids.length ? `${ids.length} targets` : "Parent goal",
      targetId: only ? only.id : null,
      // The stream's own measure where that measure is a count, so the
      // activities panel and the target card can't state different progress.
      // A milestone's "Done" is a state, not a count of deliverables, so a
      // stream serving one of those still reports how much work it holds.
      measure: only && only.label && (only.kind === "number" || only.kind === "tasks")
        ? only.label : `${s.count} ${s.count === 1 ? "task" : "tasks"}`,
      complete: s.count > 0 && s.doneCount === s.count,
    };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ---- the WIP note ----------------------------------------------------------
// What the "Prep WIP" button puts on the clipboard: the month's state as plain
// text, ready to paste into an agenda. Plain hyphens, never em dashes, and
// "n/a" for anything missing -- the same rules as the PDF exports.
export function wipNote(view) {
  const pct = (p) => (p === null ? "n/a" : `${Math.round(p * 100)}%`);
  const lines = [];
  lines.push(`${view.client || "Client"} - ${view.month || ""} goals`.trim());
  if (view.northStar) lines.push(`North star: ${view.northStar}`);
  lines.push(`Overall: ${pct(view.parentPct)} across ${view.targetCount} target${view.targetCount === 1 ? "" : "s"}`);
  lines.push("");
  for (const [i, t] of view.targets.entries()) {
    lines.push(`${i + 1}. ${t.title} - ${t.label || "not measured"} (${pct(t.pct)})`);
    const outstanding = t.linked.filter((a) => !isDelivered(a));
    for (const a of outstanding) lines.push(`   outstanding: ${a.ref ? `${a.ref} ` : ""}${a.title} [${ACTIVITY_STATES[a.status]}]`);
  }
  lines.push("");
  const u = view.utilisation;
  lines.push(`Hours: ${u.used === null ? "n/a" : u.used} of ${u.agreed === null ? "n/a" : u.agreed} used`
    + (u.remaining === null ? "" : `, ${u.remaining} remaining`)
    + (u.pace ? ` (${u.pace.label})` : ""));
  lines.push(`Activities: ${view.activityCount} across ${view.streamCount} workstream${view.streamCount === 1 ? "" : "s"}`);
  return lines.join("\n");
}
