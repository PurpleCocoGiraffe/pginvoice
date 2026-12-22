import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2, Plus, MessageSquarePlus, SquareCheckBig,
  Link2, Mail, Users, UploadCloud, ClipboardCheck, Zap, Eye, EyeOff, Trash2,
} from "lucide-react";
import ArSelect from "./ArSelect.jsx";
import { TabStrip } from "./TabBar.jsx";
import {
  buildWipView, filterRecords, recordMeta, dayLabel, dayLabelLong, RECORD_KINDS,
} from "./wipMeetingsData.js";
import {
  loadWipWorkspace, saveWorkspace, wipClients,
  WIP_SOURCE_PLACEHOLDER, WIP_SOURCE_LABELS, DEFAULT_WIP_CLIENT,
} from "./wipMeetingsSource.js";
import { NA } from "./m3Format.js";

// WIP Meetings -- the fortnightly client catch-up as a workspace: what was
// decided last time, what is outstanding and who it is waiting on, the agenda
// for next time, and one stream holding every meeting and email thread.
//
// Every figure comes out of buildWipView (wipMeetingsData.js). The page counts
// nothing of its own, so the velocity bar, the "N / M Done" beside it and the
// lane counts underneath are one set of numbers read three times.
//
// Three things on this page are deliberately smaller than the mockup implied,
// because the app cannot honestly do more yet (see wipMeetingsSource.js):
// ClickUp tasks are REFERENCED, not created (there is no write path to ClickUp
// from the browser); email records are typed in (nothing reads a mailbox); and
// an uploaded transcript is stored and shown, never parsed for decisions. A
// control that looked like it did any of those and quietly did not would be
// worse than not having it.

const pct0 = (v) => (v === null || v === undefined ? NA : `${Math.round(v * 100)}%`);

// A tone per priority, so the lane dot, the velocity segment and the ring all
// take their colour from one place and cannot drift apart.
const PRIORITY_TONES = {
  High: "var(--m3-primary)",
  Medium: "var(--m3-primary-c)",
  Low: "var(--m3-outline)",
};

/* A small progress ring on an action card. Deliberately NOT animated, unlike
   the rings in Ad Reporting and Website Analytics: those are one hero figure
   each and the sweep is the point, whereas five 28px dots all easing at once
   reads as the page loading rather than as a value. */
function ProgressRing({ value, tone }) {
  const R = 12;
  const C = 2 * Math.PI * R;
  const pct = value === null || value === undefined ? 0 : Math.max(0, Math.min(100, value)) / 100;
  return (
    <svg viewBox="0 0 30 30" className="wip-ring" aria-hidden="true">
      <circle cx="15" cy="15" r={R} fill="none" strokeWidth="3" className="wip-ring__track" />
      <circle
        cx="15" cy="15" r={R} fill="none" strokeWidth="3" stroke={tone} strokeLinecap="round"
        strokeDasharray={C.toFixed(2)} strokeDashoffset={(C * (1 - pct)).toFixed(2)}
      />
    </svg>
  );
}

/* The velocity bar: one segment per priority, each sized by that priority's
   share of the items. The shares come from buildWipView and always sum to 1,
   so the track is never left part-empty the way the mockup's hand-written
   40 / 38 / 12 was. */
function VelocityBar({ byPriority }) {
  const drawn = byPriority.filter((p) => p.count > 0);
  return (
    <div className="wip-bar" role="img"
      aria-label={drawn.map((p) => `${p.count} ${p.priority}`).join(", ") || "No action items"}>
      {drawn.length === 0
        ? <span className="wip-bar__empty" />
        : drawn.map((p) => (
          <span key={p.priority} className="wip-bar__seg" title={`${p.priority} priority`}
            style={{ width: `${(p.share * 100).toFixed(1)}%`, background: PRIORITY_TONES[p.priority] }} />
        ))}
    </div>
  );
}

