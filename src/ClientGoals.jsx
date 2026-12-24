import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  Hash, CheckCircle2, DollarSign, ToggleRight, Target as TargetIcon, Layers, Share2,
  FileText, Mail, BarChart3, Building2, CalendarDays, Eye, EyeOff, ClipboardCheck,
  Zap, ChevronDown, Clock, Flag, Pencil, Plus, RefreshCw,
} from "lucide-react";
import ArSelect from "./ArSelect.jsx";
import ClientGoalsEditor from "./ClientGoalsEditor.jsx";
import { useExitTransition } from "./exitTransition.js";
import {
  buildGoalsView, wipNote, ACTIVITY_STATES, isDelivered,
} from "./clientGoalsData.js";
import {
  goalClients, goalMonthsFor, loadGoalReport, saveGoalReport, deleteGoalReport,
  templateFromPlaceholder, isPlaceholderClient, goalsTableMissing,
  GOAL_SOURCE_LABELS, GOAL_SOURCE_PLACEHOLDER, GOAL_SOURCE_STORED,
  DEFAULT_GOAL_CLIENT, DEFAULT_GOAL_MONTH,
} from "./clientGoalsSource.js";
import { monthLabel, fmtMoney, fmtNum, fmtHours, NA } from "./m3Format.js";
import { adelaideMonthKey } from "./dateMath.js";
import { fetchGoalTasks, refreshActivities, isTaskId, taskUrl } from "./clientGoalsTasks.js";

// Client Goals — what this client is trying to achieve this month, how far
// along it is, and what was delivered towards it.
//
// Every figure on this page comes out of buildGoalsView (clientGoalsData.js),
// which derives all of it from two lists: the targets and the ClickUp
// activities. Nothing here adds up a total of its own -- if a number appears
// twice on this page it is the same number, read from the same place.

const pctText = (p) => (p === null || p === undefined ? NA : `${Math.round(p * 100)}%`);
// Bars clamp; the figure beside them does not. 125% of a goal is worth saying,
// but a bar that overflows its track just looks broken.
const barWidth = (p) => `${Math.max(0, Math.min(1, p ?? 0)) * 100}%`;

const KIND_ICONS = { number: Hash, tasks: CheckCircle2, currency: DollarSign, true_false: ToggleRight };

// A glyph per workstream, matched on what the stream is called. Streams are
// free text, so anything unrecognised gets the neutral icon rather than a
// wrong one.
const STREAM_ICONS = [
  [/social/i, Share2], [/paid|ads?\b|search|meta/i, TargetIcon], [/seo|content|blog/i, FileText],
  [/email|crm|newsletter/i, Mail], [/report|analytic|wip/i, BarChart3],
];
const streamIcon = (name) => (STREAM_ICONS.find(([re]) => re.test(name || ""))?.[1]) || Layers;

// A short label for the activity bars, so five workstreams fit across a card.
// Clipping is left to CSS, which can add an ellipsis; slicing the string just
// leaves "Reportin".
const shortStream = (name) => (name || "").replace(/\s*&.*$/, "").split(/\s+/)[0];

function CardHead({ eyebrow, title, chip, icon: Icon, notch }) {
  return (
    <div className="cg-card__head">
      {notch && <div className="cg-card__notch">{notch}</div>}
      {(eyebrow || chip) && (
        <span className="cg-card__eyebrow">{eyebrow}{chip}</span>
      )}
      <h3 className="cg-card__title">{Icon && <Icon size={16} aria-hidden="true" />}{title}</h3>
    </div>
  );
}

