// Client Goals <-> Supabase (pginvoice_client_goals + _targets + _activities,
// supabase-migrations/20261222_client_goals.sql).
//
// Writers throw, like clientsSync.js: a goals month that silently failed to
// save is worse than one that visibly didn't.
//
// WHAT IS AND ISN'T STORED. The row shape is the module's own shape, so the
// mapping below is nearly one-for-one -- with one deliberate exception. The
// month's agreed hours and the account lead are NOT columns here: they already
// live on pginvoice_clients (agreed_hours, dated through pginvoice_client_events;
// consultant), which is where Client Invoicing and Client Accruals read them. A
// second copy would be free to drift, so loadGoalEngagement() below reads them
// from there instead, replaying the type history with typeForMonth so a past
// month shows the package it was actually on rather than today's.
//
// Nothing derived is stored at all -- no percentage, health, pace or total.
// clientGoalsData.js computes every one of those from the two lists.

import { supabase } from "./supabaseClient.js";
import { typeForMonth } from "./clientsSync.js";
import { normalizeGoalReport } from "./clientGoalsData.js";

const GOALS = "pginvoice_client_goals";
const TARGETS = "pginvoice_client_goal_targets";
const ACTIVITIES = "pginvoice_client_goal_activities";

// A row the database has given an id to. Anything else -- "t1" from the sample
// month, or a draft row added in the editor -- is new and needs inserting.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isSavedId = (id) => UUID_RE.test(String(id || ""));

// PostgREST's answer when the migration hasn't been applied to this project
// yet. Worth telling apart from a real failure: the frontend can ship before
// the migration lands, and "the table isn't there" should read as "not
// deployed yet", not as "your goals failed to load".
export function isMissingGoalsTable(error) {
  const code = error?.code || "";
  const msg = String(error?.message || "");
  return code === "42P01" || code === "PGRST205"
    || /pginvoice_client_goal/.test(msg) && /does not exist|schema cache/i.test(msg);
}

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const str = (v) => (v === null || v === undefined ? null : String(v).trim() || null);

// ---- rows -> the module's shape -------------------------------------------

export function rowsToReport({ goal, targets = [], activities = [] }, engagement = {}) {
  return normalizeGoalReport({
    client: goal?.client ?? null,
    month: goal?.month_key ?? null,
    placeholder: false,
    northStar: goal?.north_star ?? null,
    engagement: {
      // From the goals row: the things that exist nowhere else.
      plan: goal?.plan ?? null,
      cadence: goal?.cadence ?? null,
      fee: num(goal?.monthly_fee),
      clickupRef: goal?.clickup_ref ?? null,
      // From pginvoice_clients, never stored twice.
      agreedHours: engagement.agreedHours ?? null,
      lead: engagement.lead ?? null,
    },
    targets: [...targets]
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.id).localeCompare(String(b.id)))
      .map((t) => ({
        id: t.id,
        kind: t.kind,
        title: t.title,
        stream: t.stream,
        goal: num(t.goal_value),
        unit: t.unit,
        reported: num(t.reported),
      })),
    activities: activities.map((a) => ({
      id: a.id,
      // The ClickUp reference is its own field: the row's id is a uuid, and
      // showing that where "CU-415" belongs would be worse than showing nothing.
      ref: a.clickup_id ?? null,
      title: a.title,
      stream: a.stream,
      hours: num(a.hours),
      status: a.status,
      targetId: a.target_id ?? null,
      date: a.activity_date ?? null,
    })),
  });
}

// ---- the module's shape -> rows -------------------------------------------

export const goalRowFrom = (r) => ({
  client: r.client,
  month_key: r.month,
  north_star: str(r.northStar),
  plan: str(r.engagement?.plan),
  cadence: str(r.engagement?.cadence),
  monthly_fee: num(r.engagement?.fee),
  clickup_ref: str(r.engagement?.clickupRef),
});

export const targetRowFrom = (t, i, client, month) => ({
  client, month_key: month,
  position: i,
  kind: t.kind,
  title: str(t.title) || "Untitled target",
  stream: str(t.stream),
  goal_value: num(t.goal),
  unit: str(t.unit),
  reported: num(t.reported),
});

export const activityRowFrom = (a, client, month, targetId) => ({
  client, month_key: month,
  target_id: targetId ?? null,
  clickup_id: str(a.ref) ?? null,
  title: str(a.title) || "Untitled",
  stream: str(a.stream),
  hours: num(a.hours),
  status: a.status,
  activity_date: str(a.date),
});

// Which rows to insert, update and delete, given what is on file and what the
// editor is holding. Pure, so the id bookkeeping is testable without a database.
export function planWrite(currentIds, draftRows) {
  const current = new Set(currentIds.map(String));
  const keep = new Set();
  const inserts = [];
  const updates = [];
  for (const row of draftRows) {
    const id = String(row.id ?? "");
    if (isSavedId(id) && current.has(id)) { keep.add(id); updates.push(row); } else inserts.push(row);
  }
  return { inserts, updates, deletes: [...current].filter((id) => !keep.has(id)) };
}

// ---- reading ---------------------------------------------------------------

