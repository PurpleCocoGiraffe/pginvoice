import React, { useMemo, useState } from "react";
import { X, Plus, Trash2, Link2 } from "lucide-react";
import { useEscape } from "./useDismissable.js";
import {
  TARGET_KINDS, TARGET_KIND_LABELS, ACTIVITY_STATES,
  normalizeGoalReport, buildGoalsView,
} from "./clientGoalsData.js";
import { monthLabel, fmtHours, NA } from "./m3Format.js";
import GoalTaskPicker from "./GoalTaskPicker.jsx";
import { activityFromTask, refreshActivities, isBlankRow, withoutBlankRows } from "./clientGoalsTasks.js";

// Entering a month's goals.
//
// The same rule as AdReportEditor: you enter only what cannot be worked out.
// There is no field here for a percentage, for "on track", for a total or for
// a roll-up -- every one of those is derived from the two lists by
// clientGoalsData.js and shown live at the top as you type. A stored "83%" is
// just a second copy of a figure, free to disagree with the targets beside it.
//
// What each target kind needs, and why:
//   number      a goal to count against; the count comes from the linked
//               activities unless you give a reported figure (a task list
//               cannot know how many bookings came in)
//   tasks       nothing but the linked activities -- done over linked
//   currency    a reported figure, always; there is no way to derive revenue
//   true/false  nothing -- it ships when every linked activity is done
// Leaving a target unmeasured is allowed and is NOT the same as zero: it sits
// out of the roll-up rather than dragging it down.

const uid = (p) => `${p}-${Math.random().toString(36).slice(2, 9)}`;
const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

const blankTarget = () => ({ id: uid("t"), kind: "tasks", title: "", stream: "", goal: null, unit: "", reported: null });
const blankActivity = () => ({ id: uid("a"), ref: "", title: "", stream: "", hours: null, status: "scheduled", targetId: null, date: "" });

function Field({ label, children, hint }) {
  return (
    <label className="pg-field ar-ed__field">
      <span className="pg-field__label">{label}</span>
      {children}
      {hint && <span className="cg-ed__hint">{hint}</span>}
    </label>
  );
}

