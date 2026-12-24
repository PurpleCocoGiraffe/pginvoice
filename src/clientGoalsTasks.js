// Client Goals: bringing ClickUp tasks into a month's activities.
//
// The pure half (matching and merging) plus the one call to the clickup-goal-tasks Edge
// Function, which holds the ClickUp key. Which tasks belong to a month, and how a ClickUp
// status maps to ours, is decided there (supabase-functions/_shared/goalTasks.ts).

import { supabase } from "./supabaseClient.js";
import { functionErrorMessage } from "./clickupSync.js";

// A real ClickUp task id ("86d4aug67"), as opposed to a hand-typed reference ("CU-415").
const TASK_ID_RE = /^(?=.*\d)[a-z0-9]{7,20}$/i;
export const isTaskId = (ref) => TASK_ID_RE.test(String(ref || ""));
export const taskUrl = (ref) => (isTaskId(ref) ? `https://app.clickup.com/t/${ref}` : null);

const key = (s) => String(s ?? "").trim().toLowerCase();

// The target a task counts towards by default: the only one on its workstream. Two
// targets on one workstream is a question for a person, not a coin toss.
export function suggestedTargetId(task, targets) {
  if (!key(task.service)) return null;
  const matches = (targets || []).filter((t) => key(t.stream) === key(task.service));
  return matches.length === 1 ? matches[0].id : null;
}

// What ClickUp knows better than we do. Everything else on an activity is ours.
const fromTask = (t) => ({ title: t.title, hours: t.hours, status: t.status, date: t.date });

// Refreshes the activities that came from ClickUp. The target a person pinned, the
// workstream they set and anything typed by hand are left alone, as is a task ClickUp no
// longer returns: the work was still done. A guessed status never replaces a known one.
export function refreshActivities(activities, tasks) {
  const byId = new Map((tasks || []).map((t) => [t.id, t]));
  return activities.map((a) => {
    const t = byId.get(a.ref);
    if (!t) return a;
    const next = { ...a, ...fromTask(t), stream: a.stream || t.service };
    return t.statusKnown ? next : { ...next, status: a.status, date: a.date };
  });
}

export function tasksNotOnPage(activities, tasks) {
  const have = new Set(activities.map((a) => a.ref).filter(Boolean));
  return (tasks || []).filter((t) => t.inMonth && !have.has(t.id));
}

export const activityFromTask = (t, targets) => ({
  id: `cu-${t.id}`, ref: t.id, ...fromTask(t), stream: t.service, targetId: suggestedTargetId(t, targets),
});

// The editor opens on an empty row of each. One nobody filled in is not a target or a
// piece of work, and saving it used to put an "Untitled" on the client's page.
export const isBlankRow = (r) => !key(r.title) && !key(r.ref);
export const withoutBlankRows = (report) => ({
  ...report,
  targets: report.targets.filter((t) => !isBlankRow(t)),
  activities: report.activities.filter((a) => !isBlankRow(a)),
});

export async function fetchGoalTasks(client, month, activities = []) {
  const taskIds = activities.map((a) => a.ref).filter(isTaskId);
  const { data, error } = await supabase.functions.invoke("clickup-goal-tasks", { body: { client, month, taskIds } });
  if (error) {
    // Both of these are what a function that hasn't been deployed looks like from here.
    if (error.name === "FunctionsFetchError" || error.context?.status === 404 && !(await isOurs(error))) {
      throw new Error("The ClickUp link couldn't be reached. If it's new, the clickup-goal-tasks function still needs deploying.");
    }
    throw new Error(await functionErrorMessage(error));
  }
  if (!data?.ok) throw new Error(data?.error || "ClickUp didn't return a task list.");
  return data;
}

// Our own 404 (client not on the roster) carries { ok: false }; the platform's doesn't.
async function isOurs(error) {
  try { return (await error.context.clone().json())?.ok === false; } catch { return false; }
}
