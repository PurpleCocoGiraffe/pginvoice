// Purple Giraffe — a client's ClickUp tasks for one month, for Client Goals.
//
// READ ONLY: every ClickUp call here is a GET and nothing is written to Supabase. The
// module shows the result in a picker and saves what the person keeps.
//
// Body: { client, month: "YYYY-MM", taskIds?: string[] }  (taskIds = already on the page)
// Admin tier only, like the module. The ClickUp key stays server-side.
//
// Hours come from pginvoice_clickup_entries, the same rows Client Accruals bills from,
// never from ClickUp's own per-task total: that is a lifetime figure, not the month's.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authorize } from "../_shared/authz.ts";
import { resolveCaller } from "../_shared/caller.ts";
import { folderKeyOf, isMonthKey, looseMonthWindow, shapeGoalTasks } from "../_shared/goalTasks.ts";

const CLICKUP_BASE = "https://api.clickup.com/api/v2";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });

// ClickUp allows roughly 100 requests a minute per key, shared with clickup-sync.
const MAX_PAGES = 8;
const MAX_SINGLE_FETCHES = 50;

class ClickUpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function clickup(path: string, token: string) {
  const res = await fetch(`${CLICKUP_BASE}${path}`, { headers: { Authorization: token }, signal: AbortSignal.timeout(20000) });
  if (res.ok) return res.json();
  const body = await res.text().catch(() => "");
  if (res.status === 429) throw new ClickUpError(429, "ClickUp is rate limiting us. Wait a minute and try again.");
  throw new ClickUpError(res.status, `ClickUp API ${res.status}: ${body.slice(0, 300)}`);
}

// A task this key can't see (deleted, or private) is null, not a failure of the whole
// request. An expired key or a rate limit still throws. ClickUp answers 401 for both a
// bad key and a task you have no access to; ECODE tells them apart.
async function taskOrNull(id: string, token: string) {
  try {
    return await clickup(`/task/${encodeURIComponent(id)}`, token);
  } catch (e) {
    if (e instanceof ClickUpError) {
      if (e.status === 403 || e.status === 404) return null;
      if (e.status === 401 && !/token/i.test(e.message)) return null;
    }
    throw e;
  }
}