// The hero's weekly line. Same construction as Ad Reporting's: the svg is
// stretched with preserveAspectRatio="none", so the dots live in an overlay
// rather than inside it -- a circle in a squashed viewBox draws as an ellipse.
function WeeklyTrend({ points, labels }) {
  const kept = (points || []).map((v, i) => [v, labels?.[i]]).filter(([v]) => v !== null && v !== undefined);
  if (kept.length < 2) return null;
  const W = 360, H = 56, PAD = 4;
  const values = kept.map(([v]) => v);
  const max = Math.max(...values, 1);
  const xy = values.map((v, i) => [
    (i / (values.length - 1)) * W,
    H - PAD - (v / max) * (H - PAD * 2),
  ]);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${W},${H} L0,${H} Z`;
  return (
    <div className="cg-trend">
      <svg className="cg-trend__svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="cg-trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.24" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#cg-trend-fill)" />
        <path d={line} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="cg-trend__dots" aria-hidden="true">
        {xy.map(([x, y], i) => (
          <span key={i} className="cg-trend__dot" style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }} />
        ))}
      </div>
      <div className="cg-trend__axis">{kept.map(([, l], i) => <span key={i}>{l}</span>)}</div>
    </div>
  );
}

function Donut({ pct }) {
  const R = 38, C = 2 * Math.PI * R;
  const shown = Math.max(0, Math.min(1, pct ?? 0));
  return (
    <svg className="cg-ring" viewBox="0 0 96 96" aria-hidden="true">
      <circle cx="48" cy="48" r={R} className="cg-ring__track" strokeWidth="8" fill="none" />
      {pct !== null && (
        <circle
          cx="48" cy="48" r={R} className="cg-ring__value" strokeWidth="8" fill="none" strokeLinecap="round"
          strokeDasharray={`${C * shown} ${C}`} transform="rotate(-90 48 48)"
        />
      )}
      <text x="48" y="48" className="cg-ring__label" dominantBaseline="central" textAnchor="middle">{pctText(pct)}</text>
    </svg>
  );
}

function TargetRow({ target, position, open, onToggle, clientView }) {
  const Icon = KIND_ICONS[target.kind] || Hash;
  const panelId = `cg-target-${target.id}`;
  return (
    <div className={"cg-target" + (open ? " is-open" : "")}>
      <div className="cg-target__top">
        <span className="cg-target__kind" aria-hidden="true"><Icon size={16} /></span>
        <div className="cg-target__meta">
          <span className="cg-target__eyebrow">
            <span className="cg-target__badge">{target.kindLabel}</span>
            {target.stream}
            {target.linkedCount > 0 && (
              <> · {target.linkedCount} ClickUp task{target.linkedCount === 1 ? "" : "s"}</>
            )}
          </span>
          <h4 className="cg-target__title">{target.title}</h4>
        </div>
        <div className="cg-target__right">
          {target.label
            ? <span className={"cg-chip" + (target.pct >= 1 ? " cg-chip--done" : "")}>{target.label}</span>
            : <span className="cg-chip cg-chip--quiet">Not measured</span>}
          <span className="cg-target__pct">{pctText(target.pct)}</span>
          {target.linkedCount > 0 && (
            <button
              type="button" className="cg-target__toggle" onClick={onToggle}
              aria-expanded={open} aria-controls={panelId}
              aria-label={`${open ? "Hide" : "Show"} the ClickUp tasks for ${target.title}`}
            >
              <ChevronDown size={16} className={"pg-chevron" + (open ? " pg-chevron--open" : "")} />
            </button>
          )}
        </div>
      </div>

      <div className="cg-bar" role="img" aria-label={`Target ${position}: ${pctText(target.pct)} complete`}>
        <span className="cg-bar__fill" style={{ width: barWidth(target.pct) }} />
      </div>

      {open && target.linkedCount > 0 && (
        <div className="cg-tasks pg-reveal" id={panelId}>
          {target.linked.map((a) => (
            <div key={a.id} className="cg-task">
              <span className={"cg-task__state" + (isDelivered(a) ? " is-done" : "")} aria-hidden="true">
                {isDelivered(a) ? <CheckCircle2 size={15} /> : <span className="cg-task__ring" />}
              </span>
              {!clientView && a.ref && (taskUrl(a.ref)
                ? <a className="cg-task__id" href={taskUrl(a.ref)} target="_blank" rel="noreferrer">{a.ref}</a>
                : <span className="cg-task__id">{a.ref}</span>)}
              <span className="cg-task__title">{a.title}</span>
              <span className="cg-task__hours">{a.hours === null ? NA : fmtHours(a.hours)}</span>
              <span className={"cg-state cg-state--" + a.status}>{ACTIVITY_STATES[a.status]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ClientGoals() {
  const thisMonth = adelaideMonthKey();
  const [clients, setClients] = useState([]);
  const [client, setClient] = useState(null);
  const [month, setMonth] = useState(null);
  const [months, setMonths] = useState([]);
  const [loaded, setLoaded] = useState(null);
  const [clientView, setClientView] = useState(false);
  const [openTarget, setOpenTarget] = useState(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  // A failed read is shown as a failed read. It must never look like "this
  // client has no goals yet" -- that is the mistake capacityStore's loadState
  // made once, and it wrote a seed straight over real data.
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [notDeployed, setNotDeployed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState(null);
  const [heldEditing, editorExiting] = useExitTransition(editing);

  useEffect(() => {
    let live = true;
    goalClients().then((names) => {
      if (!live) return;
      setClients(names);
      setClient((c) => c || (names.includes(DEFAULT_GOAL_CLIENT) ? DEFAULT_GOAL_CLIENT : names[0] || null));
    }).catch((e) => { if (live) setLoadError(e?.message || String(e)); });
    return () => { live = false; };
  }, [reloadKey]);

  useEffect(() => {
    if (!client) { setMonths([]); return undefined; }
    let live = true;
    goalMonthsFor(client, thisMonth)
      .then((ms) => { if (live) setMonths(ms); })
      .catch((e) => { if (live) setLoadError(e?.message || String(e)); });
    return () => { live = false; };
  }, [client, thisMonth, reloadKey]);

  useEffect(() => {
    if (!months.length) { setMonth(null); return; }
    setMonth((m) => (m && months.includes(m) ? m : (months.includes(thisMonth) ? thisMonth : months.includes(DEFAULT_GOAL_MONTH) ? DEFAULT_GOAL_MONTH : months[0])));
  }, [months, thisMonth]);

  useEffect(() => {
    if (!client || !month) { setLoaded(null); setLoading(false); return undefined; }
    let live = true;
    setLoading(true);
    setLoadError(null);
    setRefreshNote(null);
    loadGoalReport(client, month)
      .then((res) => { if (!live) return; setLoaded(res); setOpenTarget(null); setNotDeployed(goalsTableMissing()); })
      .catch((e) => { if (live) { setLoaded(null); setLoadError(e?.message || String(e)); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [client, month, reloadKey]);

  const saveGoals = useCallback(async (draft) => {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await saveGoalReport({ ...draft, client, month });
      setLoaded(res);
      setEditing(false);
      setReloadKey((k) => k + 1);   // a brand-new month joins the pickers
    } catch (e) {
      setSaveError(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  }, [client, month]);

  // Brings the linked tasks' status, hours and dates up to date and saves them. The
  // pickers stay live meanwhile, so the result is only shown if its month is still open.
  const onScreen = useRef("");
  onScreen.current = `${client}|${month}`;
  const refreshFromClickup = useCallback(async () => {
    const mine = `${client}|${month}`;
    setRefreshing(true);
    setRefreshNote(null);
    try {
      const { report } = loaded;
      const { tasks } = await fetchGoalTasks(client, month, report.activities);
      const activities = refreshActivities(report.activities, tasks);
      const saved = await saveGoalReport({ ...report, client, month, activities });
      if (onScreen.current !== mine) return;
      setLoaded(saved);
      const extra = tasks.filter((t) => t.inMonth && !report.activities.some((a) => a.ref === t.id)).length;
      setRefreshNote({ ok: true, text: "Updated from ClickUp."
        + (extra ? ` ${extra} other task${extra === 1 ? " isn't" : "s aren't"} on this month yet. Add them from Edit goals, under Activities.` : "") });
    } catch (e) {
      if (onScreen.current === mine) setRefreshNote({ ok: false, text: `Couldn't update from ClickUp. ${e?.message || e}` });
    } finally {
      setRefreshing(false);
    }
  }, [loaded, client, month]);

  const removeGoals = useCallback(async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await deleteGoalReport(client, month);
      setEditing(false);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setSaveError(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  }, [client, month]);

  const view = useMemo(() => (loaded ? buildGoalsView(loaded.report) : null), [loaded]);
  const source = loaded?.source || null;

  // Open the first target by default: a roll-up with every row collapsed hides
  // the working that is the point of the page.
  useEffect(() => { if (view?.targets?.length) setOpenTarget((t) => t ?? view.targets[0].id); }, [view]);

  const copyWip = useCallback(async () => {
    if (!view) return;
    try {
      await navigator.clipboard.writeText(wipNote(view));
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  }, [view]);

  const u = view?.utilisation;
  const maxStream = Math.max(1, ...(view?.streams || []).map((s) => s.count));

  return (
    <div className="pg-app cg-root pg-m3">
      <div className="pg-container">
        <div className="pg-app-header">
          <div>
            <span className="pg-eyebrow">Purple Giraffe · {clientView ? "Client view" : "Internal"}</span>
            <h1 className="pg-app-header__title">
              {client || "Client Goals"}
              {view?.health && !clientView && (
                <span className={"cg-health cg-health--" + view.health.key}>{view.health.label}</span>
              )}
            </h1>
            <p className="pg-app-header__sub">
              {view?.engagement?.plan || "Client Goals"}
              {view?.engagement?.agreedHours !== null && view?.engagement?.agreedHours !== undefined
                && <> · {view.engagement.agreedHours} hrs / mo</>}
              {view?.engagement?.lead && <> · Lead: {view.engagement.lead}</>}
              {view?.engagement?.cadence && <> · {view.engagement.cadence}</>}
              {view?.engagement?.clickupRef && !clientView && <> · ClickUp {view.engagement.clickupRef}</>}
            </p>
          </div>
          <div className="pg-app-header__actions">
            <button type="button" className="pg-btn-ghost" onClick={() => setClientView((v) => !v)}
              aria-pressed={clientView}>
              {clientView ? <EyeOff size={15} /> : <Eye size={15} />}
              {clientView ? "Internal view" : "View as client"}
            </button>
            {!clientView && source === GOAL_SOURCE_STORED && loaded.report.activities.some((a) => isTaskId(a.ref)) && (
              <button type="button" className="pg-btn-ghost" onClick={refreshFromClickup} disabled={refreshing || loading}>
                <RefreshCw size={15} /> {refreshing ? "Updating…" : "Update from ClickUp"}
              </button>
            )}
            {!clientView && (
              <button type="button" className="pg-btn-ghost" onClick={() => { setSaveError(null); setEditing(true); }}
                disabled={!client || !month || loading || refreshing || notDeployed || isPlaceholderClient(client)}>
                {source ? <Pencil size={15} /> : <Plus size={15} />}
                {source === GOAL_SOURCE_PLACEHOLDER || !source ? "Set goals" : "Edit goals"}
              </button>
            )}
            <button type="button" className="pg-btn" onClick={copyWip} disabled={!view}>
              {copied ? <ClipboardCheck size={15} /> : <Zap size={15} />}
              {copied ? "WIP note copied" : "Prep WIP"}
            </button>
          </div>
        </div>

        {refreshNote && !clientView && (
          <div className={refreshNote.ok ? "cg-note" : "pg-banner-warn"} role="status">{refreshNote.text}</div>
        )}

        {loadError && (
          <div className="pg-banner-warn">
            Couldn't load goals — {loadError}. This is a failed read, not an empty month:
            nothing has been changed.{" "}
            <button type="button" className="pg-btn-ghost cg-retry" onClick={() => setReloadKey((k) => k + 1)}>Try again</button>
          </div>
        )}

        {!loading && !loadError && notDeployed && (
          <div className="pg-banner-warn">
            The goals table isn't on this project yet — run
            <code> supabase-migrations/20261222_client_goals.sql</code>. Until then this is the sample month
            and nothing can be saved.
          </div>
        )}

        {source === GOAL_SOURCE_PLACEHOLDER && (
          <div className="pg-banner-warn">
            Placeholder data — a sample month shipped with the module, not {client}'s real goals.
            Pick a real client to set theirs.
          </div>
        )}

        <div className="cg-controls">
          <ArSelect
            id="cg-client" label="Client" heading="Client" icon={Building2}
            value={client} options={clients} onChange={setClient}
            searchable placeholder="Search clients…" emptyLabel="No clients yet"
          />
          <ArSelect
            id="cg-month" label="Month" heading="Reporting period" icon={CalendarDays}
            value={month} options={months.map((m) => ({ value: m, label: monthLabel(m) }))}
            onChange={setMonth} emptyLabel="No months yet"
          />
          {source && source !== GOAL_SOURCE_PLACEHOLDER && (
            <span className="cg-source">{GOAL_SOURCE_LABELS[source]}</span>
          )}
        </div>

        {loading && <p className="cg-empty">Loading goals…</p>}

        {!loading && !loadError && view && source === null && view.targetCount === 0 && view.activityCount === 0 && (
          <div className="cg-blank">
            <h2 className="cg-blank__title">No goals set for {monthLabel(month)}</h2>
            <p className="cg-blank__sub">
              {client} has nothing on file for this month. Set the targets you agreed with them and the work
              delivered against them — everything else on this page is worked out from those two lists.
            </p>
            <div className="cg-blank__actions">
              <button type="button" className="pg-btn" onClick={() => { setSaveError(null); setEditing(true); }}>
                <Plus size={15} /> Set this month's goals
              </button>
              {!isPlaceholderClient(client) && (
                <button type="button" className="pg-btn-ghost"
                  onClick={() => {
                    setLoaded({ report: templateFromPlaceholder(client, month, view.engagement), source: null });
                    setSaveError(null);
                    setEditing(true);
                  }}>
                  Start from the sample month
                </button>
              )}
            </div>
          </div>
        )}

        {!loading && !view && <p className="cg-empty">Pick a client to see their goals for the month.</p>}

        {view && !(source === null && view.targetCount === 0 && view.activityCount === 0) && (
          <>
            <div className="cg-hero">
              <div className="cg-card cg-card--north">
                <CardHead
                  eyebrow="What success looks like · Parent goal"
                  chip={<span className="cg-chip cg-chip--accent">North Star</span>}
                  title={view.northStar || "No north star set for this client"}
                  notch={<span className="cg-icon-btn" aria-hidden="true"><Flag size={16} /></span>}
                />
                <div className="cg-figures">
                  <span className="cg-figure cg-figure--hero">{pctText(view.parentPct)}</span>
                  <div>
                    <span className="cg-stat__l">Monthly sub-goals</span>
                    <span className="cg-stat__big">{view.targetCount} target{view.targetCount === 1 ? "" : "s"}</span>
                  </div>
                  <div>
                    <span className="cg-stat__l">ClickUp tasks</span>
                    <span className="cg-stat__big">{view.linkedCount} linked</span>
                  </div>
                </div>
                <div className="cg-card__foot">
                  <p className="cg-delta">
                    {view.targetCount
                      ? <>↗ Auto-rolled up from {view.targetCount} target{view.targetCount === 1 ? "" : "s"}</>
                      : "No targets set for this month"}
                  </p>
                  <WeeklyTrend points={view.trend.points} labels={view.trend.labels} />
                </div>
              </div>

              <div className="cg-card">
                <CardHead
                  eyebrow={[view.engagement.plan, view.engagement.agreedHours !== null
                    ? `${view.engagement.agreedHours} hrs` : null].filter(Boolean).join(" · ")}
                  title="Package Utilisation"
                  notch={<span className="cg-icon-btn" aria-hidden="true"><Clock size={16} /></span>}
                />
                <div className="cg-util">
                  <Donut pct={u.pct} />
                  <div>
                    <span className="cg-figure cg-figure--mid">
                      {u.used === null ? NA : fmtHours(u.used)}
                      {u.agreed !== null && <span className="cg-figure__of"> / {u.agreed}h</span>}
                    </span>
                    <span className="cg-util__rest">
                      {u.remaining === null ? "Hours not recorded"
                        : u.remaining >= 0 ? `${fmtHours(u.remaining)} remaining`
                          : `${fmtHours(Math.abs(u.remaining))} over`}
                    </span>
                  </div>
                </div>
                <div className="cg-card__foot cg-card__foot--row">
                  {!clientView && (
                    <span className="cg-foot__l">
                      {view.engagement.fee === null ? "" : `${fmtMoney(view.engagement.fee)} / mo`}
                    </span>
                  )}
                  {u.pace && <span className={"cg-pace cg-pace--" + u.pace.key}>{u.pace.label}</span>}
                </div>
              </div>

              <div className="cg-card">
                <CardHead
                  eyebrow={`${view.streamCount} workstream${view.streamCount === 1 ? "" : "s"}`}
                  title="Total Activities"
                  notch={<span className="cg-icon-btn" aria-hidden="true"><Layers size={16} /></span>}
                />
                <div>
                  <span className="cg-figure">{fmtNum(view.activityCount)}</span>
                  <span className="cg-stat__l cg-stat__l--under">
                    {view.streams.slice(0, 3).map((s) => `${s.count} ${shortStream(s.name)}`).join(" · ") || "Nothing logged yet"}
                  </span>
                </div>
                {/* Height is the stream's share of the month's activities; a
                    stream shows in the accent once everything in it is done. */}
                <div className="cg-minibars">
                  {view.streams.map((s) => (
                    <div key={s.name} className="cg-minibars__col" title={`${s.name}: ${s.doneCount} of ${s.count} done`}>
                      <span
                        className={"cg-minibars__bar" + (s.complete ? " cg-minibars__bar--on" : "")}
                        style={{ height: `${Math.max(14, (s.count / maxStream) * 100)}%` }}
                      />
                      <span className="cg-minibars__l">{shortStream(s.name)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="cg-grid">
              <div className="cg-card cg-card--rollup">
                <CardHead
                  eyebrow="Goal roll-up"
                  chip={<span className="cg-chip cg-chip--accent">Auto-rollup</span>}
                  title={`${monthLabel(month)} Targets`}
                />
                <p className="cg-note">
                  Each target rolls up into the parent goal on its own measure — a count, a set of
                  tasks, an amount, or a milestone that has shipped or hasn't. Nothing here is typed
                  in twice: every percentage is read off the ClickUp activities underneath it.
                </p>

                <div className="cg-rollup__head">
                  <span className="cg-rollup__count">
                    {view.targetCount} target{view.targetCount === 1 ? "" : "s"}
                  </span>
                  <span className="cg-chip cg-chip--accent">{pctText(view.parentPct)}</span>
                </div>
                <div className="cg-bar cg-bar--lg">
                  <span className="cg-bar__fill" style={{ width: barWidth(view.parentPct) }} />
                </div>

                {view.targets.length === 0 && (
                  <p className="cg-empty">No targets set for {monthLabel(month)} yet.</p>
                )}
                <div className="cg-targets">
                  {view.targets.map((t, i) => (
                    <TargetRow
                      key={t.id} target={t} position={i + 1} clientView={clientView}
                      open={openTarget === t.id}
                      onToggle={() => setOpenTarget((cur) => (cur === t.id ? null : t.id))}
                    />
                  ))}
                </div>
              </div>

              <div className="cg-card cg-card--side">
                <CardHead
                  eyebrow="Deliverable counts & hours by stream"
                  chip={<span className="cg-chip">{view.activityCount} total</span>}
                  title="Client Activities"
                />
                <div className="cg-streams">
                  {view.streams.map((s) => {
                    const Icon = streamIcon(s.name);
                    return (
                      <div key={s.name} className="cg-stream">
                        <span className="cg-stream__icon" aria-hidden="true"><Icon size={16} /></span>
                        <div className="cg-stream__meta">
                          <span className="cg-stream__name">{s.name}</span>
                          <span className="cg-stream__target">{s.targetLabel}</span>
                        </div>
                        <div className="cg-stream__right">
                          <span className="cg-stream__count">{s.measure}</span>
                          <span className="cg-stream__hours">{s.hours === null ? NA : fmtHours(s.hours)}</span>
                        </div>
                      </div>
                    );
                  })}
                  {view.streams.length === 0 && <p className="cg-empty">Nothing logged for this month yet.</p>}
                </div>
                <div className="cg-streams__foot">
                  <span>Monthly total</span>
                  <span className="cg-streams__total">
                    {view.activityCount} activities · {view.hoursTotal === null ? NA : fmtHours(view.hoursTotal)}
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {heldEditing && loaded && (
        <ClientGoalsEditor
          report={loaded.report}
          client={client}
          month={month}
          isStored={source === GOAL_SOURCE_STORED}
          exiting={editorExiting}
          saving={saving}
          error={saveError}
          onSave={saveGoals}
          onDelete={removeGoals}
          onClose={() => { if (!saving) setEditing(false); }}
        />
      )}
    </div>
  );
}