function Card({ eyebrow, title, right, children, className = "" }) {
  return (
    <section className={`wip-card ${className}`}>
      {(eyebrow || title || right) && (
        <header className="wip-card__head">
          <div className="wip-card__heading">
            {eyebrow && <span className="wip-card__eyebrow">{eyebrow}</span>}
            {title && <h2 className="wip-card__title">{title}</h2>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export default function WipMeetings() {
  const [client, setClient] = useState(DEFAULT_WIP_CLIENT);
  const [clientView, setClientView] = useState(false);
  const [kind, setKind] = useState("all");
  const [activeRecord, setActiveRecord] = useState(null);
  const [noteOpen, setNoteOpen] = useState(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [uploadNote, setUploadNote] = useState(null);
  // Bumped after every write, so the page re-reads the store rather than
  // holding a second copy of the workspace that could drift from it.
  const [rev, setRev] = useState(0);
  const fileRef = useRef(null);

  const clients = useMemo(() => wipClients(), [rev]);
  const { workspace, source } = useMemo(() => loadWipWorkspace(client), [client, rev]);
  const view = useMemo(() => buildWipView(workspace), [workspace]);

  // The reader shows the newest record until someone picks another, and falls
  // back when the chosen one is no longer in the stream (a client switch).
  const shown = useMemo(
    () => view.records.find((r) => r.id === activeRecord) || view.records[0] || null,
    [view.records, activeRecord],
  );
  useEffect(() => { setActiveRecord(null); setNoteOpen(null); setKind("all"); }, [client]);

  const streamed = useMemo(() => filterRecords(view.records, kind), [view.records, kind]);

  const write = (next) => { saveWorkspace(client, next); setRev((n) => n + 1); };

  const addTalkingPoint = (text) => {
    if (!text.trim()) return;
    write({ ...workspace, talkingPoints: [...(workspace.talkingPoints || []), text.trim()] });
  };
  const removeTalkingPoint = (i) => {
    write({ ...workspace, talkingPoints: (workspace.talkingPoints || []).filter((_, j) => j !== i) });
  };
  const addNote = (actionId, text) => {
    if (!text.trim()) return;
    write({
      ...workspace,
      actions: (workspace.actions || []).map((a) => (a.id === actionId
        ? { ...a, notes: [...(a.notes || []), { author: "You", date: new Date().toISOString().slice(0, 10), text: text.trim() }] }
        : a)),
    });
    setNoteOpen(null);
  };
  const linkClickUp = (actionId, current) => {
    // Asks for the id of a task that already exists in ClickUp. This cannot
    // create one: the API token is an Edge Function secret and clickup-sync
    // only reads time entries.
    const ref = window.prompt("ClickUp task reference (e.g. CU-448). This records the id of a task you created in ClickUp - it does not create one.", current || "");
    if (ref === null) return;
    write({
      ...workspace,
      actions: (workspace.actions || []).map((a) => (a.id === actionId ? { ...a, clickupId: ref.trim() || null } : a)),
    });
  };

  const onTranscript = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    let text = "";
    try {
      text = await file.text();
    } catch {
      setUploadNote("That file could not be read.");
      return;
    }
    const id = `MTG-${Date.now().toString(36).toUpperCase()}`;
    write({
      ...workspace,
      records: [...(workspace.records || []), {
        id,
        kind: "meeting",
        date: new Date().toISOString().slice(0, 10),
        title: file.name.replace(/\.[^.]+$/, ""),
        transcript: text,
        transcriptName: file.name,
        // No summary, no decisions, no attendees: nothing read this file. They
        // are left empty for a person to fill in rather than invented.
        lines: [],
        decisions: [],
      }],
    });
    setActiveRecord(id);
    setUploadNote(`Stored ${file.name}. Nothing reads a transcript yet - its decisions and actions are still yours to add.`);
  };

  // The agenda for the next catch-up, as plain text to paste into an invite:
  // the talking points, then everything still outstanding and who has it.
  const copyAgenda = () => {
    setCopyFailed(false);
    const lines = [
      `WIP agenda - ${view.client || client}`,
      view.nextMeetingDate ? `Next meeting: ${dayLabelLong(view.nextMeetingDate)}` : "Next meeting: not scheduled",
      "",
      "Talking points",
      ...(view.talkingPoints.length
        ? view.talkingPoints.map((t, i) => `${String(i + 1).padStart(2, "0")}. ${t}`)
        : ["- none yet"]),
      "",
      `Outstanding (${view.velocity.outstanding} of ${view.velocity.total})`,
      ...(view.actions.filter((a) => !a.done).length
        ? view.actions.filter((a) => !a.done).map((a) => `- [${a.priority}] ${a.title} - ${a.owners.join(", ") || "unassigned"} - ${a.progress === null ? "n/a" : `${a.progress}%`} ${a.status}`)
        : ["- nothing outstanding"]),
    ];
    if (view.recap) {
      lines.push("", `Decided ${dayLabel(view.recap.date) || "last time"}`,
        ...(view.recap.decisions.length ? view.recap.decisions.map((d) => `- ${d}`) : ["- none recorded"]));
    }
    // Only claim it was copied once it actually was. writeText rejects when the
    // page is not a secure context or the permission is refused, and saying
    // "Agenda copied" over a clipboard that still holds something else sends
    // someone to a meeting with the wrong notes.
    Promise.resolve(navigator.clipboard?.writeText(lines.join("\n")))
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => setCopyFailed(true));
  };

  const v = view.velocity;
  const chip = [
    view.lastMeetingDate ? `${dayLabel(view.lastMeetingDate)} recap` : null,
    view.nextMeetingDate ? `next ${dayLabel(view.nextMeetingDate)}` : null,
  ].filter(Boolean).join(" \u00b7 ");

  return (
    <div className="pg-app wip-root pg-m3">
      <div className="pg-container">
        <div className="pg-app-header">
          <div>
            <span className="pg-eyebrow">Client Reporting · WIP Meetings</span>
            <h1 className="pg-app-header__title">
              WIP Workspace
              {chip && <span className="wip-chip">{chip}</span>}
            </h1>
            <p className="pg-app-header__sub">
              {client}
              {" · "}{view.velocity.total} action {view.velocity.total === 1 ? "item" : "items"}
              {" · "}{view.records.length} {view.records.length === 1 ? "record" : "records"}
              {source && source !== WIP_SOURCE_PLACEHOLDER && <> · {WIP_SOURCE_LABELS[source]}</>}
            </p>
          </div>
          <div className="pg-app-header__actions wip-actions">
            <button type="button" className="pg-btn-ghost"
              onClick={() => setClientView((x) => !x)} aria-pressed={clientView}>
              {clientView ? <EyeOff size={15} /> : <Eye size={15} />}
              {clientView ? "Team view" : "View as client"}
            </button>
            <ArSelect
              id="wip-client" label="Client" heading="Client" icon={Building2}
              value={client} options={clients} onChange={setClient}
              searchable placeholder="Search clients…" emptyLabel="No clients yet"
            />
            <input ref={fileRef} type="file" accept=".txt,.vtt,.srt,.md,.csv"
              onChange={onTranscript} hidden />
            <button type="button" className="pg-btn-ghost" onClick={() => fileRef.current?.click()}>
              <UploadCloud size={15} /> Upload transcript
            </button>
            <button type="button" className="pg-btn" onClick={copyAgenda}>
              {copied ? <ClipboardCheck size={15} /> : <Zap size={15} />}
              {copied ? "Agenda copied" : "Copy agenda"}
            </button>
          </div>
        </div>

        {source === WIP_SOURCE_PLACEHOLDER && (
          <div className="pg-banner-warn">
            Placeholder data — a sample workspace shipped with the module, not {client}'s real
            meetings. Editing anything here saves a real workspace for this client in this browser.
          </div>
        )}
        {source === null && (
          <div className="pg-banner-warn">
            Nothing on file for {client} yet. Upload a transcript to start a record, or pick
            another client.
          </div>
        )}
        {copyFailed && (
          <div className="pg-banner-warn wip-banner-note">
            The agenda could not be copied - this browser refused clipboard access.
            <button type="button" className="wip-banner-x" onClick={() => setCopyFailed(false)}>Dismiss</button>
          </div>
        )}
        {uploadNote && (
          <div className="pg-banner-warn wip-banner-note">
            {uploadNote}
            <button type="button" className="wip-banner-x" onClick={() => setUploadNote(null)}>Dismiss</button>
          </div>
        )}

        {/* Focus strip: what was decided, how the work is moving, what is next. */}
        <div className="wip-strip">
          <Card
            eyebrow={view.recap ? `${dayLabel(view.recap.date)} summary` : "Last meeting"}
            right={view.recap && (
              <span className="wip-mono">
                {view.recap.durationMin === null ? NA : `${view.recap.durationMin} min`}
                {view.recap.peopleCount !== null && ` \u00b7 ${view.recap.peopleCount} ppl`}
              </span>
            )}
          >
            {view.recap ? (
              <>
                <p className="wip-recap">{view.recap.summary || "No summary recorded for this meeting."}</p>
                <div className="wip-tags">
                  <span className="wip-tag">
                    {view.recap.decisionCount} {view.recap.decisionCount === 1 ? "decision" : "decisions"}
                  </span>
                  {view.recap.people.length > 0 && (
                    <span className="wip-tag wip-tag--accent">{view.recap.people.join(" \u00b7 ")}</span>
                  )}
                </div>
              </>
            ) : <p className="wip-empty">No meeting on file yet.</p>}
          </Card>

          <Card
            eyebrow="Action velocity"
            right={<span className="wip-mono wip-mono--accent">{pct0(v.rate)} · {v.done} / {v.total} done</span>}
          >
            <VelocityBar byPriority={v.byPriority} />
            <div className="wip-bar__keys">
              {v.byPriority.map((p) => (
                <span key={p.priority} className="wip-bar__key">
                  <i style={{ background: PRIORITY_TONES[p.priority] }} /> {p.count} {p.priority}
                </span>
              ))}
            </div>
            <p className="wip-note">
              {v.total === 0 ? "No action items yet."
                : v.awaiting === 0 ? `Nothing awaiting sign-off · ${v.outstanding} still open`
                  : `${v.awaiting} ${v.awaiting === 1 ? "item" : "items"} awaiting ${v.awaitingOwners.join(", ") || "sign-off"}`}
            </p>
          </Card>

          <Card
            eyebrow={view.nextMeetingDate ? `Next WIP · ${dayLabel(view.nextMeetingDate)}` : "Next WIP"}
            right={<span className="wip-mono wip-mono--accent">Agenda</span>}
          >
            <ol className="wip-points">
              {view.talkingPoints.length === 0 && <li className="wip-empty">No talking points yet.</li>}
              {view.talkingPoints.map((t, i) => (
                <li key={`${t}-${i}`}>
                  <span className="wip-points__n">{String(i + 1).padStart(2, "0")}</span>
                  <span className="wip-points__t">{t}</span>
                  {!clientView && (
                    <button type="button" className="wip-x" aria-label={`Remove "${t}"`}
                      onClick={() => removeTalkingPoint(i)}><Trash2 size={13} /></button>
                  )}
                </li>
              ))}
            </ol>
            <AddRow placeholder="Add talking point…" label="Add talking point" onAdd={addTalkingPoint} />
          </Card>
        </div>

        {/* The workspace proper: priority swimlanes beside the unified archive. */}
        <div className="wip-split">
          <Card
            className="wip-lanes" eyebrow="Priority swimlanes" title="Action items & client notes"
            right={<span className="wip-mono">Grouped by priority</span>}
          >
            {v.total === 0 && <p className="wip-empty">No action items on file for {client}.</p>}
            {view.lanes.filter((l) => l.items.length > 0).map((lane) => (
              <div className="wip-lane" key={lane.priority}>
                <div className="wip-lane__head">
                  <span className="wip-lane__name">
                    <i style={{ background: PRIORITY_TONES[lane.priority] }} /> {lane.priority} priority
                  </span>
                  <span className="wip-mono">{lane.items.length} {lane.items.length === 1 ? "item" : "items"}</span>
                </div>
                {lane.items.map((item) => (
                  <article className="wip-item" key={item.id}>
                    <div className="wip-item__top">
                      <div className="wip-item__id">
                        <ProgressRing value={item.progress} tone={PRIORITY_TONES[lane.priority]} />
                        <div className="wip-item__name">
                          <h3>{item.title}</h3>
                          <span className="wip-mono">
                            {item.owners.join(" \u00b7 ") || "Unassigned"}
                            {" \u00b7 "}{item.progress === null ? NA : `${item.progress}%`} {item.status}
                          </span>
                        </div>
                      </div>
                      <div className="wip-item__acts">
                        {/* ClickUp is internal plumbing, so client view drops it
                            entirely rather than showing a reference the client
                            cannot open. */}
                        {!clientView && (item.clickupId
                          ? (
                            <button type="button" className="wip-pill wip-pill--on"
                              onClick={() => linkClickUp(item.id, item.clickupId)}
                              title="Edit the ClickUp reference">
                              <SquareCheckBig size={13} /> ClickUp · {item.clickupId}
                            </button>
                          ) : (
                            <button type="button" className="wip-pill"
                              onClick={() => linkClickUp(item.id, null)}
                              title="Record the id of a task you created in ClickUp">
                              <Link2 size={13} /> Link ClickUp task
                            </button>
                          ))}
                        <button type="button" className="wip-pill"
                          onClick={() => setNoteOpen((k) => (k === item.id ? null : item.id))}
                          aria-expanded={noteOpen === item.id}>
                          <MessageSquarePlus size={13} /> Note
                        </button>
                      </div>
                    </div>

                    {item.notes.length > 0 && (
                      <div className="wip-notes">
                        {item.notes.map((n, i) => (
                          <div className="wip-note-row" key={`${n.author}-${i}`}>
                            <p>
                              <span className="wip-note-who">
                                {n.author}{n.client ? " (client)" : ""}:
                              </span> {n.text}
                            </p>
                            <span className="wip-mono">{dayLabel(n.date) || ""}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {noteOpen === item.id && (
                      <AddRow placeholder="Add a client or team note…" label="Save note" save
                        onAdd={(text) => addNote(item.id, text)} />
                    )}
                  </article>
                ))}
              </div>
            ))}
          </Card>

          <Card
            className="wip-archive" eyebrow="Unified archive" title="Meetings & emails"
            right={(
              <TabStrip active={kind} className="pg-tabs pg-tabs--ink wip-tabs" role="tablist" aria-label="Record kind">
                {RECORD_KINDS.map((k) => (
                  <button key={k.key} type="button" role="tab" aria-selected={kind === k.key}
                    data-pg-active={kind === k.key} className={"pg-tab" + (kind === k.key ? " pg-tab--active" : "")}
                    onClick={() => setKind(k.key)}>{k.label}</button>
                ))}
              </TabStrip>
            )}
          >
            {shown ? (
              <div className="wip-reader">
                <div className="wip-reader__head">
                  <span className="wip-mono wip-mono--accent">
                    {shown.kind === "email" ? "Email conversation" : "Meeting record"}
                    {shown.date && ` \u00b7 ${dayLabel(shown.date)}`}
                  </span>
                  <span className="wip-mono">{recordMeta(shown) || ""}</span>
                </div>
                <h3 className="wip-reader__title">{shown.title}</h3>
                {shown.summary && <p className="wip-reader__sum">{shown.summary}</p>}
                {shown.decisions.length > 0 && (
                  <ul className="wip-decisions">
                    {shown.decisions.map((d, i) => <li key={i}>{d}</li>)}
                  </ul>
                )}
                {shown.lines.map((l, i) => (
                  <p className="wip-line" key={i}>
                    {l.speaker && <span className="wip-line__who">{l.speaker}{l.date ? ` (${dayLabel(l.date)})` : ""}:</span>}
                    {" "}{l.text}
                  </p>
                ))}
                {shown.transcript && (
                  <details className="wip-transcript">
                    <summary>Transcript{shown.transcriptName ? ` · ${shown.transcriptName}` : ""}</summary>
                    <pre>{shown.transcript}</pre>
                  </details>
                )}
                {shown.lines.length === 0 && !shown.summary && !shown.transcript && (
                  <p className="wip-empty">Nothing recorded against this entry yet.</p>
                )}
              </div>
            ) : <p className="wip-empty">No records on file.</p>}

            <div className="wip-stream">
              {streamed.length === 0 && <p className="wip-empty">No {kind === "all" ? "" : `${kind} `}records.</p>}
              {streamed.map((r) => (
                <button type="button" key={r.id}
                  className={"wip-stream__row" + (shown && r.id === shown.id ? " wip-stream__row--on" : "")}
                  onClick={() => setActiveRecord(r.id)} aria-current={shown && r.id === shown.id}>
                  <span className="wip-stream__l">
                    {r.kind === "email" ? <Mail size={15} /> : <Users size={15} />}
                    <span className="wip-stream__t">{r.title}</span>
                  </span>
                  <span className="wip-mono">{dayLabel(r.date) || NA}</span>
                </button>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

/* One inline "type something and add it" row. Enter submits, so the small
   button is never the only way in -- the same mistake LeaveEditor's add row
   made once, where typed input was silently dropped unless you found the +. */
function AddRow({ placeholder, label, onAdd, save = false }) {
  const [text, setText] = useState("");
  const submit = () => { if (text.trim()) { onAdd(text); setText(""); } };
  return (
    <div className="wip-add">
      <input
        type="text" value={text} placeholder={placeholder} aria-label={label}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }}
      />
      <button type="button" onClick={submit} aria-label={label} disabled={!text.trim()}
        className={save ? "wip-add__save" : "wip-add__btn"}>
        {save ? "Save" : <Plus size={15} />}
      </button>
    </div>
  );
}
