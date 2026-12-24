// Pure shaping for clickup-goal-tasks: which ClickUp tasks belong to a client's month in
// Client Goals, and what each one looks like there. No Deno or supabase-js imports, so
// vitest imports this file directly (src/goalTasks.test.js), as it does ./authz.ts.
//
// WHICH TASKS BELONG TO A MONTH. Time logged in it, or still open and due in it. Never
// "closed in it": tasks get closed in bulk long after the work (Dec 2026: 15 of one
// client's tasks closed within two minutes, some due the previous May), and counting
// those would credit the month with work nobody did in it.

const TIMEZONE = "Australia/Adelaide";
const DATE_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });

// ClickUp's epoch-ms string -> the Adelaide calendar date, "YYYY-MM-DD".
export function adelaideDate(ms: unknown): string | null {
  const n = Number(ms);
  if (!ms || !Number.isFinite(n)) return null;
  const parts = DATE_FMT.formatToParts(new Date(n));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export const isMonthKey = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export const folderKeyOf = (v: unknown): string => String(v ?? "").trim().toLowerCase();

// A UTC window that is certain to contain the whole Adelaide month. Deliberately a day
// wide of it each side: the exact cut is made on adelaideDate() afterwards.
export function looseMonthWindow(month: string): { from: number; to: number } {
  const [y, m] = month.split("-").map(Number);
  const DAY = 86400000;
  return { from: Date.UTC(y, m - 1, 1) - DAY, to: Date.UTC(y, m, 1) + DAY };
}

const isClosed = (task: any) => task?.status?.type === "closed" || task?.status?.type === "done";

// ClickUp's status -> Client Goals' own. Judged as at the END of the month being shown,
// so refreshing November in December doesn't credit November with a December finish.
export function goalStatus(task: any, month: string): string {
  if (isClosed(task)) {
    const closed = adelaideDate(task.date_closed || task.date_done);
    return closed && closed.slice(0, 7) > month ? "in_progress" : "done";
  }
  const name = String(task?.status?.status || "").toLowerCase();
  if (/hold|blocked/.test(name)) return "blocked";
  if (/client|3rd party|third party/.test(name)) return "with_client";
  if (/review/.test(name)) return "in_review";
  return task?.status?.type === "open" ? "scheduled" : "in_progress";
}

// "ARTWORK CREATION & DESIGN" -> "Artwork Creation & Design"
const ACRONYMS = new Set(["AI", "CRM", "EDM", "HR", "IT", "PR", "QLD", "SEO", "UK", "CHASA"]);
export function serviceLabel(name: unknown): string | null {
  const s = String(name ?? "").trim();
  if (!s) return null;
  return s.replace(/[A-Za-z]+/g, (w) => (ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()));
}

// The workspace's "PG SERVICEme" dropdown. ClickUp returns a dropdown's value as the
// option's orderindex or its id depending on the field's age, so both are accepted.
export function serviceOf(task: any): string | null {
  const field = (task?.custom_fields || []).find((f: any) => /^pg service/i.test(String(f?.name || "").trim()));
  const v = field?.value;
  if (v === null || v === undefined || v === "") return null;
  const opt = (field.type_config?.options || []).find((o: any) => o.id === v || String(o.orderindex) === String(v));
  return serviceLabel(opt?.name);
}

const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

// entries: that client's pginvoice_clickup_entries rows for the month.
// tasks:   ClickUp task objects, in any order and possibly repeated.
// keepIds: tasks already on the goals page; returned whether or not they still belong to
//          the month, so a refresh can update one whose due date has since moved.
export function shapeGoalTasks({ month, entries, tasks, keepIds = [] }: { month: string; entries: any[]; tasks: any[]; keepIds?: string[] }) {
  const byId = new Map<string, any>();
  for (const t of tasks) if (t?.id) byId.set(String(t.id), t);

  // `hours` is billable time only, because that is what Client Accruals counts against
  // the package this page compares it to.
  const logged = new Map<string, { billable: number; total: number; title: string }>();
  for (const e of entries) {
    if (!e.task_id) continue;
    const id = String(e.task_id);
    const row = logged.get(id) || { billable: 0, total: 0, title: e.task || "" };
    const minutes = Number(e.minutes) || 0;
    row.total += minutes;
    if (e.billable) row.billable += minutes;
    logged.set(id, row);
  }

  const keep = new Set(keepIds.map(String));
  const out: any[] = [];
  for (const id of new Set([...byId.keys(), ...logged.keys(), ...keep])) {
    const task = byId.get(id);
    const time = logged.get(id);
    const due = adelaideDate(task?.due_date);
    const inMonth = !!time || (!!task && !isClosed(task) && due?.slice(0, 7) === month);
    if (!inMonth && !(keep.has(id) && task)) continue;
    const status = task ? goalStatus(task, month) : "in_progress";
    out.push({
      id,
      title: String(task?.name || time?.title || "Untitled").trim(),
      service: serviceOf(task),
      status,
      // Time was logged but ClickUp wouldn't show us the task (deleted, or private from
      // the key's owner). Its status is a guess and says so.
      statusKnown: !!task,
      hours: time ? hours(time.billable) : null,
      loggedHours: time ? hours(time.total) : null,
      date: status === "done" ? adelaideDate(task.date_closed || task.date_done) : due,
      inMonth,
    });
  }
  return out.sort((a, b) => (a.service || "~").localeCompare(b.service || "~") || a.title.localeCompare(b.title));
}
