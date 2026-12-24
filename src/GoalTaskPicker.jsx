import React, { useMemo, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { ACTIVITY_STATES } from "./clientGoalsData.js";
import { fetchGoalTasks, tasksNotOnPage, suggestedTargetId } from "./clientGoalsTasks.js";
import { fmtHours, NA } from "./m3Format.js";

// The editor's "Bring in from ClickUp" panel. It proposes; nothing joins the month until
// it is ticked and added, and nothing is saved until the editor itself is saved.
export default function GoalTaskPicker({ client, month, activities, targets, onRefresh, onAdd }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [off, setOff] = useState(() => new Set());   // unticked ids; everything starts ticked

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchGoalTasks(client, month, activities);
      setResult(res);
      setOff(new Set());
      onRefresh(res.tasks);
    } catch (e) {
      setError(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  };

  const offered = useMemo(() => tasksNotOnPage(activities, result?.tasks), [activities, result]);
  const groups = useMemo(() => {
    const m = new Map();
    for (const t of offered) {
      const g = t.service || "No service set in ClickUp";
      if (!m.has(g)) m.set(g, []);
      m.get(g).push(t);
    }
    return [...m];
  }, [offered]);
  const ticked = offered.filter((t) => !off.has(t.id));
  const toggle = (ids, on) => setOff((cur) => {
    const next = new Set(cur);
    for (const id of ids) if (on) next.delete(id); else next.add(id);
    return next;
  });
  const titleOf = (id) => targets.find((t) => t.id === id)?.title;

  return (
    <div className="ar-ed__block cg-pick">
      <div className="cg-pick__head">
        <div>
          <strong className="cg-pick__title">ClickUp tasks</strong>
          <p className="cg-ed__hint">Tasks with time logged this month, or open and due this month. Hours are billable hours.</p>
        </div>
        <button type="button" className="pg-btn-ghost" onClick={load} disabled={loading}>
          {result ? <RefreshCw size={15} /> : <Download size={15} />}
          {loading ? "Loading…" : result ? "Reload" : "Bring in from ClickUp"}
        </button>
      </div>

      {error && <div className="pg-banner-warn" role="alert">{error}</div>}
      {result?.noFolder && (
        <div className="pg-banner-warn">{client} has no ClickUp folder set. Add one in the Clients module first.</div>
      )}
      {result?.truncated && (
        <div className="pg-banner-warn">This client has more tasks than one request can read, so some may be missing or show an unconfirmed status.</div>
      )}
      {result?.unreadableFolders?.length > 0 && (
        <div className="pg-banner-warn">
          Couldn't open {result.unreadableFolders.join(", ")} in ClickUp. Tasks due there with no time logged won't be listed.
        </div>
      )}
      {result?.sharedFolders?.length > 0 && (
        <div className="pg-banner-warn">
          {result.sharedFolders.join(", ")} also holds other clients' work. Untick anything that isn't {client}'s.
        </div>
      )}
      {result && !result.noFolder && offered.length === 0 && (
        <p className="cg-ed__hint">Nothing new to add. Tasks already on this month have been updated.</p>
      )}

      {groups.map(([service, tasks]) => {
        const all = tasks.every((t) => !off.has(t.id));
        return (
          <fieldset className="cg-pick__group" key={service}>
            <legend>
              <label className="cg-pick__service">
                <input type="checkbox" checked={all} onChange={() => toggle(tasks.map((t) => t.id), !all)} />
                {service} ({tasks.length})
              </label>
            </legend>
            {tasks.map((t) => (
              <label className="cg-pick__row" key={t.id}>
                <input type="checkbox" checked={!off.has(t.id)} onChange={(e) => toggle([t.id], e.target.checked)} />
                <span className="cg-pick__name">
                  {t.title}
                  {titleOf(suggestedTargetId(t, targets)) && (
                    <span className="cg-ed__hint">Counts towards: {titleOf(suggestedTargetId(t, targets))}</span>
                  )}
                </span>
                <span className="cg-task__hours">{t.hours === null ? NA : fmtHours(t.hours)}</span>
                <span className={"cg-state cg-state--" + t.status}>
                  {t.statusKnown ? ACTIVITY_STATES[t.status] : "Not visible in ClickUp"}
                </span>
              </label>
            ))}
          </fieldset>
        );
      })}
      {offered.length > 0 && (
        <button type="button" className="pg-btn" disabled={!ticked.length} onClick={() => onAdd(ticked)}>
          Add {ticked.length} task{ticked.length === 1 ? "" : "s"}
        </button>
      )}
    </div>
  );
}