// Every client-month on file, for the pickers. The goals row alone -- the
// targets and activities of a month nobody has opened are not worth fetching.
export async function fetchGoalMonths() {
  const { data, error } = await supabase.from(GOALS)
    .select("client, month_key")
    .order("client", { ascending: true })
    .order("month_key", { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => ({ client: r.client, month: r.month_key }));
}

// Every client goals can be set for: whoever PG is currently working with.
export async function fetchGoalRoster() {
  const { data, error } = await supabase.from("pginvoice_clients")
    .select("client").in("status", ["active", "on_hold"]).order("client", { ascending: true });
  if (error) throw error;
  return (data || []).map((r) => r.client);
}

// The month's agreed hours and account lead, read from the client record that
// already holds them. A client not on the roster (or an unreadable row) gives
// nulls, which print as "n/a" -- never a 0 that looks like a real figure.
export async function loadGoalEngagement(client, month) {
  const { data: rows, error } = await supabase.from("pginvoice_clients")
    .select("client, type, base_type, agreed_hours, base_agreed_hours, consultant")
    .eq("client", client).limit(1);
  if (error) throw error;
  const c = rows?.[0];
  if (!c) return { agreedHours: null, lead: null };

  const { data: events, error: eErr } = await supabase.from("pginvoice_client_events")
    .select("client, kind, effective_date, applied, new_type, new_agreed_hours, note, carry_settle_month")
    .eq("client", client).eq("applied", true).eq("kind", "type")
    .order("effective_date", { ascending: true });
  if (eErr) throw eErr;

  const shaped = {
    client: c.client,
    type: c.type,
    agreedHours: num(c.agreed_hours),
    baseType: c.base_type,
    baseAgreedHours: num(c.base_agreed_hours),
  };
  const seg = typeForMonth(shaped, events || [], month);
  return { agreedHours: num(seg?.agreedHours), lead: str(c.consultant) };
}

export async function fetchGoalReport(client, month) {
  const [goalRes, targetRes, activityRes] = await Promise.all([
    supabase.from(GOALS).select("*").eq("client", client).eq("month_key", month).limit(1),
    supabase.from(TARGETS).select("*").eq("client", client).eq("month_key", month),
    supabase.from(ACTIVITIES).select("*").eq("client", client).eq("month_key", month),
  ]);
  for (const res of [goalRes, targetRes, activityRes]) if (res.error) throw res.error;
  const goal = goalRes.data?.[0];
  if (!goal) return null;
  const engagement = await loadGoalEngagement(client, month);
  return rowsToReport(
    { goal, targets: targetRes.data || [], activities: activityRes.data || [] },
    engagement,
  );
}

// ---- writing ---------------------------------------------------------------

// Saves a whole month. Targets go first so a new one has a real id before any
// activity points at it -- the database's composite foreign key would refuse a
// link to a target that isn't there yet, and that is the point of it.
export async function saveGoalReport(report) {
  const r = normalizeGoalReport({ ...report, placeholder: false });
  if (!r.client || !r.month) throw new Error("A goals month needs a client and a month.");

  const { error: goalErr } = await supabase.from(GOALS)
    .upsert(goalRowFrom(r), { onConflict: "client,month_key" });
  if (goalErr) throw goalErr;

  const [{ data: curTargets, error: tErr }, { data: curActivities, error: aErr }] = await Promise.all([
    supabase.from(TARGETS).select("id").eq("client", r.client).eq("month_key", r.month),
    supabase.from(ACTIVITIES).select("id").eq("client", r.client).eq("month_key", r.month),
  ]);
  if (tErr) throw tErr;
  if (aErr) throw aErr;

  // --- targets ---
  const draftTargets = r.targets.map((t, i) => ({ ...t, _row: targetRowFrom(t, i, r.client, r.month) }));
  const tPlan = planWrite((curTargets || []).map((x) => x.id), draftTargets);
  // Maps a draft's own id ("t1", or a temp id from the editor) to the real one.
  const idMap = new Map();
  for (const t of tPlan.updates) {
    const { error } = await supabase.from(TARGETS).update(t._row).eq("id", t.id);
    if (error) throw error;
    idMap.set(String(t.id), t.id);
  }
  if (tPlan.inserts.length) {
    const { data, error } = await supabase.from(TARGETS)
      .insert(tPlan.inserts.map((t) => t._row)).select("id");
    if (error) throw error;
    tPlan.inserts.forEach((t, i) => { if (data?.[i]) idMap.set(String(t.id), data[i].id); });
  }
  if (tPlan.deletes.length) {
    // The activities pointing at these are unpinned by the FK, not deleted.
    const { error } = await supabase.from(TARGETS).delete().in("id", tPlan.deletes);
    if (error) throw error;
  }

  // --- activities ---
  const draftActivities = r.activities.map((a) => ({
    ...a,
    _row: activityRowFrom(a, r.client, r.month, a.targetId ? (idMap.get(String(a.targetId)) ?? null) : null),
  }));
  const aPlan = planWrite((curActivities || []).map((x) => x.id), draftActivities);
  for (const a of aPlan.updates) {
    const { error } = await supabase.from(ACTIVITIES).update(a._row).eq("id", a.id);
    if (error) throw error;
  }
  if (aPlan.inserts.length) {
    const { error } = await supabase.from(ACTIVITIES).insert(aPlan.inserts.map((a) => a._row));
    if (error) throw error;
  }
  if (aPlan.deletes.length) {
    const { error } = await supabase.from(ACTIVITIES).delete().in("id", aPlan.deletes);
    if (error) throw error;
  }

  return fetchGoalReport(r.client, r.month);
}

// Deletes the month. The targets and activities go with it, by cascade.
export async function deleteGoalReport(client, month) {
  const { error } = await supabase.from(GOALS).delete().eq("client", client).eq("month_key", month);
  if (error) throw error;
}
