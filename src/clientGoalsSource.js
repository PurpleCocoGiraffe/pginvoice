// Client Goals — where a month's goals come from.
//
// THIS FILE IS THE SWAP POINT, exactly as adReportSource.js is for Ad
// Reporting. The module never talks to a database itself: it calls
// loadGoalReport() / saveGoalReport() and renders whatever comes back.
//
// Two sources, in priority order per client+month:
//
//   1. stored      — the month as entered in the app, from Supabase
//                    (pginvoice_client_goals and its two child tables, via
//                    clientGoalsSync.js). Goals are shared team data: the
//                    consultant agrees them with the client, a coordinator
//                    delivers against them, and the WIP is prepped off them,
//                    so they are read by everyone on the admin tier rather
//                    than living in whoever's browser typed them.
//   2. placeholder — the shipped sample month, so the module is explorable
//                    before any real client has goals on file. Always labelled
//                    as placeholder in the UI, and only ever offered for its
//                    own fictional client -- never substituted for a real one.
//
// WHAT IS STILL NOT WIRED UP, and why it isn't guessed at here:
//
// The activities are entered by hand. They describe ClickUp tasks, and this
// app does sync ClickUp -- but it syncs TIME ENTRIES
// (pginvoice_clickup_entries: folder, task, minutes, user, billable). A task's
// status, and which target it serves, are not in that table. Filling the
// activity list automatically therefore still needs one decision that cannot
// be made from in here: how a ClickUp task is pinned to a target. A custom
// field on the task is the obvious candidate, since it keeps the link where
// the work is; the alternative is mapping by list or tag. Until then the
// activities are typed in, which is why `clickup_id` is a free-text reference
// rather than a foreign key to anything.

import {
  normalizeGoalReport, emptyGoalReport, normalizeTarget, normalizeActivity,
} from "./clientGoalsData.js";
import {
  fetchGoalMonths, fetchGoalReport, saveGoalReport as saveRows,
  deleteGoalReport as deleteRows, loadGoalEngagement, isMissingGoalsTable,
} from "./clientGoalsSync.js";
import {
  PLACEHOLDER_GOAL_REPORTS, PLACEHOLDER_GOAL_CLIENTS, PLACEHOLDER_GOAL_MONTH,
} from "./clientGoalsPlaceholder.js";

export const GOAL_SOURCE_STORED = "stored";
export const GOAL_SOURCE_PLACEHOLDER = "placeholder";

export const GOAL_SOURCE_LABELS = {
  [GOAL_SOURCE_STORED]: "Entered in Purple Giraffe",
  [GOAL_SOURCE_PLACEHOLDER]: "Placeholder data",
};

export const isPlaceholderClient = (client) => PLACEHOLDER_GOAL_CLIENTS.includes(client);

// The module can be deployed before its migration is applied. That case reads
// as "not set up yet" -- the sample month and an honest banner -- rather than
// as a failed load, which is what every OTHER error is. Those still throw: a
// transient failure must never be dressed up as "no goals on file".
export const GOALS_NOT_DEPLOYED = "not_deployed";
let notDeployed = false;
export const goalsTableMissing = () => notDeployed;

async function readMonths() {
  try {
    const rows = await fetchGoalMonths();
    notDeployed = false;
    return rows;
  } catch (e) {
    if (!isMissingGoalsTable(e)) throw e;
    notDeployed = true;
    return [];
  }
}

// ---- the pickers -----------------------------------------------------------

// Every client we hold goals for, plus the sample. Throws if the table can't be
// read: a transient failure must not look like "no goals on file", which is
// what sent capacityStore's loadState over its own data once.
export async function goalClients() {
  const rows = await readMonths();
  const names = [];
  for (const r of rows) if (!names.includes(r.client)) names.push(r.client);
  for (const c of PLACEHOLDER_GOAL_CLIENTS) if (!names.includes(c)) names.push(c);
  return names;
}

// Every month on file for a client, newest first, plus the current month so a
// month with nothing in it yet can still be opened and filled in.
export async function goalMonthsFor(client, currentMonth) {
  const months = new Set();
  for (const r of await readMonths()) if (r.client === client) months.add(r.month);
  for (const m of Object.keys(PLACEHOLDER_GOAL_REPORTS[client] || {})) months.add(m);
  if (currentMonth) months.add(currentMonth);
  return [...months].sort().reverse();
}

// ---- reading ---------------------------------------------------------------

export async function loadGoalReport(client, month) {
  let stored = null;
  try {
    stored = await fetchGoalReport(client, month);
  } catch (e) {
    if (!isMissingGoalsTable(e)) throw e;
    notDeployed = true;
  }
  if (stored) return { report: stored, source: GOAL_SOURCE_STORED };

  const sample = PLACEHOLDER_GOAL_REPORTS[client]?.[month];
  if (sample) return { report: normalizeGoalReport(sample), source: GOAL_SOURCE_PLACEHOLDER };

  // Nothing for this client-month. An empty month, honestly empty -- the
  // sample is never substituted for a client it does not belong to. Its
  // engagement line still comes from the client record, so a brand-new month
  // already knows the package it is being delivered against.
  const empty = emptyGoalReport(client, month);
  if (isPlaceholderClient(client)) return { report: empty, source: null };
  let engagement = { agreedHours: null, lead: null };
  try {
    engagement = await loadGoalEngagement(client, month);
  } catch {
    // The client record is a nicety here, not the month itself. Failing to
    // read it leaves the hours and lead as "n/a" rather than blanking the page.
  }
  return {
    report: { ...empty, engagement: { ...empty.engagement, ...engagement } },
    source: null,
  };
}

// ---- writing ---------------------------------------------------------------

export async function saveGoalReport(report) {
  const saved = await saveRows(report);
  return { report: saved, source: GOAL_SOURCE_STORED };
}

export async function deleteGoalReport(client, month) {
  await deleteRows(client, month);
}

// A starting point for a month with nothing on file. The sample month can be
// copied into a real client as a template -- its targets and activities come
// across with their own ids stripped, so saving creates new rows rather than
// trying to update the sample's.
export function templateFromPlaceholder(client, month, engagement = {}) {
  const sample = PLACEHOLDER_GOAL_REPORTS[PLACEHOLDER_GOAL_CLIENTS[0]]?.[PLACEHOLDER_GOAL_MONTH];
  if (!sample) return emptyGoalReport(client, month);
  const idMap = new Map();
  const targets = (sample.targets || []).map((t, i) => {
    const next = normalizeTarget({ ...t, id: `t${i + 1}` }, i);
    idMap.set(t.id, next.id);
    return next;
  });
  return normalizeGoalReport({
    client, month, placeholder: false,
    northStar: sample.northStar,
    engagement: { ...sample.engagement, ...engagement },
    targets,
    activities: (sample.activities || []).map((a, i) => normalizeActivity({
      ...a, id: `a${i + 1}`, ref: a.ref ?? a.id,
      targetId: a.targetId ? idMap.get(a.targetId) ?? null : null,
    }, i)),
  });
}

export const DEFAULT_GOAL_CLIENT = PLACEHOLDER_GOAL_CLIENTS[0];
export const DEFAULT_GOAL_MONTH = PLACEHOLDER_GOAL_MONTH;