async function inBatches<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const decision = authorize(await resolveCaller(req, db), { allowCron: false, roles: ["super_admin", "admin"] });
  if (!decision.ok) return reply(decision.status, { ok: false, error: decision.error });

  const body = await req.json().catch(() => ({}));
  const client = typeof body?.client === "string" ? body.client : "";
  const month = body?.month;
  if (!client || !isMonthKey(month)) return reply(400, { ok: false, error: "A client and a month (YYYY-MM) are needed." });
  const keepIds: string[] = (Array.isArray(body?.taskIds) ? body.taskIds : [])
    .filter((x: unknown) => typeof x === "string" && /^[a-z0-9]{5,20}$/i.test(x)).slice(0, 200);

  try {
    const { data: secret, error: secretError } = await db.from("pginvoice_secrets").select("value").eq("key", "clickup_api_token").maybeSingle();
    if (secretError) throw secretError;
    const token = secret?.value || Deno.env.get("CLICKUP_API_TOKEN");
    if (!token) return reply(400, { ok: false, error: "No ClickUp API key set. Add one in Settings." });

    // The client's folders: its registered one, plus every folder Client Invoicing
    // attributes to it (pginvoice_folder_clients, written from the pipeline's own cards).
    const [clientRes, mapRes] = await Promise.all([
      db.from("pginvoice_clients").select("client, clickup_folder").eq("client", client).maybeSingle(),
      db.from("pginvoice_folder_clients").select("folder").eq("client", client),
    ]);
    if (clientRes.error) throw clientRes.error;
    if (mapRes.error) throw mapRes.error;
    if (!clientRes.data) return reply(404, { ok: false, error: `${client} isn't in the Clients module.` });
    const folders = new Map<string, string>();
    for (const name of [clientRes.data.clickup_folder, ...(mapRes.data || []).map((r: any) => r.folder)]) {
      if (folderKeyOf(name)) folders.set(folderKeyOf(name), String(name).trim());
    }
    if (!folders.size) return reply(200, { ok: true, tasks: [], noFolder: true, truncated: false, sharedFolders: [], unreadableFolders: [] });

    // A folder can hold more than one client's work, and then so does this list.
    const { data: sharing, error: sharingError } = await db.from("pginvoice_folder_clients")
      .select("folder, client").in("folder_key", [...folders.keys()]).neq("client", client);
    if (sharingError) throw sharingError;

    // Matched on lower(trim()) here rather than in the query: ClickUp has folders with a
    // trailing space ("Utter Gutters "). Paged past PostgREST's 1000-row cap.
    const entries: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("pginvoice_clickup_entries")
        .select("entry_id, folder, task, task_id, minutes, billable")
        .eq("month_key", month).order("entry_id", { ascending: true }).range(from, from + 999);
      if (error) throw error;
      for (const r of data || []) if (folders.has(folderKeyOf(r.folder))) entries.push(r);
      if (!data || data.length < 1000) break;
    }

    // ClickUp filters by folder id and we only hold names. Any one task from the folder
    // carries its id (and the workspace's), which also works for nested folders.
    const samples = new Map<string, string>();
    for (const e of entries) if (e.task_id && !samples.has(folderKeyOf(e.folder))) samples.set(folderKeyOf(e.folder), e.task_id);
    for (const [key, name] of folders) {
      if (samples.has(key)) continue;
      const { data, error } = await db.from("pginvoice_clickup_entries").select("folder, task_id")
        .in("folder", [name, `${name} `]).not("task_id", "is", null).order("entry_start", { ascending: false }).limit(1);
      if (error) throw error;
      if (data?.[0]) samples.set(key, data[0].task_id);
    }

    const tasks: any[] = [];
    const folderIds = new Set<string>();
    const unreadableFolders: string[] = [];
    let teamId: string | null = null;
    await inBatches([...samples], 5, async ([key, id]) => {
      const task = await taskOrNull(id, token);
      // Moved since: its folder now is some other client's, so it can't be used.
      if (!task?.folder?.id || folderKeyOf(task.folder.name) !== key) { unreadableFolders.push(folders.get(key)!); return; }
      tasks.push(task);
      folderIds.add(String(task.folder.id));
      teamId = String(task.team_id);
    });

    let truncated = false;
    if (teamId && folderIds.size) {
      const { from, to } = looseMonthWindow(month);
      const list = async (extra: Record<string, string>) => {
        for (let page = 0; ; page++) {
          if (page >= MAX_PAGES) { truncated = true; return; }
          const qs = new URLSearchParams({ subtasks: "true", page: String(page), ...extra });
          for (const id of folderIds) qs.append("project_ids[]", id);
          const data = await clickup(`/team/${teamId}/task?${qs}`, token);
          tasks.push(...(data.tasks || []));
          if ((data.tasks || []).length < 100) return;
        }
      };
      await list({ due_date_gt: String(from), due_date_lt: String(to) });             // open and due
      await list({ date_updated_gt: String(from), include_closed: "true" });          // most of what was worked on
    }

    // Anything worked on, or already on the page, that those two lists missed.
    const have = new Set(tasks.map((t) => String(t.id)));
    const missing = [...new Set([...entries.map((e) => e.task_id).filter(Boolean).map(String), ...keepIds])].filter((id) => !have.has(id));
    if (missing.length > MAX_SINGLE_FETCHES) truncated = true;
    const singles = await inBatches(missing.slice(0, MAX_SINGLE_FETCHES), 5, (id) => taskOrNull(id, token));
    tasks.push(...singles.filter(Boolean));

    return reply(200, {
      ok: true,
      tasks: shapeGoalTasks({ month, entries, tasks, keepIds }),
      noFolder: false,
      truncated,
      sharedFolders: [...new Set((sharing || []).map((r: any) => r.folder))],
      unreadableFolders,
    });
  } catch (err) {
    console.error("clickup-goal-tasks:", err);
    const message = err instanceof Error ? err.message : String((err as any)?.message || err);
    return reply(500, { ok: false, error: message });
  }
});