export default function ClientGoalsEditor({
  report, client, month, isStored, exiting, saving, error, onSave, onDelete, onClose,
}) {
  useEscape(onClose);
  const [draft, setDraft] = useState(() => {
    const base = normalizeGoalReport({ ...report, client, month, placeholder: false });
    // A blank month opens with one of each rather than an empty page: the
    // first thing anyone does here is add a target.
    return {
      ...base,
      targets: base.targets.length ? base.targets : [blankTarget()],
      activities: base.activities.length ? base.activities : [blankActivity()],
    };
  });
  const [tab, setTab] = useState("targets");

  // The page's own figures, from the draft, updating as it is typed.
  const live = useMemo(() => buildGoalsView(withoutBlankRows(draft)), [draft]);

  const patch = (changes) => setDraft((d) => ({ ...d, ...changes }));
  const patchEngagement = (changes) => setDraft((d) => ({ ...d, engagement: { ...d.engagement, ...changes } }));
  const patchTarget = (id, changes) => setDraft((d) => ({
    ...d, targets: d.targets.map((t) => (t.id === id ? { ...t, ...changes } : t)),
  }));
  const patchActivity = (id, changes) => setDraft((d) => ({
    ...d, activities: d.activities.map((a) => (a.id === id ? { ...a, ...changes } : a)),
  }));
  // Removing a target leaves the work that was done against it, unpinned --
  // the same thing the database's foreign key does on its side.
  const removeTarget = (id) => setDraft((d) => ({
    ...d,
    targets: d.targets.filter((t) => t.id !== id),
    activities: d.activities.map((a) => (a.targetId === id ? { ...a, targetId: null } : a)),
  }));

  const refreshFromClickup = (tasks) => setDraft((d) => ({ ...d, activities: refreshActivities(d.activities, tasks) }));
  const addFromClickup = (tasks) => setDraft((d) => ({
    ...d,
    activities: [
      ...d.activities.filter((a) => !isBlankRow(a)),
      ...tasks.map((t) => activityFromTask(t, d.targets.filter((x) => !isBlankRow(x)))),
    ],
  }));
  // The names a workstream can be picked from: whatever is already in use this month,
  // which after a ClickUp import is ClickUp's own service names.
  const streams = [...new Set([...draft.targets, ...draft.activities].map((x) => (x.stream || "").trim()).filter(Boolean))].sort();

  const pct = (p) => (p === null || p === undefined ? NA : `${Math.round(p * 100)}%`);
  const targetOptions = draft.targets.filter((t) => (t.title || "").trim());

  return (
    <>
      <div className={"wr-drawer-backdrop" + (exiting ? " wr-drawer-backdrop--closing" : "")} onClick={onClose} />
      <aside className={"wr-drawer ar-ed cg-ed" + (exiting ? " wr-drawer--closing" : "")}
        role="dialog" aria-modal="true" aria-label={`Edit goals for ${client}`}>
        <div className="ar-ed__head">
          <div>
            <span className="ar-card__eyebrow">{client} · {monthLabel(month)}</span>
            <h2 className="ar-drawer__title">{isStored ? "Edit goals" : "Set this month's goals"}</h2>
          </div>
          <button type="button" className="pg-btn-ghost" onClick={onClose} aria-label="Close editor"><X size={16} /></button>
        </div>

        {/* Exactly what the page will show, worked out from what is typed. */}
        <div className="ar-ed__totals">
          <div><span className="ar-stat__l">Goal roll-up</span><span className="ar-stat__big">{pct(live.parentPct)}</span></div>
          <div><span className="ar-stat__l">Targets</span><span className="ar-stat__big">{live.targetCount}</span></div>
          <div><span className="ar-stat__l">Activities</span><span className="ar-stat__big">{live.activityCount}</span></div>
          <div><span className="ar-stat__l">Hours</span><span className="ar-stat__big">{live.hoursTotal === null ? NA : fmtHours(live.hoursTotal)}</span></div>
        </div>
        <p className="ar-ed__hint">
          Enter the targets and the work. The roll-up, each target's progress, the hours, the trend, the pace
          and the health pill are all worked out from those two lists — there is nothing to type for them, and
          nothing that can disagree. A target with nothing linked counts as not measured, not as zero.
        </p>

        <div className="pg-tabs ar-ed__tabs" role="tablist">
          {[["targets", `Targets (${live.targetCount})`],
            ["activities", `Activities (${live.activityCount})`],
            ["goal", "Goal & engagement"]].map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k}
              className={"pg-tab" + (tab === k ? " pg-tab--active" : "")} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>

        <datalist id="cg-ed-streams">{streams.map((s) => <option key={s} value={s} />)}</datalist>
        <div className="ar-ed__body">
          {tab === "goal" && (
            <>
              <Field label="North star — what this retainer is ultimately for">
                <textarea className="pg-input cg-ed__area" rows={2} value={draft.northStar || ""}
                  placeholder="65+ qualified bookings a month under $65 CPA"
                  onChange={(e) => patch({ northStar: e.target.value })} />
              </Field>
              <div className="ar-ed__grid">
                <Field label="Plan"><input className="pg-input" value={draft.engagement.plan || ""}
                  placeholder="Growth Retainer" onChange={(e) => patchEngagement({ plan: e.target.value })} /></Field>
                <Field label="WIP cadence"><input className="pg-input" value={draft.engagement.cadence || ""}
                  placeholder="Fortnightly WIP" onChange={(e) => patchEngagement({ cadence: e.target.value })} /></Field>
                <Field label="Monthly fee ($)"><input className="pg-input" inputMode="decimal"
                  value={draft.engagement.fee ?? ""} placeholder="—"
                  onChange={(e) => patchEngagement({ fee: num(e.target.value) })} /></Field>
                <Field label="ClickUp reference"><input className="pg-input" value={draft.engagement.clickupRef || ""}
                  placeholder="HP-2026" onChange={(e) => patchEngagement({ clickupRef: e.target.value })} /></Field>
              </div>
              {/* Not editable here on purpose -- see clientGoalsSync.js. */}
              <p className="ar-ed__hint">
                Agreed hours ({draft.engagement.agreedHours ?? "n/a"}) and the account lead
                ({draft.engagement.lead || "n/a"}) come from the client's own record in the Clients module, for
                the month being shown. They are not editable here: a second copy would be free to disagree with
                what Client Accruals bills.
              </p>
            </>
          )}

          {tab === "targets" && (
            <>
              {draft.targets.map((t) => {
                const derived = live.targets.find((x) => x.id === t.id);
                return (
                  <div className="ar-ed__block" key={t.id}>
                    <div className="ar-ed__block-head">
                      <input className="pg-input ar-ed__name" value={t.title} placeholder="What has to happen this month"
                        onChange={(e) => patchTarget(t.id, { title: e.target.value })} />
                      <span className="cg-ed__pct">{derived ? (derived.pct === null ? "not measured" : pct(derived.pct)) : ""}</span>
                      <button type="button" className="pg-btn-ghost" onClick={() => removeTarget(t.id)}
                        aria-label="Remove target"><Trash2 size={15} /></button>
                    </div>
                    <div className="ar-ed__grid">
                      <Field label="Measured as">
                        <select className="pg-select" value={t.kind} onChange={(e) => patchTarget(t.id, { kind: e.target.value })}>
                          {TARGET_KINDS.map((k) => <option key={k} value={k}>{TARGET_KIND_LABELS[k]}</option>)}
                        </select>
                      </Field>
                      <Field label="Workstream" hint="ClickUp tasks for this service link here."><input className="pg-input" list="cg-ed-streams" value={t.stream || ""}
                        placeholder="Social Media" onChange={(e) => patchTarget(t.id, { stream: e.target.value })} /></Field>
                      {(t.kind === "number" || t.kind === "currency") && (
                        <Field label={t.kind === "currency" ? "Goal ($)" : "Goal"}>
                          <input className="pg-input" inputMode="decimal" value={t.goal ?? ""} placeholder="—"
                            onChange={(e) => patchTarget(t.id, { goal: num(e.target.value) })} />
                        </Field>
                      )}
                      {t.kind === "number" && (
                        <Field label="Unit"><input className="pg-input" value={t.unit || ""} placeholder="posts"
                          onChange={(e) => patchTarget(t.id, { unit: e.target.value })} /></Field>
                      )}
                      {(t.kind === "currency" || t.kind === "number") && (
                        <Field label="Reported so far"
                          hint={t.kind === "currency"
                            ? "Required — revenue cannot be read off a task list."
                            : "Optional. Fill it in when one task covers several, like \"4 posts\"."}>
                          <input className="pg-input" inputMode="decimal" value={t.reported ?? ""} placeholder="—"
                            onChange={(e) => patchTarget(t.id, { reported: num(e.target.value) })} />
                        </Field>
                      )}
                    </div>
                    <p className="cg-ed__linked">
                      <Link2 size={13} aria-hidden="true" />
                      {derived ? `${derived.doneCount} of ${derived.linkedCount} linked activities done` : "No activities linked yet"}
                      {t.kind === "tasks" && " — this target is measured on exactly that"}
                      {t.kind === "true_false" && " — ships when every one of them is done"}
                    </p>
                  </div>
                );
              })}
              <button type="button" className="pg-btn-ghost"
                onClick={() => setDraft((d) => ({ ...d, targets: [...d.targets, blankTarget()] }))}>
                <Plus size={15} /> Add target
              </button>
            </>
          )}

          {tab === "activities" && (
            <>
              <GoalTaskPicker client={client} month={month} activities={draft.activities}
                targets={draft.targets} onRefresh={refreshFromClickup} onAdd={addFromClickup} />
              {draft.activities.map((a) => (
                <div className="ar-ed__block" key={a.id}>
                  <div className="ar-ed__block-head">
                    <input className="pg-input ar-ed__name" value={a.title} placeholder="What was done"
                      onChange={(e) => patchActivity(a.id, { title: e.target.value })} />
                    <button type="button" className="pg-btn-ghost"
                      onClick={() => setDraft((d) => ({ ...d, activities: d.activities.filter((x) => x.id !== a.id) }))}
                      aria-label="Remove activity"><Trash2 size={15} /></button>
                  </div>
                  <div className="ar-ed__grid">
                    <Field label="Counts towards">
                      <select className="pg-select" value={a.targetId || ""}
                        onChange={(e) => patchActivity(a.id, { targetId: e.target.value || null })}>
                        <option value="">Not linked to a target</option>
                        {targetOptions.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                      </select>
                    </Field>
                    <Field label="Status">
                      <select className="pg-select" value={a.status}
                        onChange={(e) => patchActivity(a.id, { status: e.target.value })}>
                        {Object.entries(ACTIVITY_STATES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                      </select>
                    </Field>
                    <Field label="Workstream"><input className="pg-input" list="cg-ed-streams" value={a.stream || ""} placeholder="Social Media"
                      onChange={(e) => patchActivity(a.id, { stream: e.target.value })} /></Field>
                    <Field label="Hours"><input className="pg-input" inputMode="decimal" value={a.hours ?? ""} placeholder="—"
                      onChange={(e) => patchActivity(a.id, { hours: num(e.target.value) })} /></Field>
                    <Field label="Date" hint="Undated work is left out of the weekly trend.">
                      <input className="pg-input" type="date" value={a.date || ""}
                        onChange={(e) => patchActivity(a.id, { date: e.target.value })} /></Field>
                    <Field label="ClickUp reference"><input className="pg-input" value={a.ref || ""} placeholder="CU-415"
                      onChange={(e) => patchActivity(a.id, { ref: e.target.value })} /></Field>
                  </div>
                </div>
              ))}
              <button type="button" className="pg-btn-ghost"
                onClick={() => setDraft((d) => ({ ...d, activities: [...d.activities, blankActivity()] }))}>
                <Plus size={15} /> Add activity
              </button>
            </>
          )}
        </div>

        {error && <div className="pg-banner-warn cg-ed__error">{error}</div>}

        <div className="ar-ed__foot">
          {isStored && (
            <button type="button" className="pg-btn-ghost pg-btn-ghost--danger" onClick={onDelete} disabled={saving}>
              <Trash2 size={15} /> Delete month
            </button>
          )}
          <span className="cg-ed__spacer" />
          <button type="button" className="pg-btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="pg-btn" onClick={() => onSave(withoutBlankRows(draft))} disabled={saving}>
            {saving ? "Saving…" : "Save goals"}
          </button>
        </div>
      </aside>
    </>
  );
}
