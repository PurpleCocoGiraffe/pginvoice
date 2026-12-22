// Client Goals — where a month's goals come from.
//
// THIS FILE IS THE SWAP POINT, exactly as adReportSource.js is for Ad
// Reporting. The module never talks to a database: it calls loadGoalReport()
// and saveGoalReport() and renders whatever comes back.
//
// Two sources, in priority order per client+month:
//
//   1. manual      — targets and activities entered in the app. A person who
//                    agreed the targets with the client outranks anything
//                    inferred.
//   2. placeholder — the shipped sample month, so the module is explorable
//                    before anything is wired up. Always labelled as
//                    placeholder in the UI, never passed off as real figures.
//
// WHAT IS NOT WIRED UP YET, and why it isn't guessed at here:
//
// The activities are ClickUp tasks, and this app already syncs ClickUp -- but
// it syncs TIME ENTRIES (pginvoice_clickup_entries: folder, task, minutes,
// user, billable). A task's status, its list, and which target it serves are
// not in that table, and the targets themselves exist nowhere at all. Filling
// this from live data therefore needs two things settled first, neither of
// which can be decided from in here:
//
//   - a table for the targets (shape, and an RLS policy -- goals are shared
//     team data, so they belong in Postgres, not in one browser), and
//   - a decision on how an activity is pinned to a target. A ClickUp custom
//     field on the task is the obvious candidate, since it keeps the link
//     where the work is; the alternative is mapping it here by list or tag.
//
// Until then manual entries persist to localStorage, so they live in ONE
// browser. That is a real limitation, not a design choice, and it is the first
// thing to fix. When the table exists, only saveManualGoals / loadManualGoals
// below change -- nothing in the module or the maths does.

import { CLIENT_GOALS_MANUAL_KEY } from "./storageKeys.js";
import { normalizeGoalReport, emptyGoalReport } from "./clientGoalsData.js";
import {
  PLACEHOLDER_GOAL_REPORTS, PLACEHOLDER_GOAL_CLIENTS, PLACEHOLDER_GOAL_MONTH,
} from "./clientGoalsPlaceholder.js";

export const GOAL_SOURCE_MANUAL = "manual";
export const GOAL_SOURCE_PLACEHOLDER = "placeholder";

export const GOAL_SOURCE_LABELS = {
  [GOAL_SOURCE_MANUAL]: "Entered in Purple Giraffe",
  [GOAL_SOURCE_PLACEHOLDER]: "Placeholder data",
};

// ---- manual entries (localStorage, for now) --------------------------------

export function loadManualGoals() {
  try {
    const raw = localStorage.getItem(CLIENT_GOALS_MANUAL_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    // Unreadable storage is "nothing entered yet", never a thrown module.
    return {};
  }
}

export function saveManualGoals(all) {
  localStorage.setItem(CLIENT_GOALS_MANUAL_KEY, JSON.stringify(all));
}

export function saveGoalReport(report) {
  const normalized = normalizeGoalReport({ ...report, placeholder: false });
  if (!normalized.client || !normalized.month) throw new Error("A goals month needs a client and a month.");
  const all = loadManualGoals();
  all[normalized.client] = { ...(all[normalized.client] || {}), [normalized.month]: normalized };
  saveManualGoals(all);
  return normalized;
}

export function deleteGoalReport(client, month) {
  const all = loadManualGoals();
  if (all[client]) {
    delete all[client][month];
    if (!Object.keys(all[client]).length) delete all[client];
    saveManualGoals(all);
  }
}

// ---- reading ---------------------------------------------------------------

// Every client we hold goals for: manual first, then the sample.
export function goalClients() {
  const manual = Object.keys(loadManualGoals());
  const names = [...manual];
  for (const c of PLACEHOLDER_GOAL_CLIENTS) if (!names.includes(c)) names.push(c);
  return names;
}

// Every month we hold for a client, newest first, plus the current month so a
// month with nothing in it yet can still be opened and filled in.
export function goalMonthsFor(client, currentMonth) {
  const months = new Set();
  for (const m of Object.keys(loadManualGoals()[client] || {})) months.add(m);
  for (const m of Object.keys(PLACEHOLDER_GOAL_REPORTS[client] || {})) months.add(m);
  if (currentMonth) months.add(currentMonth);
  return [...months].sort().reverse();
}

export function loadGoalReport(client, month) {
  const manual = loadManualGoals()[client]?.[month];
  if (manual) return { report: normalizeGoalReport(manual), source: GOAL_SOURCE_MANUAL };

  const sample = PLACEHOLDER_GOAL_REPORTS[client]?.[month];
  if (sample) return { report: normalizeGoalReport(sample), source: GOAL_SOURCE_PLACEHOLDER };

  // Nothing for this client-month. An empty month, honestly empty -- the
  // sample is never substituted for a client it does not belong to.
  return { report: emptyGoalReport(client, month), source: null };
}

export const DEFAULT_GOAL_CLIENT = PLACEHOLDER_GOAL_CLIENTS[0];
export const DEFAULT_GOAL_MONTH = PLACEHOLDER_GOAL_MONTH;
