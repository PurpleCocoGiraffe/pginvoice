import React, { useState, useEffect, useMemo } from "react";
import { Search, ArrowRight, Pencil, Check, AlertTriangle, Upload, X, ChevronRight, ChevronDown, ArrowLeft, Plus, Trash2 } from "lucide-react";
import {
  fetchClients, fetchClientEvents, createClientEvent, deleteClientEvent, applyDueClientEvents,
  updateClickupFolder, updateClientWebsite, updateClientLogo, updateQuotedAmount, updateFixedFee, addCostCentreFolder, removeCostCentreFolder,
  addTaskPrefixCostCentre, createClient, storesAgreedHours, validateNewClient, clientState,
  fetchClientHistory, fetchClientNotes, addClientNote, updateClientNote, deleteClientNote,
} from "./clientsSync.js";
import {
  multiFolderMatchesFor, multiFolderAccrualMatchesFor, isDynamicCostCentreClient, findPersonMatch,
  taskPrefixRulesFor,
} from "./nameMatch.js";
import { idbGet, PG_DATA_EVENT } from "./idbStore.js";
import { CLICKUP_DB_KEY, PG_CLIENTS_KEY, CAP_PEOPLE_KEY } from "./storageKeys.js";
import { SEED_PEOPLE, loadKey as loadCapKey } from "./capacityData.js";
import { ClientAvatar, PersonAvatar, resizePhotoFile } from "./avatar.jsx";
import { useDismissable, useEscape } from "./useDismissable.js";
import { useExitTransition } from "./exitTransition.js";
import { adelaideDateKey } from "./dateMath.js";
// isPackageLikeType here gates the carry-hold option only (accrual math), not the hours field.
import { isPackageLikeType, monthKeyLabel } from "./format.js";

// Popover for a client's logo -- upload an image directly, or type in the
// client's website and let a favicon service supply the logo automatically.
function LogoEditor({ client, onClose, onSaved }) {
  const [website, setWebsite] = useState(client.website || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const ref = useDismissable(onClose);

  async function saveWebsite() {
    setSaving(true);
    setErr(null);
    try {
      // updateClientWebsite is the single source of truth for the resulting logo_url
      // (including clearing it when the website's cleared, and leaving a manually
      // uploaded logo alone) -- apply its returned patch verbatim rather than
      // re-deriving it here.
      const patch = await updateClientWebsite(client.client, website.trim(), { currentLogoUrl: client.logoUrl });
      onSaved(patch);
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  function handleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaving(true);
    setErr(null);
    resizePhotoFile(file, async (dataUrl) => {
      try {
        await updateClientLogo(client.client, dataUrl);
        onSaved({ logoUrl: dataUrl });
      } catch (err2) {
        setErr(err2.message || String(err2));
      } finally {
        setSaving(false);
      }
    }, (msg) => { setErr(msg); setSaving(false); });
  }

  async function clearLogo() {
    setSaving(true);
    try {
      await updateClientLogo(client.client, null);
      onSaved({ logoUrl: null });
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div ref={ref} className="pg-menu" style={{ top: "calc(100% + 4px)", left: 0, right: "auto", width: 280, padding: 12, display: "flex", flexDirection: "column", gap: 10 }}
      onClick={(e) => e.stopPropagation()}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <ClientAvatar name={client.client} logo={client.logoUrl} size={40} />
        <div style={{ fontSize: 12, color: "var(--fg-secondary)" }}>Logo / website for {client.client}</div>
      </div>
      <label className="pg-field">
        <span className="pg-field__label">Website</span>
        <input className="pg-input" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="e.g. clientdomain.com"
          onKeyDown={(e) => { if (e.key === "Enter") saveWebsite(); }} />
      </label>
      <button className="pg-btn" disabled={saving} onClick={saveWebsite}>Save & fetch favicon</button>
      <label className="pg-btn-ghost" style={{ justifyContent: "center", gap: 6, cursor: "pointer" }}>
        <Upload size={12} /> Upload logo instead
        <input type="file" accept="image/*" style={{ display: "none" }} onChange={handleUpload} disabled={saving} />
      </label>
      {client.logoUrl && (
        <button className="pg-btn-ghost" disabled={saving} onClick={clearLogo} style={{ justifyContent: "center", gap: 6 }}>
          <X size={12} /> Remove logo
        </button>
      )}
      {err && <p className="pg-footnote" style={{ color: "var(--status-over)" }}>{err}</p>}
      <button className="pg-btn-ghost" style={{ justifyContent: "center" }} onClick={onClose}>Close</button>
    </div>
  );
}

const TYPE_LABEL = {
  package: "Package", hourly: "Hourly", quoted: "Quoted", queensland: "Queensland",
  map: "MAP", project: "Project", strategy: "Strategy", ad_hoc: "Ad hoc", digital: "Digital Package",
};
const TYPES = Object.keys(TYPE_LABEL);
// Types offered when creating a brand-new client -- every canonical type except the
// legacy Queensland one.
const NEW_CLIENT_TYPES = ["package", "strategy", "hourly", "quoted", "map", "project", "ad_hoc", "digital"];
// Which client types carry a plain numeric "agreed hours" figure at all (gating whether
// the hours input shows/is required in the transition popover, and the new_agreed_hours
// field on a type-change event) -- Package and Strategy's is a recurring monthly figure,
// Quoted's is a single lifetime budget, MAP's is its monthly MAP hours (reference only, MAP
// never accrues); Digital is fixed-price with no hours. Same rule createClient stores by
// (clientsSync.js's storesAgreedHours). NOT the same thing as format.js's isPackageLikeType
// (package/strategy only, deliberately excluding quoted/map, used everywhere the
// reconciliation/accrual MATH actually applies) -- keep these two functions named
// differently on purpose so a future edit can't accidentally import one where the other
// belongs and silently change quoted's behavior.
const hasAgreedHoursField = storesAgreedHours;
// Type-appropriate label for that hours figure.
function hoursLabelFor(t) {
  if (t === "map") return "MAP hours per month";
  if (t === "quoted") return "Quoted hours (total)";
  return "Hours per month";
}
const todayStr = () => adelaideDateKey();


function arrangementLabel(c) {
  if (c.type === "hourly") return "Time-based billing";
  if (c.type === "quoted") return c.agreedHours != null ? `${c.agreedHours} hours quoted` : "Project fee";
  if (c.type === "map") return c.agreedHours != null ? `${c.agreedHours} MAP hours / month` : "MAP";
  if (c.type === "digital") return "Fixed-price package (no hours accrual)";
  if (hasAgreedHoursField(c.type) && c.agreedHours != null) return `${c.agreedHours} hours / month`;
  return TYPE_LABEL[c.type] || c.type;
}
function arrangementTagLabel(c) {
  if (c.type === "hourly") return "Hourly";
  if (c.type === "quoted") return "Quoted";
  if (c.type === "map") return "MAP";
  if (c.type === "digital") return "Digital";
  if (hasAgreedHoursField(c.type)) return "Package";
  return TYPE_LABEL[c.type] || c.type;
}

const STATUS_LABEL = { active: "Active", on_hold: "On Hold", offboarded: "Offboarded", archived: "Archived" };
const STATUS_TONE = {
  active: "var(--status-ok)", on_hold: "var(--status-warn)",
  offboarded: "var(--fg-tertiary)", archived: "var(--status-over)",
};
function StatusBalloon({ status }) {
  return (
    <span className="pg-tag pg-tag--pill" style={{ color: STATUS_TONE[status] || "var(--fg-tertiary)", background: "var(--bg-elevated)" }}>
      {STATUS_LABEL[status] || status}
    </span>
  );
}

function timeAgo(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const diffMs = Date.now() - d.getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return adelaideDateKey(d);
}

function Stat({ value, label }) {
  return (
    <div>
      <div className="pg-stat__value">{value}</div>
      <div className="pg-stat__label">{label}</div>
    </div>
  );
}

// One line of a client's transition history -- past (applied) or scheduled (pending).
// Only pending rows get a delete button: an applied event already mutated the client's
// current profile row, and typeTimelineFor's replay of past months reads applied=true
// events specifically, so removing one after the fact would silently rewrite already-
// closed months' history (see deleteClientEvent's guard in clientsSync.js).
function EventRow({ event: e, onDelete, deleting }) {
  const desc = e.kind === "type"
    ? `→ ${TYPE_LABEL[e.new_type] || e.new_type}${hasAgreedHoursField(e.new_type) && e.new_agreed_hours != null ? ` (${e.new_agreed_hours} hrs)` : ""}${e.carry_settle_month ? `, package balance held, settled ${monthKeyLabel(e.carry_settle_month)}` : ""}`
    : e.kind === "consultant" ? `→ ${e.new_consultant || "unassigned"}`
    : e.kind === "offboarding" ? "Offboarded"
    : e.kind === "reactivation" ? "Reactivated"
    : e.kind === "hold" ? "On Hold"
    : e.kind === "resume" ? "Resumed"
    : e.kind;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", fontSize: 12 }}>
      <span style={{ color: "var(--fg-tertiary)", fontFamily: "var(--font-mono)", minWidth: 88 }}>{e.effective_date}</span>
      <span className="pg-tag pg-tag--muted" style={{ minWidth: 76, textAlign: "center" }}>{e.kind}</span>
      <span style={{ flex: 1 }}>{desc}{e.note ? ` — ${e.note}` : ""}</span>
      <span className="pg-tag pg-tag--pill" style={{ color: e.applied ? "var(--status-ok)" : "var(--status-warn)" }}>
        {e.applied ? "Applied" : "Pending"}
      </span>
      {!e.applied && onDelete && (
        <button type="button" className="pg-icon-btn-sm" style={{ padding: 0 }} title="Remove this scheduled transition" disabled={deleting}
          onClick={() => onDelete(e)}>
          <X size={12} />
        </button>
      )}
    </div>
  );
}

function ModifyPanel({ client, events, onSaved, onEventsChanged }) {
  const [action, setAction] = useState(null); // "transition" | "consultant" | "offboarding"
  const [newType, setNewType] = useState(client.type);
  const [newHours, setNewHours] = useState(client.agreedHours ?? "");
  const [newConsultant, setNewConsultant] = useState(client.consultant || "");
  const [holdNote, setHoldNote] = useState("");
  // Carry hold (carryHoldFor in format.js): month the package balance is settled in, "" = first hourly month.
  const [carrySettleMonth, setCarrySettleMonth] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayStr());
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [err, setErr] = useState(null);

  // Reset the local draft whenever the underlying client changes (drawer switched
  // to a different client) so a half-filled transition for one client never bleeds
  // into another's panel.
  useEffect(() => {
    setAction(null); setNewType(client.type); setNewHours(client.agreedHours ?? "");
    setNewConsultant(client.consultant || ""); setHoldNote(""); setCarrySettleMonth(""); setEffectiveDate(todayStr()); setErr(null);
  }, [client.client]);

  const isActive = client.status === "active";
  const sortedEvents = useMemo(() => [...(events || [])].sort((a, b) => a.effective_date.localeCompare(b.effective_date) || a.id - b.id), [events]);
  // Flags the exact conflict this was built for: two 'type' events sharing the same
  // effective_date. typeTimelineFor sorts by date and, on a tie, falls back to array/
  // insertion order to decide which one is "current" for that day -- which one wins is
  // effectively arbitrary from the UI's point of view, not something you actually chose.
  const dateConflict = action === "transition" && effectiveDate
    ? sortedEvents.find((e) => e.kind === "type" && e.effective_date === effectiveDate)
    : null;

  async function save() {
    // A blank hours field on a Package transition used to silently submit 0 -- a real,
    // billable "0 hrs/month" package, indistinguishable from someone just not having
    // filled the field in yet. Block the save and say so instead of guessing.
    // String(): newHours starts as the client's current agreedHours, a number -- calling
    // .trim() on it directly threw before the check could run.
    if (action === "transition" && hasAgreedHoursField(newType) && String(newHours).trim() === "") {
      setErr(`Enter the ${hoursLabelFor(newType).toLowerCase()} (or choose a different type).`);
      return;
    }
    const canHoldCarry = isPackageLikeType(client.type) && newType === "hourly";
    const settle = canHoldCarry && carrySettleMonth ? carrySettleMonth : null;
    if (action === "transition" && settle && effectiveDate && settle < effectiveDate.slice(0, 7)) {
      setErr("The settle month can't be before the transition's effective date.");
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      if (action === "transition") {
        const fields = { new_type: newType, new_agreed_hours: hasAgreedHoursField(newType) ? Number(newHours) || 0 : null };
        if (settle) fields.carry_settle_month = settle;
        await createClientEvent(client.client, "type", effectiveDate, fields);
      } else if (action === "consultant") {
        await createClientEvent(client.client, "consultant", effectiveDate, { new_consultant: newConsultant || null });
      } else if (action === "offboarding") {
        await createClientEvent(client.client, "offboarding", effectiveDate, {});
      } else if (action === "reactivate") {
        await createClientEvent(client.client, "reactivation", effectiveDate, {});
      } else if (action === "hold") {
        await createClientEvent(client.client, "hold", effectiveDate, {}, holdNote || null);
      } else if (action === "resume") {
        await createClientEvent(client.client, "resume", effectiveDate, {});
      }
      await applyDueClientEvents();
      onSaved();
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  async function removeEvent(e) {
    setDeletingId(e.id);
    setErr(null);
    try {
      await deleteClientEvent(e.id, { applied: e.applied, client: client.client, kind: e.kind });
      await onEventsChanged?.();
    } catch (err2) {
      setErr(err2.message || String(err2));
    } finally {
      setDeletingId(null);
    }
  }

  // Pending (not-yet-applied) scheduled changes only -- a quick "what's coming up"
  // list right in the edit popover. The full applied+pending log lives in the
  // drawer's own History section now, reading from pginvoice_client_history
  // instead of duplicating it here.
  const pendingEvents = useMemo(() => sortedEvents.filter((e) => !e.applied), [sortedEvents]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {pendingEvents.length > 0 && (
        <div>
          <div className="pg-field__label" style={{ marginBottom: 4 }}>Scheduled</div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            {pendingEvents.map((e) => (
              <EventRow key={e.id} event={e} onDelete={removeEvent} deleting={deletingId === e.id} />
            ))}
          </div>
        </div>
      )}

      {!action && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="pg-btn-ghost" onClick={() => setAction("transition")}>Transitioning</button>
          <button className="pg-btn-ghost" onClick={() => setAction("consultant")}>Consultant Update</button>
          {isActive && <button className="pg-btn-ghost" onClick={() => setAction("offboarding")}>Offboarding</button>}
          {isActive && <button className="pg-btn-ghost" onClick={() => setAction("hold")}>Put On Hold</button>}
          {client.status === "on_hold" && <button className="pg-btn-ghost" onClick={() => setAction("resume")}>Resume</button>}
          {(client.status === "offboarded" || client.status === "archived") && (
            <button className="pg-btn-ghost" onClick={() => setAction("reactivate")}>Reactivate</button>
          )}
        </div>
      )}

      {action === "transition" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="pg-tag">{TYPE_LABEL[client.type]}{hasAgreedHoursField(client.type) && client.agreedHours != null ? ` (${client.agreedHours} hrs)` : ""}</span>
            <ArrowRight size={14} />
            <select className="pg-input" value={newType} onChange={(e) => setNewType(e.target.value)}>
              {TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            </select>
            {hasAgreedHoursField(newType) && (
              <input className="pg-input" style={{ width: 90 }} type="number" placeholder="hrs" title={hoursLabelFor(newType)} aria-label={hoursLabelFor(newType)}
                value={newHours} onChange={(e) => setNewHours(e.target.value)} />
            )}
          </div>
          {hasAgreedHoursField(newType) && <span className="pg-footnote" style={{ marginTop: -4 }}>{hoursLabelFor(newType)}</span>}
          {isPackageLikeType(client.type) && newType === "hourly" && (
            <label className="pg-field">
              <span className="pg-field__label">Settle the package balance in a later month (optional)</span>
              <input className="pg-input" type="month" value={carrySettleMonth} onChange={(e) => setCarrySettleMonth(e.target.value)} />
              <span className="pg-footnote">Leave blank to settle the package balance on the first hourly invoice. Set a month to hold it untouched until then and settle it on that month&apos;s invoice.</span>
            </label>
          )}
          <label className="pg-field">
            <span className="pg-field__label">Effective date</span>
            <input className="pg-input" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </label>
          {dateConflict && (
            <div className="pg-banner-warn">
              Another transition is already scheduled for {effectiveDate} (→ {TYPE_LABEL[dateConflict.new_type] || dateConflict.new_type}). Two transitions on the same date is ambiguous — which one actually applies that day isn't well-defined. Pick a different date, or remove the existing one from the history above first.
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <button className="pg-btn" disabled={saving} onClick={save}>Save</button>
            <button className="pg-btn-ghost" onClick={() => setAction(null)}>Back</button>
          </div>
        </div>
      )}

      {action === "consultant" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="pg-tag">{client.consultant || "unassigned"}</span>
            <ArrowRight size={14} />
            <input className="pg-input" value={newConsultant} onChange={(e) => setNewConsultant(e.target.value)} placeholder="New consultant" />
          </div>
          <label className="pg-field">
            <span className="pg-field__label">Effective date</span>
            <input className="pg-input" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="pg-btn" disabled={saving} onClick={save}>Save</button>
            <button className="pg-btn-ghost" onClick={() => setAction(null)}>Back</button>
          </div>
        </div>
      )}

      {action === "offboarding" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label className="pg-field">
            <span className="pg-field__label">Offboarding date</span>
            <input className="pg-input" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="pg-btn" disabled={saving} onClick={save}>Save</button>
            <button className="pg-btn-ghost" onClick={() => setAction(null)}>Back</button>
          </div>
        </div>
      )}

      {action === "hold" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="pg-tag">Active</span>
            <ArrowRight size={14} />
            <span className="pg-tag pg-tag--muted">On Hold</span>
          </div>
          <label className="pg-field">
            <span className="pg-field__label">Hold date</span>
            <input className="pg-input" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </label>
          <label className="pg-field">
            <span className="pg-field__label">Reason (optional)</span>
            <input className="pg-input" value={holdNote} onChange={(e) => setHoldNote(e.target.value)} placeholder="e.g. paused pending payment of $X owing" />
          </label>
          <p className="pg-footnote">Type and agreed hours stay as they are — this only flags the client as paused. Use Resume once work starts again.</p>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="pg-btn" disabled={saving} onClick={save}>Save</button>
            <button className="pg-btn-ghost" onClick={() => setAction(null)}>Back</button>
          </div>
        </div>
      )}

      {action === "resume" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="pg-tag pg-tag--muted">On Hold</span>
            <ArrowRight size={14} />
            <span className="pg-tag">Active</span>
          </div>
          <label className="pg-field">
            <span className="pg-field__label">Resume date</span>
            <input className="pg-input" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="pg-btn" disabled={saving} onClick={save}>Save</button>
            <button className="pg-btn-ghost" onClick={() => setAction(null)}>Back</button>
          </div>
        </div>
      )}

      {action === "reactivate" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="pg-tag pg-tag--muted">{client.status === "archived" ? "Archived (unverified)" : "Offboarded"}</span>
            <ArrowRight size={14} />
            <span className="pg-tag">Active</span>
          </div>
          <label className="pg-field">
            <span className="pg-field__label">Reactivation date</span>
            <input className="pg-input" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </label>
          <p className="pg-footnote">Clears the end date and sets status back to active. Type, agreed hours, and consultant stay as they were — use Transitioning/Consultant Update afterward if those need to change too.</p>
          {client.status === "archived" && (
            <p className="pg-footnote" style={{ color: "var(--status-warn)" }}>
              This client was marked "Archived (unverified)" by a bulk data cleanup, not through a real offboarding event — there's no record of it ever actually being offboarded. Reactivating it is a guess that it should be active, not a confirmed correction. Double-check this is the right call before saving.
            </p>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <button className="pg-btn" disabled={saving} onClick={save}>Save</button>
            <button className="pg-btn-ghost" onClick={() => setAction(null)}>Back</button>
          </div>
        </div>
      )}
      {err && <div className="pg-banner-warn">{err}</div>}
    </div>
  );
}

// Pencil button next to the client's name -- opens a popover offering the same
// lifecycle actions the old inline Modify panel had (Transitioning, Consultant
// Update, Offboarding/Put on Hold, contextually Resume/Reactivate), rendering the
// chosen action's fields right inside the same popover instead of navigating away.
function EditPopover({ client, events, onSaved, onEventsChanged }) {
  const [open, setOpen] = useState(false);
  const ref = useDismissable(() => setOpen(false));
  return (
    <div style={{ position: "relative" }} ref={open ? ref : undefined}>
      <button type="button" className="pg-drawer__icon-btn" title="Edit client" aria-label="Edit client" onClick={() => setOpen((o) => !o)}>
        <Pencil size={15} />
      </button>
      {open && (
        <div className="pg-menu" style={{ top: "calc(100% + 4px)", right: 0, left: "auto", width: 340, padding: 14 }} onClick={(e) => e.stopPropagation()}>
          <ModifyPanel client={client} events={events} onSaved={() => { setOpen(false); onSaved(); }} onEventsChanged={onEventsChanged} />
        </div>
      )}
    </div>
  );
}

// Right-side drawer -- one client's full profile: engagement/service arrangement,
// account owner (consultant), status/lifecycle actions (via the pencil popover),
// ClickUp folder, cost centres/sub-projects, notes, and a full change history.
// Everything that used to live in the table's inline expand-on-row now lives here
// instead, reached by clicking a row in the list.
// Inline "Set/Edit quoted amount" popover next to the Service arrangement line -- a
// direct, single-number edit (see updateQuotedAmount's reasoning in clientsSync.js) rather
// than routing through the Transitioning flow, which is built for a client's type actually
// changing over time, not for just updating one figure on a type that already fits. Owns
// its own open/saving state (same self-contained pattern as EditPopover/ModifyPanel below)
// so no new state needs threading through ClientProfileDrawer's already-long prop list.
function QuotedAmountEditor({ client, onSaved }) {
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState(client.agreedHours ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const ref = useDismissable(() => setOpen(false));
  useEscape(() => setOpen(false));

  async function save() {
    const trimmed = String(hours).trim();
    if (trimmed === "") { setErr("Enter the quoted amount (or cancel)."); return; }
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) { setErr("Enter a valid number of hours."); return; }
    setSaving(true);
    setErr(null);
    try {
      await updateQuotedAmount(client.client, num, { previousHours: client.agreedHours });
      setOpen(false);
      onSaved();
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button" className="pg-icon-btn-sm" style={{ padding: 2 }}
        title={client.agreedHours != null ? "Edit quoted amount" : "Set quoted amount"}
        onClick={() => { setHours(client.agreedHours ?? ""); setErr(null); setOpen((o) => !o); }}
      >
        <Pencil size={12} />
      </button>
      {open && (
        <div ref={ref} className="pg-menu" style={{ top: "calc(100% + 4px)", left: 0, right: "auto", width: 220, padding: 12, display: "flex", flexDirection: "column", gap: 10, zIndex: 20 }}
          onClick={(e) => e.stopPropagation()}>
          <label className="pg-field">
            <span className="pg-field__label">Quoted amount (hours)</span>
            <input
              className="pg-input" type="number" min="0" step="any" autoFocus
              value={hours} onChange={(e) => setHours(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") save(); }}
            />
          </label>
          {err && <p className="pg-footnote" style={{ color: "var(--status-over)" }}>{err}</p>}
          <button className="pg-btn" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>
          <button className="pg-btn-ghost" style={{ justifyContent: "center" }} onClick={() => setOpen(false)} disabled={saving}>Cancel</button>
        </div>
      )}
    </span>
  );
}

// Same self-contained popover as QuotedAmountEditor, for a quote priced as a one-off dollar
// fee rather than hours (pginvoice_clients.fixed_fee -- e.g. AWIWA's $10,000 project).
// Display-only: Client Invoicing shows the fee and an effective hourly rate, never hours math.
function FixedFeeEditor({ client, onSaved }) {
  const [open, setOpen] = useState(false);
  const [fee, setFee] = useState(client.fixedFee ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const ref = useDismissable(() => setOpen(false));
  useEscape(() => setOpen(false));

  async function save() {
    const trimmed = String(fee).trim();
    // Blank clears the fee.
    const num = trimmed === "" ? null : Number(trimmed);
    if (num !== null && (!Number.isFinite(num) || num < 0)) { setErr("Enter a valid dollar amount."); return; }
    setSaving(true);
    setErr(null);
    try {
      await updateFixedFee(client.client, num, { previousFee: client.fixedFee });
      setOpen(false);
      onSaved();
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button" className="pg-icon-btn-sm" style={{ padding: 2 }}
        title={client.fixedFee != null ? "Edit fixed fee" : "Set fixed fee"}
        onClick={() => { setFee(client.fixedFee ?? ""); setErr(null); setOpen((o) => !o); }}
      >
        <Pencil size={12} />
      </button>
      {open && (
        <div ref={ref} className="pg-menu" style={{ top: "calc(100% + 4px)", left: 0, right: "auto", width: 220, padding: 12, display: "flex", flexDirection: "column", gap: 10, zIndex: 20 }}
          onClick={(e) => e.stopPropagation()}>
          <label className="pg-field">
            <span className="pg-field__label">Fixed fee (AUD, blank to clear)</span>
            <input
              className="pg-input" type="number" min="0" step="any" autoFocus
              value={fee} onChange={(e) => setFee(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") save(); }}
            />
          </label>
          {err && <p className="pg-footnote" style={{ color: "var(--status-over)" }}>{err}</p>}
          <button className="pg-btn" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>
          <button className="pg-btn-ghost" style={{ justifyContent: "center" }} onClick={() => setOpen(false)} disabled={saving}>Cancel</button>
        </div>
      )}
    </span>
  );
}

function ClientProfileDrawer({
  client: c, exiting, events, folderSet, folderList, costCentreInfo, isDynamic, capPeople,
  editingFolder, draftFolder, savingFolder, folderMenuOpen, folderSuggestions,
  onStartEditFolder, onDraftFolderChange, onFolderFocus, onFolderBlur, onSaveFolder, onCancelEditFolder,
  managingCostCentres, draftCostCentreFolder, draftCostCentreKind, savingCostCentre,
  onStartManageCostCentres, onCancelManageCostCentres, onDraftCostCentreFolderChange, onDraftCostCentreKindChange,
  onAddCostCentre, onRemoveCostCentre,
  editingLogo, onToggleLogoEditor, onLogoSaved,
  profileFor, onOpenProfile, parentClient, onOpenClient,
  onClose, onSaved, onEventsChanged,
}) {
  useEscape(onClose);
  const matched = folderSet && c.clickupFolder && folderSet.has(c.clickupFolder);
  const unmatched = folderSet && c.clickupFolder && !folderSet.has(c.clickupFolder);
  const owner = c.consultant ? findPersonMatch(c.consultant, capPeople) : null;
  const costCentres = costCentreInfo?.costCentres || [];
  const subProjects = costCentreInfo?.subProjects || [];
  const assigned = new Set([c.clickupFolder, ...costCentres, ...subProjects].filter(Boolean));

  return (
    <aside className={"pg-drawer pg-drawer--push" + (exiting ? " pg-drawer--closing" : "")} role="dialog" aria-label={`${c.client} detail`}>
      <div className="pg-drawer__header">
        <button className="pg-drawer__icon-btn" onClick={onClose} aria-label="Back" title="Back">
          <ArrowLeft size={16} />
        </button>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
          <EditPopover client={c} events={events} onSaved={onSaved} onEventsChanged={onEventsChanged} />
          <button className="pg-drawer__icon-btn" onClick={onClose} aria-label="Close" title="Close">
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="pg-drawer__title-row">
        <div style={{ position: "relative" }}>
          <button type="button" className="pg-icon-btn-sm" style={{ padding: 0, borderRadius: "50%" }}
            title="Set client logo / website" onClick={onToggleLogoEditor}>
            <ClientAvatar name={c.client} logo={c.logoUrl} size={40} />
          </button>
          {editingLogo && <LogoEditor client={c} onClose={onToggleLogoEditor} onSaved={onLogoSaved} />}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="pg-drawer__name">{c.client}</div>
          {parentClient && (
            <button type="button" className="pg-row__name-sub pg-row__name-sub--toggle" style={{ marginTop: 2 }} onClick={() => onOpenClient(parentClient)}>
              Sub-project / cost centre of {parentClient}
            </button>
          )}
          <div className="pg-drawer__sub" style={{ marginTop: 4 }}>
            <StatusBalloon status={c.status} />
          </div>
        </div>
      </div>

      <div className="pg-drawer-tabs">
        <span className="pg-drawer-tabs__tab pg-drawer-tabs__tab--active">Overview</span>
      </div>

      <div className="pg-drawer__section" style={{ borderTop: 0, paddingTop: 0 }}>
        <div className="pg-drawer__section-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span>Engagement</span>
        </div>
        <div className="pg-drawer__field">
          <span className="pg-field__label">Service arrangement</span>
          <span className="pg-drawer__field-value" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
            <span className="pg-tag">{arrangementTagLabel(c)}</span>
            {arrangementLabel(c)}
            {c.type === "quoted" && <QuotedAmountEditor client={c} onSaved={onSaved} />}
          </span>
        </div>
        {(c.type === "quoted" || c.type === "map" || c.fixedFee != null) && (
          <div className="pg-drawer__field" style={{ marginTop: 14 }}>
            <span className="pg-field__label">Fixed fee</span>
            <span className="pg-drawer__field-value" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
              {c.fixedFee != null ? `$${c.fixedFee.toLocaleString("en-AU")} (one-off)` : "Not set"}
              <FixedFeeEditor client={c} onSaved={onSaved} />
            </span>
          </div>
        )}
        <div className="pg-drawer__field" style={{ marginTop: 14 }}>
          <span className="pg-field__label">Engaged since</span>
          <span className="pg-drawer__field-value" style={{ fontSize: 14 }}>{c.startDate || "Not set"}</span>
        </div>
        {c.endDate && (
          <div className="pg-drawer__field" style={{ marginTop: 14 }}>
            <span className="pg-field__label">End date</span>
            <span className="pg-drawer__field-value" style={{ fontSize: 14 }}>{c.endDate}</span>
          </div>
        )}
      </div>

      <div className="pg-drawer__section">
        <div className="pg-drawer__section-title">Consultant</div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <PersonAvatar name={c.consultant} photo={owner?.photo} size={36} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, color: "var(--fg-primary)" }}>{c.consultant || "Unassigned"}</div>
            {owner?.email && <div style={{ fontSize: 11, color: "var(--fg-tertiary)" }}>{owner.email}</div>}
          </div>
        </div>
      </div>

      <div className="pg-drawer__section">
        <div className="pg-drawer__section-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span>ClickUp folder</span>
        </div>
        {editingFolder ? (
          <div style={{ display: "flex", gap: 4, position: "relative" }}>
            <input
              className="pg-input" autoFocus value={draftFolder}
              onChange={(e) => onDraftFolderChange(e.target.value)}
              onFocus={onFolderFocus}
              onBlur={onFolderBlur}
              placeholder={folderSet && folderSet.size ? "Type to search live ClickUp folders…" : "Real ClickUp folder name"}
              onKeyDown={(e) => { if (e.key === "Enter") onSaveFolder(); if (e.key === "Escape") onCancelEditFolder(); }}
            />
            <button className="pg-btn-ghost" disabled={savingFolder} onClick={() => onSaveFolder()}><Check size={12} /></button>
            {folderMenuOpen && folderSuggestions.length > 0 && (
              <div className="pg-menu" style={{ top: "calc(100% + 2px)", left: 0, right: "auto", width: "100%", maxHeight: 240, overflow: "auto" }}>
                {folderSuggestions.map((f) => (
                  <button
                    key={f} type="button" className="pg-menu-item"
                    onMouseDown={() => onSaveFolder(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
            onClick={onStartEditFolder}
            title={matched ? "Matches a real ClickUp folder" : unmatched ? "This folder name isn't in the currently-synced ClickUp data -- may be renamed, archived, or a typo" : "No ClickUp folder set for this client"}
          >
            {matched && <span style={{ color: "var(--status-ok)" }}>✓</span>}
            {unmatched && <AlertTriangle size={12} style={{ color: "var(--status-warn)" }} />}
            <span style={{ flex: 1, fontSize: 13, color: c.clickupFolder ? "var(--fg-primary)" : "var(--fg-tertiary)" }}>{c.clickupFolder || "Not set"}</span>
            <Pencil size={11} />
          </div>
        )}
      </div>

      {isDynamic === false && costCentres.length + subProjects.length > 0 ? (
        // A hardcoded MULTI_FOLDER_CLIENTS rule (nameMatch.js), not this module's own
        // editable pginvoice_cost_centres rows -- read-only, but still split into the
        // same two labeled sections as the editable case below (not lumped into one
        // "cost centres & sub-projects" block), and still using the SAME collapsible
        // list component -- a hardcoded rule can easily have far more than 5 folders
        // (Magain: 27), and a plain unbounded .map() here means only the dynamic path
        // ever got the collapse/expand toggle, not this one.
        <>
          {costCentres.length > 0 && (
            <CostCentreSection title="Cost Centres" items={costCentres} readOnlyNote="Built into the app — ask to have this made editable" profileFor={profileFor} onOpenProfile={onOpenProfile} />
          )}
          {subProjects.length > 0 && (
            <CostCentreSection title="Sub Project" items={subProjects} readOnlyNote="Built into the app — ask to have this made editable" profileFor={profileFor} onOpenProfile={onOpenProfile} />
          )}
        </>
      ) : (
        <>
          <CostCentreSection
            title="Cost Centres" kind="cost_centre" items={costCentres} assigned={assigned} folderList={folderList}
            managing={managingCostCentres === "cost_centre"} draftFolder={draftCostCentreFolder} savingCostCentre={savingCostCentre}
            onStart={() => onStartManageCostCentres("cost_centre")} onCancel={onCancelManageCostCentres}
            onDraftFolderChange={onDraftCostCentreFolderChange} onAdd={onAddCostCentre} onRemove={(f) => onRemoveCostCentre(f, "cost_centre")}
            profileFor={profileFor} onOpenProfile={onOpenProfile}
          />
          <CostCentreSection
            title="Sub Project" kind="sub_project" items={subProjects} assigned={assigned} folderList={folderList}
            managing={managingCostCentres === "sub_project"} draftFolder={draftCostCentreFolder} savingCostCentre={savingCostCentre}
            onStart={() => onStartManageCostCentres("sub_project")} onCancel={onCancelManageCostCentres}
            onDraftFolderChange={onDraftCostCentreFolderChange} onAdd={onAddCostCentre} onRemove={(f) => onRemoveCostCentre(f, "sub_project")}
            profileFor={profileFor} onOpenProfile={onOpenProfile}
          />
        </>
      )}

      <TaskPrefixSection client={c.client} folderList={folderList} onChanged={onSaved} />

      <NotesSection client={c.client} />

      <HistorySection client={c.client} />
    </aside>
  );
}

// Task-prefix cost centres: for a client that logs several cost centres into ONE shared
// ClickUp folder, identified by a prefix on the task name ("IRAP - ...", "Cyber Meets -
// ...") instead of each having its own folder -- see splitTaskPrefixFolders in
// nameMatch.js for how this actually gets applied to real rows. Kept as its own small,
// self-contained section (own local state, own read from nameMatch.js's singleton)
// rather than threaded through the parent's existing cost-centre/sub-project prop chain,
// since it needs three fields per row (source folder, prefix, resulting identity) where
// the existing flow only ever needed one.
function TaskPrefixSection({ client, folderList, onChanged }) {
  const [managing, setManaging] = useState(false);
  const [sourceFolder, setSourceFolder] = useState("");
  const [prefix, setPrefix] = useState("");
  const [syntheticFolder, setSyntheticFolder] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  const rules = taskPrefixRulesFor(client);

  async function add() {
    if (!sourceFolder.trim() || !prefix.trim() || !syntheticFolder.trim()) return;
    setSaving(true);
    setErr(null);
    try {
      await addTaskPrefixCostCentre(client, sourceFolder.trim(), prefix.trim(), syntheticFolder.trim());
      await onChanged?.();
      setPrefix(""); setSyntheticFolder("");
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove(f) {
    setSaving(true);
    setErr(null);
    try {
      await removeCostCentreFolder(client, f, "task_prefix");
      await onChanged?.();
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  if (!managing && rules.length === 0) {
    return (
      <div className="pg-drawer__section">
        <div className="pg-drawer__section-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span>Task-prefix cost centres</span>
          <button className="pg-btn-ghost" style={{ padding: "4px 10px", fontSize: 11 }} onClick={() => setManaging(true)}>Add</button>
        </div>
        <p className="pg-footnote">For a client that tracks several cost centres inside one shared ClickUp folder, split by a prefix on the task name (e.g. "IRAP - ...") instead of a separate folder per cost centre.</p>
      </div>
    );
  }

  return (
    <div className="pg-drawer__section">
      <div className="pg-drawer__section-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span>Task-prefix cost centres {rules.length > 0 ? `(${rules.length})` : ""}</span>
        <button className="pg-btn-ghost" style={{ padding: "4px 10px", fontSize: 11 }} onClick={() => setManaging((m) => !m)}>{managing ? "Done" : "Edit"}</button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {rules.map((r) => (
          <div key={r.syntheticFolder} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", fontSize: 12 }}>
            <span style={{ flex: 1 }}>
              <span style={{ color: "var(--fg-tertiary)" }}>{r.sourceFolder}</span> · "{r.prefix} - …" → <span style={{ color: "var(--fg-primary)" }}>{r.syntheticFolder}</span>
            </span>
            {managing && (
              <button type="button" className="pg-icon-btn-sm" style={{ padding: 0 }} title="Remove" disabled={saving} onClick={() => remove(r.syntheticFolder)}>
                <X size={10} />
              </button>
            )}
          </div>
        ))}
        {rules.length === 0 && <div style={{ fontSize: 12, color: "var(--fg-tertiary)" }}>None yet.</div>}
        {managing && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
            <label className="pg-field">
              <span className="pg-field__label">Real ClickUp folder (where these tasks are logged)</span>
              <input className="pg-input" style={{ fontSize: 12 }} list="task-prefix-folders" value={sourceFolder} onChange={(e) => setSourceFolder(e.target.value)} placeholder="e.g. Aus3C" />
              <datalist id="task-prefix-folders">{folderList.map((f) => <option key={f} value={f} />)}</datalist>
            </label>
            <label className="pg-field">
              <span className="pg-field__label">Task-name prefix</span>
              <input className="pg-input" style={{ fontSize: 12 }} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="e.g. IRAP" />
            </label>
            <label className="pg-field">
              <span className="pg-field__label">Cost-centre name this becomes</span>
              <input className="pg-input" style={{ fontSize: 12 }} value={syntheticFolder} onChange={(e) => setSyntheticFolder(e.target.value)} placeholder="e.g. Aus3C IRAP" />
            </label>
            <button className="pg-btn-ghost" style={{ justifyContent: "center" }} disabled={saving || !sourceFolder.trim() || !prefix.trim() || !syntheticFolder.trim()} onClick={add}>
              <Check size={12} /> Add
            </button>
          </div>
        )}
        {err && <p className="pg-footnote" style={{ color: "var(--status-over)" }}>{err}</p>}
      </div>
    </div>
  );
}

// One cost-centre or sub-project list, each with its own inline "add" affordance --
// split into two sections (rather than one combined list with a kind tag on each
// row) so Cost Centres and Sub Project read as the two distinct things they are,
// matching the drawer's field order.
const COST_CENTRE_COLLAPSE_AT = 5;

// One cost-centre or sub-project list. Plain view shows just the first 5 names;
// past that, an inline "N items ⌄" text toggle (not a button styled as one) expands
// the rest -- clicking it again while expanded collapses back down to 5, always
// showing the true total either way rather than just "+N more" for the hidden tail.
// Editing (add/remove) only happens once "Edit" is clicked, which also expands the
// full list so nothing being removed is hidden behind the collapse.
// `readOnlyNote` set (hardcoded MULTI_FOLDER_CLIENTS rule) -> no Edit button, no
// add/remove, just the collapsible list plus that note. Left unset (the normal,
// pginvoice_cost_centres-backed case) -> full add/remove editing, gated behind Edit.
function CostCentreSection({ title, kind, items, assigned, folderList, managing, draftFolder, savingCostCentre, onStart, onCancel, onDraftFolderChange, onAdd, onRemove, readOnlyNote, profileFor, onOpenProfile }) {
  const [expanded, setExpanded] = useState(false);
  const datalistId = `cc-folders-${kind}`;
  const overflows = items.length > COST_CENTRE_COLLAPSE_AT;
  const showAll = expanded || managing || !overflows;
  const shown = showAll ? items : items.slice(0, COST_CENTRE_COLLAPSE_AT);
  const readOnly = readOnlyNote !== undefined;
  const listId = `cc-list-${kind}-${title}`.replace(/\s+/g, "-");

  return (
    <div className="pg-drawer__section">
      <div className="pg-drawer__section-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span>{title} {items.length > 0 ? `(${items.length})` : ""}</span>
        {!readOnly && (
          <button className="pg-btn-ghost" style={{ padding: "4px 10px", fontSize: 11 }} onClick={() => (managing ? onCancel() : onStart())}>
            {managing ? "Done" : "Edit"}
          </button>
        )}
      </div>
      <div id={listId} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {shown.map((f) => (
          <div key={f} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0" }}>
            <span style={{ flex: 1, fontSize: 13, color: "var(--fg-primary)" }}>{f}</span>
            {!managing && onOpenProfile && (
              // Each cost centre / sub-project can carry its own client profile (registered
              // under this folder) -- type, quoted hours, consultant and dated transitions,
              // exactly like a parent. Client Invoicing already prefers that registration.
              <button type="button" className="pg-btn-ghost" style={{ padding: "2px 8px", fontSize: 11 }}
                title={profileFor?.(f) ? `Open ${profileFor(f)}'s profile` : "Create a profile for this folder"}
                onClick={() => onOpenProfile(f)}>
                {profileFor?.(f) ? "Edit" : "Set up profile"}
              </button>
            )}
            {managing && (
              <button type="button" className="pg-icon-btn-sm" style={{ padding: 0 }} title="Remove" disabled={savingCostCentre} onClick={() => onRemove(f)}>
                <X size={10} />
              </button>
            )}
          </div>
        ))}
        {items.length === 0 && (
          <div style={{ fontSize: 12, color: "var(--fg-tertiary)" }}>None yet.</div>
        )}
        {overflows && !managing && (
          <button
            type="button"
            className="pg-row__name-sub pg-row__name-sub--toggle"
            style={{ marginTop: 2 }}
            onClick={() => setExpanded((e) => !e)}
            aria-expanded={expanded}
            aria-controls={listId}
          >
            {expanded ? "Show fewer" : `${items.length} items`}
            <ChevronDown size={12} className={"pg-chevron" + (expanded ? " pg-chevron--open" : "")} />
          </button>
        )}
        {managing && (
          <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
            <input
              className="pg-input" autoFocus style={{ flex: 1, minWidth: 160, fontSize: 12 }}
              list={datalistId}
              placeholder="Type or pick a ClickUp folder…"
              value={draftFolder}
              onChange={(e) => onDraftFolderChange(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && draftFolder.trim()) onAdd(); if (e.key === "Escape") onCancel(); }}
            />
            <datalist id={datalistId}>
              {folderList.filter((f) => !assigned.has(f)).map((f) => <option key={f} value={f} />)}
            </datalist>
            <button className="pg-btn-ghost" disabled={!draftFolder.trim() || savingCostCentre} onClick={onAdd}><Check size={12} /></button>
          </div>
        )}
        {readOnly && (
          <div style={{ color: "var(--fg-tertiary)", fontStyle: "italic", fontSize: 11, marginTop: 4 }}>{readOnlyNote}</div>
        )}
      </div>
    </div>
  );
}

// Multiple dated notes -- "Add notes" while empty (or to append another), each
// existing note gets its own "Modify" toggle to edit its text or delete it.
function NotesSection({ client }) {
  const [notes, setNotes] = useState(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  async function load() {
    try { setNotes(await fetchClientNotes(client)); } catch (e) { setErr(e.message || String(e)); setNotes((n) => n ?? []); }
  }
  useEffect(() => { load(); }, [client]);

  async function save() {
    if (!draft.trim()) return;
    setBusy(true); setErr(null);
    try { await addClientNote(client, draft.trim()); setDraft(""); setAdding(false); await load(); }
    catch (e) { setErr(e.message || String(e)); } finally { setBusy(false); }
  }
  async function saveEdit(id) {
    if (!editDraft.trim()) return;
    setBusy(true); setErr(null);
    try { await updateClientNote(id, client, editDraft.trim()); setEditingId(null); await load(); }
    catch (e) { setErr(e.message || String(e)); } finally { setBusy(false); }
  }
  async function remove(id) {
    setBusy(true); setErr(null);
    try { await deleteClientNote(id, client); setEditingId(null); await load(); }
    catch (e) { setErr(e.message || String(e)); } finally { setBusy(false); }
  }

  return (
    <div className="pg-drawer__section">
      <div className="pg-drawer__section-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span>Notes {notes && notes.length > 0 ? `(${notes.length})` : ""}</span>
        {!adding && (
          <button className="pg-btn-ghost" style={{ padding: "4px 10px", fontSize: 11 }} onClick={() => setAdding(true)}><Plus size={11} /> Add notes</button>
        )}
      </div>
      {adding && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
          <textarea className="pg-input" rows={3} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Note…" />
          <div style={{ display: "flex", gap: 8 }}>
            <button className="pg-btn" disabled={busy || !draft.trim()} onClick={save}>Save</button>
            <button className="pg-btn-ghost" onClick={() => { setAdding(false); setDraft(""); }}>Cancel</button>
          </div>
        </div>
      )}
      {notes === null ? (
        <div style={{ fontSize: 12, color: "var(--fg-tertiary)" }}>Loading…</div>
      ) : notes.length === 0 && !adding ? (
        <div style={{ fontSize: 12, color: "var(--fg-tertiary)" }}>No notes yet.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {notes.map((n) => (
            <div key={n.id} style={{ borderBottom: "1px dashed var(--border-subtle)", paddingBottom: 8 }}>
              {editingId === n.id ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <textarea className="pg-input" rows={3} autoFocus value={editDraft} onChange={(e) => setEditDraft(e.target.value)} />
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="pg-btn" disabled={busy || !editDraft.trim()} onClick={() => saveEdit(n.id)}>Save</button>
                    <button className="pg-btn-ghost" disabled={busy} onClick={() => remove(n.id)}><Trash2 size={12} /> Delete</button>
                    <button className="pg-btn-ghost" onClick={() => setEditingId(null)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ fontSize: 13, color: "var(--fg-primary)", whiteSpace: "pre-wrap" }}>{n.text}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                    <span style={{ fontSize: 11, color: "var(--fg-tertiary)" }}>
                      {n.author_email || "unknown"} · {timeAgo(n.updated_at || n.created_at)}
                    </span>
                    <button type="button" className="pg-row-inline__more" style={{ fontSize: 11, padding: 0 }}
                      onClick={() => { setEditingId(n.id); setEditDraft(n.text); }}>Modify</button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {err && <div className="pg-banner-warn" style={{ marginTop: 8 }}>{err}</div>}
    </div>
  );
}

const HISTORY_ICON_LABEL = {
  event_type: "Transition", event_type_removed: "Transition cancelled",
  event_consultant: "Consultant update", event_consultant_removed: "Consultant update cancelled",
  event_offboarding: "Offboarding", event_offboarding_removed: "Offboarding cancelled",
  event_reactivation: "Reactivation", event_reactivation_removed: "Reactivation cancelled",
  event_hold: "Put on hold", event_hold_removed: "Hold cancelled",
  event_resume: "Resume", event_resume_removed: "Resume cancelled",
  folder_change: "ClickUp folder", cost_centre_add: "Cost centre", cost_centre_remove: "Cost centre",
  note_add: "Note", note_edit: "Note", note_delete: "Note",
  created: "Created",
};

// Full chronological log of everything that's happened to this client -- every
// scheduled/cancelled lifecycle change, folder edit, cost-centre/sub-project
// add/remove, and note edit, each tagged with who made it and when. Reads from
// pginvoice_client_history, which every mutation in clientsSync.js writes to.
function HistorySection({ client }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchClientHistory(client).then((r) => { if (!cancelled) setRows(r); }).catch((e) => { if (!cancelled) { setErr(e.message || String(e)); setRows([]); } });
    return () => { cancelled = true; };
  }, [client]);

  const shown = rows ? (expanded ? rows : rows.slice(0, 8)) : [];

  return (
    <div className="pg-drawer__section">
      <div className="pg-drawer__section-title">History</div>
      {err && <div className="pg-banner-warn">{err}</div>}
      {rows === null ? (
        <div style={{ fontSize: 12, color: "var(--fg-tertiary)" }}>Loading…</div>
      ) : rows.length === 0 ? (
        <div style={{ fontSize: 12, color: "var(--fg-tertiary)" }}>No changes recorded yet.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {shown.map((r) => (
            <div key={r.id} style={{ display: "flex", gap: 10 }}>
              <span className="pg-tag pg-tag--muted" style={{ flex: "none", minWidth: 92, textAlign: "center", height: "fit-content" }}>
                {HISTORY_ICON_LABEL[r.action] || r.action}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, color: "var(--fg-primary)" }}>{r.detail?.summary || r.action}</div>
                <div style={{ fontSize: 11, color: "var(--fg-tertiary)", marginTop: 2 }}>
                  {r.actor_email || "unknown"} · {timeAgo(r.created_at)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {rows && rows.length > 8 && (
        <button className="pg-manual-note" style={{ background: "none", border: 0, cursor: "pointer", padding: 0, marginTop: 10 }} onClick={() => setExpanded((o) => !o)}>
          <span style={{ color: "var(--accent)" }}>{expanded ? "Show fewer" : `View all ${rows.length} changes`}</span>
        </button>
      )}
    </div>
  );
}

// Inline "Add client" panel -- writes a brand-new pginvoice_clients row via the same
// createClient Capacity Planning's add form uses. Validation lives in the pure
// validateNewClient (clientsSync.js) so it's testable without rendering this.
const EMPTY_NEW_CLIENT = { name: "", type: "package", hours: "", consultant: "", clickupFolder: "", startDate: "" };
function AddClientPanel({ clients, folderList, onCreated, onCancel, initial = null }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_NEW_CLIENT, ...initial }));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const consultants = useMemo(
    () => [...new Set(clients.map((c) => c.consultant).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [clients],
  );
  // Non-blocking: two clients sharing one folder is occasionally legitimate (e.g. a
  // client re-registered under a new name), but usually a mistake worth flagging.
  const folderOwner = useMemo(() => {
    const f = form.clickupFolder.trim().toLowerCase();
    if (!f) return null;
    return clients.find((c) => (c.clickupFolder || "").trim().toLowerCase() === f)?.client || null;
  }, [clients, form.clickupFolder]);
  const showHours = hasAgreedHoursField(form.type);

  async function save() {
    const result = validateNewClient(form, clients);
    if (result.error) { setErr(result.error); return; }
    setSaving(true);
    setErr(null);
    try {
      await createClient(result.name, result.fields);
      setForm(EMPTY_NEW_CLIENT);
      await onCreated(result.name);
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pg-cap-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-label="Add client">
      <span className="pg-field__label">New client</span>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="pg-field" style={{ width: 240 }}>
          <span className="pg-field__label">Client name *</span>
          <input className="pg-input" autoFocus value={form.name} onChange={set("name")} placeholder="e.g. Russell and Suitor" />
        </label>
        <label className="pg-field">
          <span className="pg-field__label">Type</span>
          <select className="pg-input" value={form.type} onChange={set("type")}>
            {NEW_CLIENT_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </label>
        {showHours && (
          <label className="pg-field" style={{ width: 160 }}>
            <span className="pg-field__label">{hoursLabelFor(form.type)}{form.type === "quoted" ? "" : " *"}</span>
            <input className="pg-input" type="number" min="0" step="any" value={form.hours} onChange={set("hours")}
              placeholder={form.type === "quoted" ? "optional" : "e.g. 16"} />
          </label>
        )}
        <label className="pg-field" style={{ width: 200 }}>
          <span className="pg-field__label">Consultant</span>
          <input className="pg-input" list="new-client-consultants" value={form.consultant} onChange={set("consultant")} placeholder="Pick or type a name" />
          <datalist id="new-client-consultants">{consultants.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className="pg-field" style={{ width: 240 }}>
          <span className="pg-field__label">ClickUp folder</span>
          <input className="pg-input" list="new-client-folders" value={form.clickupFolder} onChange={set("clickupFolder")} placeholder="optional" />
          <datalist id="new-client-folders">{folderList.map((f) => <option key={f} value={f} />)}</datalist>
        </label>
        <label className="pg-field">
          <span className="pg-field__label">Start date</span>
          <input className="pg-input" type="date" value={form.startDate} onChange={set("startDate")} />
        </label>
      </div>
      {form.type === "digital" && (
        <p className="pg-footnote">Digital Package is a fixed-price package — no hours are stored and it never accrues.</p>
      )}
      {folderOwner && (
        <div className="pg-banner-warn">"{form.clickupFolder.trim()}" is already registered to {folderOwner}. Two clients sharing one folder will both count its hours.</div>
      )}
      {err && <div className="pg-banner-warn" role="alert">{err}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button className="pg-btn" disabled={saving || !form.name.trim()} onClick={save}>{saving ? "Saving…" : "Create client"}</button>
        <button className="pg-btn-ghost" disabled={saving} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// `canWrite`: admin tier. Only gates applying due client events on load; client edits
// are already admin-only under RLS.
// `costCentres`: Shell.jsx's { version, error, refresh } -- Shell is the one owner of
// nameMatch.js's cost-centre singleton (for a non-admin this page must never overwrite it
// with their RLS-trimmed table read).
const NO_COST_CENTRES = { version: 0, error: null, refresh: () => Promise.resolve() };
export default function Clients({ canWrite = false, costCentres: costCentreSource = NO_COST_CENTRES }) {
  const [clients, setClients] = useState(null);
  const [clientEvents, setClientEvents] = useState([]); // full history across all clients, filtered per-row when the drawer opens
  const [loadError, setLoadError] = useState(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [typeFilter, setTypeFilter] = useState("all");
  const [openClient, setOpenClient] = useState(null); // client name currently shown in the drawer
  const [folderSet, setFolderSet] = useState(null); // null = not loaded; Set of real ClickUp folder names once loaded
  const [editingFolder, setEditingFolder] = useState(false);
  const [draftFolder, setDraftFolder] = useState("");
  const [savingFolder, setSavingFolder] = useState(false);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [editingLogo, setEditingLogo] = useState(false);
  const [managingCostCentres, setManagingCostCentres] = useState(false);
  const [draftCostCentreFolder, setDraftCostCentreFolder] = useState("");
  const [draftCostCentreKind, setDraftCostCentreKind] = useState("cost_centre");
  const [savingCostCentre, setSavingCostCentre] = useState(false);
  const [showAddClient, setShowAddClient] = useState(false);
  // Prefill for the Add client form when it's opened from a cost centre / sub-project row
  // ("Set up profile"); null for a plain "Add client". `key` remounts the form per prefill.
  const [addClientInitial, setAddClientInitial] = useState(null);
  const [capPeople, setCapPeople] = useState(SEED_PEOPLE);
  // nameMatch.js's dynamic cost-centre rules are a module-level singleton (see
  // setDynamicCostCentres) fed by Shell.jsx, not React state -- costCentreInfo below reads
  // them via a plain function call, so it has no way to know they changed on its own.
  // Shell bumps this version each time it applies the rules (on load, on this tab's own
  // edits and on another tab's PG_DATA_EVENT) purely to force that useMemo to rerun.
  const costCentreVersion = costCentreSource.version;

  const folderList = useMemo(() => (folderSet ? [...folderSet].sort((a, b) => a.localeCompare(b)) : []), [folderSet]);
  // Reflects the cost-centre/sub-project relationships defined in nameMatch.js's
  // MULTI_FOLDER_CLIENTS (the same rules Client Invoicing's roll-up and Client
  // Accruals' accrual math both read) -- read-only here, since those rules are still
  // code-defined, not stored data; this just makes them visible where a client's
  // folder is otherwise managed, instead of leaving them undiscoverable outside the
  // codebase. `info` maps a parent client -> its cost-centre folders (accrual-
  // eligible siblings) and sub-project folders (billed separately, excluded from the
  // accrual); `subProjectOf` is the reverse lookup, folder -> parent client name, so
  // a sub-project's OWN row (e.g. BAMSS Childcare Security Services) can show which
  // parent tile it rolls up under in Client Invoicing.
  const costCentreInfo = useMemo(() => {
    const info = new Map();
    const subProjectOf = new Map();
    const parentOf = new Map(); // cost centre or sub-project folder -> parent client
    // `clients` starts null until fetchClients() resolves (see the useState above) --
    // this ran unguarded against that null on first render, which is exactly what took
    // the whole page down: iterating null throws immediately inside a useMemo, with no
    // error boundary to catch it, so React unmounts everything -- the "loads then goes
    // black" symptom, on every single load, since this runs before data ever arrives.
    if (!clients || !folderList.length) return { info, subProjectOf, parentOf };
    for (const c of clients) {
      const all = multiFolderMatchesFor(c.client, folderList);
      if (!all) continue;
      // The `< 2` floor only makes sense for a hardcoded MULTI_FOLDER_CLIENTS rule, where
      // `all` naturally includes the client's own primary folder alongside any real
      // siblings -- a bare match with nothing else is just the client matching its own
      // rule, not an actual cost centre. A DYNAMIC client's `all` is exclusively the rows
      // explicitly added via this module's Cost Centres/Sub Project editors (it never
      // includes the client's own registered clickupFolder at all -- see
      // multiFolderMatchesFor in nameMatch.js), so even a single dynamic row is a real,
      // deliberately-added link and must never be silently dropped here. Without this
      // split, adding exactly one sub-project to a client with no other cost centres
      // (e.g. ARAS + its Website Optimisation Project) always failed this guard and
      // showed as "None yet" despite being saved correctly.
      if (!isDynamicCostCentreClient(c.client) && all.length < 2) continue;
      const accrual = multiFolderAccrualMatchesFor(c.client, folderList) || [];
      const costCentres = all.filter((f) => f !== c.clickupFolder && accrual.includes(f));
      const subProjects = all.filter((f) => !accrual.includes(f));
      if (costCentres.length || subProjects.length) info.set(c.client, { costCentres, subProjects });
      subProjects.forEach((f) => subProjectOf.set(f, c.client));
      [...costCentres, ...subProjects].forEach((f) => parentOf.set(f, c.client));
    }
    return { info, subProjectOf, parentOf };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- costCentreVersion isn't read
    // in the body; it's here purely to force a rerun when the dynamic table changes (see
    // its declaration above).
  }, [clients, folderList, costCentreVersion]);
  const folderSuggestions = useMemo(() => {
    const q = draftFolder.trim().toLowerCase();
    const pool = q ? folderList.filter((f) => f.toLowerCase().includes(q)) : folderList;
    return pool.slice(0, 8);
  }, [folderList, draftFolder]);

  async function load() {
    try {
      // Applying due events writes client rows -- admin tier only (RLS refuses anyone else).
      if (canWrite) await applyDueClientEvents();
      const data = await fetchClients();
      setClients(data);
    } catch (e) {
      setLoadError(e.message || String(e));
      setClients((c) => c ?? []);
    }
  }

  async function loadEvents() {
    try {
      setClientEvents(await fetchClientEvents());
    } catch (e) {
      // Non-fatal -- the drawer just shows an empty history rather than
      // taking the whole page down over a history fetch failing.
      setClientEvents((prev) => prev ?? []);
    }
  }

  async function loadFolders() {
    const cu = await idbGet(CLICKUP_DB_KEY);
    setFolderSet(new Set((cu?.rows || []).map((r) => r.folder).filter(Boolean)));
  }

  // After this page's own cost-centre edit: awaits Shell's refresh (which re-applies the
  // rules and bumps the version) so the just-edited folder shows in the same interaction,
  // instead of waiting on the PG_DATA_EVENT round-trip.
  async function loadCostCentres() {
    try {
      await costCentreSource.refresh();
    } catch (e) {
      // Previously silent -- a failure here left every dynamic/task-prefix cost-centre
      // rule stale with zero indication, the same failure class that made a real
      // multi-week accrual-staleness incident invisible from the UI (see ClientAccruals.jsx).
      console.error("Couldn't load cost centres:", e);
      setLoadError("Couldn't load cost-centre rules: " + (e.message || e));
    }
  }

  useEffect(() => {
    load();
    loadFolders();
    loadEvents();
    let cancelled = false;
    loadCapKey(CAP_PEOPLE_KEY, SEED_PEOPLE).then((v) => { if (!cancelled) setCapPeople(v || SEED_PEOPLE); });
    const onUpdate = (e) => {
      if (!e.detail || e.detail.key === CLICKUP_DB_KEY) loadFolders();
      // A consultant/status/new-client change made from Capacity Planning writes to the same
      // pginvoice_clients table -- refresh so it shows here without a full page reload.
      if (!e.detail || e.detail.key === PG_CLIENTS_KEY) { load(); loadEvents(); }
      if (!e.detail || e.detail.key === CAP_PEOPLE_KEY) loadCapKey(CAP_PEOPLE_KEY, SEED_PEOPLE).then((v) => setCapPeople(v || SEED_PEOPLE));
    };
    window.addEventListener(PG_DATA_EVENT, onUpdate);
    return () => { cancelled = true; window.removeEventListener(PG_DATA_EVENT, onUpdate); };
  }, []);

  // Any per-client editor state (folder edit, cost-centre add, logo popover) resets
  // whenever a different client's drawer opens, so switching clients never leaves a
  // stale draft or open editor pointed at the wrong client.
  // A cost centre / sub-project folder's own registered profile, if it has one (matched by
  // ClickUp folder, then by client name -- the same lookup Client Invoicing uses).
  const profileByFolder = useMemo(() => {
    const m = new Map();
    for (const c of clients || []) {
      if (c.clickupFolder) m.set(c.clickupFolder.trim().toLowerCase(), c.client);
    }
    for (const c of clients || []) {
      const k = c.client.trim().toLowerCase();
      if (!m.has(k)) m.set(k, c.client);
    }
    return m;
  }, [clients]);
  const profileForFolder = (folder) => profileByFolder.get(String(folder || "").trim().toLowerCase()) || null;

  // Opens a cost centre / sub-project's own profile, or -- when it has none yet -- the Add
  // client form prefilled for it (named after the folder, registered to it, the parent's
  // consultant, Quoted as the usual sub-project arrangement), so it gets the same type,
  // hours and dated transitions as any parent client.
  function openFolderProfile(folder, parentName) {
    const existing = profileForFolder(folder);
    if (existing) { openDrawer(existing); return; }
    const parent = (clients || []).find((c) => c.client === parentName);
    setAddClientInitial({ name: folder, type: "quoted", consultant: parent?.consultant || "", clickupFolder: folder });
    setShowAddClient(true);
    setOpenClient(null);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openDrawer(clientName) {
    setOpenClient(clientName);
    setEditingFolder(false);
    setDraftFolder("");
    setFolderMenuOpen(false);
    setEditingLogo(false);
    setManagingCostCentres(false);
    setDraftCostCentreFolder("");
    setDraftCostCentreKind("cost_centre");
  }

  async function saveFolder(client, folderOverride) {
    // Accepts an explicit folder value (used when picking a suggestion, since setDraftFolder
    // just before calling this wouldn't be visible yet — state updates aren't synchronous)
    // and otherwise falls back to whatever's currently in the draft input.
    const folder = (folderOverride ?? draftFolder).trim();
    const previousFolder = clients.find((c) => c.client === client)?.clickupFolder || null;
    setSavingFolder(true);
    try {
      await updateClickupFolder(client, folder, { previousFolder });
      setClients((prev) => prev.map((c) => (c.client !== client ? c : { ...c, clickupFolder: folder || null })));
      setEditingFolder(false);
      setFolderMenuOpen(false);
    } catch (e) {
      setLoadError("Couldn't save that ClickUp folder name: " + (e.message || e));
    } finally {
      setSavingFolder(false);
    }
  }

  async function addCostCentre(client) {
    const folder = draftCostCentreFolder.trim();
    if (!folder) return;
    setSavingCostCentre(true);
    try {
      await addCostCentreFolder(client, folder, draftCostCentreKind);
      // loadCostCentres() will run again from the PG_DATA_EVENT this dispatches, but that's
      // async on its own schedule -- refresh directly too so the just-added folder appears
      // in this same interaction instead of waiting on the event round-trip.
      await loadCostCentres();
      setDraftCostCentreFolder("");
    } catch (e) {
      setLoadError("Couldn't add that cost centre: " + (e.message || e));
    } finally {
      setSavingCostCentre(false);
    }
  }

  async function removeCostCentre(client, folder, kind) {
    setSavingCostCentre(true);
    try {
      await removeCostCentreFolder(client, folder, kind);
      await loadCostCentres();
    } catch (e) {
      setLoadError("Couldn't remove that cost centre: " + (e.message || e));
    } finally {
      setSavingCostCentre(false);
    }
  }

  const filtered = useMemo(() => {
    if (!clients) return [];
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
      if (q && !c.client.toLowerCase().includes(q)) return false;
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (typeFilter !== "all" && c.type !== typeFilter) return false;
      return true;
    });
  }, [clients, search, statusFilter, typeFilter]);

  const snapshot = useMemo(() => {
    if (!clients) return { total: 0, byState: [] };
    const active = clients.filter((c) => c.status === "active");
    const byState = new Map();
    active.forEach((c) => { const s = clientState(c); byState.set(s, (byState.get(s) || 0) + 1); });
    return { total: active.length, byState: [...byState.entries()].sort((a, b) => b[1] - a[1]) };
  }, [clients]);

  const openC = openClient ? filtered.find((c) => c.client === openClient) || (clients || []).find((c) => c.client === openClient) : null;
  // Held for the drawer's slide-out after close (exitTransition.js); the list's own
  // state keeps using openC, so closing is immediate everywhere but the drawer.
  const [shownC, drawerExiting] = useExitTransition(openC);

  if (clients === null) return <div className="pg-cap-container"><div className="pg-empty">Loading…</div></div>;

  return (
    <div className={"pg-app pg-app--invoicing" + (shownC ? " pg-app--drawer-open" : "") + (drawerExiting ? " pg-app--drawer-closing" : "")}>
      <div className={"pg-cap-container pg-container" + (openC ? " pg-container--dimmed" : "")}>
        <div className="pg-app-header">
          <div>
            <span className="pg-eyebrow">Purple Giraffe · Internal</span>
            <h1 className="pg-app-header__title">Clients</h1>
            <p className="pg-app-header__sub">Client roster — package/hourly/quoted type, consultant, and lifecycle. Click a client to view and modify their profile.</p>
          </div>
        </div>

        {loadError && <div className="pg-banner-warn">{loadError}</div>}
        {costCentreSource.error && <div className="pg-banner-warn">Couldn't load cost-centre rules: {costCentreSource.error}</div>}

        <div className="pg-panel" style={{ gap: 24, flexWrap: "wrap" }}>
          <Stat value={snapshot.total} label="Active clients" />
          {snapshot.byState.map(([state, count]) => <Stat key={state} value={count} label={state} />)}
        </div>

        <div className="pg-panel" style={{ alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <label className="pg-field" style={{ width: 240 }}>
            <span className="pg-field__label"><Search size={11} /> Client</span>
            <input className="pg-input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search clients…" />
          </label>
          <label className="pg-field">
            <span className="pg-field__label">Status</span>
            <select className="pg-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="active">Active</option>
              <option value="on_hold">On Hold</option>
              <option value="offboarded">Offboarded</option>
              <option value="archived">Archived (unverified)</option>
              <option value="all">All</option>
            </select>
          </label>
          <label className="pg-field">
            <span className="pg-field__label">Type</span>
            <select className="pg-input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="all">All</option>
              {TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            </select>
          </label>
          <button className="pg-btn" style={{ marginLeft: "auto", gap: 6 }} onClick={() => { setAddClientInitial(null); setShowAddClient((s) => !s); }}>
            <Plus size={12} /> Add client
          </button>
        </div>

        {showAddClient && (
          <AddClientPanel
            key={addClientInitial?.clickupFolder || "new"}
            initial={addClientInitial}
            clients={clients}
            folderList={folderList}
            onCancel={() => { setShowAddClient(false); setAddClientInitial(null); }}
            onCreated={async (name) => {
              setShowAddClient(false);
              setAddClientInitial(null);
              await load();
              // Make sure the new (active) client isn't hidden by the current filters.
              setSearch(""); setStatusFilter("active"); setTypeFilter("all");
              openDrawer(name);
            }}
          />
        )}

        <div className="pg-cap-card pg-client-list">
          <div className="pg-client-list__head">
            <span>Client</span>
            <span>Service Arrangement</span>
            <span>Consultant</span>
            <span>Client Status</span>
            <span />
          </div>
          {filtered.map((c) => {
            const owner = c.consultant ? findPersonMatch(c.consultant, capPeople) : null;
            const active = openClient === c.client;
            return (
              <button type="button" key={c.client} className={"pg-client-list__row" + (active ? " pg-client-list__row--active" : "")} onClick={() => openDrawer(c.client)}>
                <span className="pg-client-list__client">
                  <ClientAvatar name={c.client} logo={c.logoUrl} size={32} />
                  <span className="pg-client-list__client-text">
                    <span className="pg-client-list__name">{c.client}</span>
                  </span>
                </span>
                <span className="pg-client-list__arrangement">
                  <span className="pg-tag">{arrangementTagLabel(c)}</span>
                  <span className="pg-client-list__arrangement-text">{arrangementLabel(c)}</span>
                </span>
                <span className="pg-client-list__owner">
                  {c.consultant ? (
                    <>
                      <PersonAvatar name={c.consultant} photo={owner?.photo} size={26} />
                      <span>{c.consultant}</span>
                    </>
                  ) : <span style={{ color: "var(--fg-tertiary)" }}>Unassigned</span>}
                </span>
                <span>
                  <StatusBalloon status={c.status} />
                </span>
                <span className="pg-client-list__expand">
                  <ChevronRight size={16} style={{ color: "var(--fg-tertiary)" }} />
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && <div className="pg-empty">No clients match this filter.</div>}
        </div>
        <p className="pg-footnote">Purple Giraffe · Clients · Transitions, consultant reassignments, and offboarding are scheduled by effective date and applied automatically once that date arrives.</p>
      </div>

      {shownC && (
        <ClientProfileDrawer
          client={shownC}
          exiting={drawerExiting}
          events={clientEvents.filter((e) => e.client === shownC.client)}
          folderSet={folderSet}
          folderList={folderList}
          costCentreInfo={costCentreInfo.info.get(shownC.client) || null}
          isDynamic={isDynamicCostCentreClient(shownC.client)}
          capPeople={capPeople}
          editingFolder={editingFolder}
          draftFolder={draftFolder}
          savingFolder={savingFolder}
          folderMenuOpen={folderMenuOpen}
          folderSuggestions={folderSuggestions}
          onStartEditFolder={() => { setEditingFolder(true); setDraftFolder(shownC.clickupFolder || ""); setFolderMenuOpen(true); }}
          onDraftFolderChange={(v) => { setDraftFolder(v); setFolderMenuOpen(true); }}
          onFolderFocus={() => setFolderMenuOpen(true)}
          onFolderBlur={() => setTimeout(() => setFolderMenuOpen(false), 150)}
          onSaveFolder={(f) => saveFolder(shownC.client, f)}
          onCancelEditFolder={() => { setEditingFolder(false); setFolderMenuOpen(false); }}
          managingCostCentres={managingCostCentres}
          draftCostCentreFolder={draftCostCentreFolder}
          draftCostCentreKind={draftCostCentreKind}
          savingCostCentre={savingCostCentre}
          onStartManageCostCentres={(kind) => { setManagingCostCentres(kind); setDraftCostCentreFolder(""); setDraftCostCentreKind(kind); }}
          onCancelManageCostCentres={() => { setManagingCostCentres(false); setDraftCostCentreFolder(""); }}
          onDraftCostCentreFolderChange={setDraftCostCentreFolder}
          onDraftCostCentreKindChange={setDraftCostCentreKind}
          onAddCostCentre={() => addCostCentre(shownC.client)}
          onRemoveCostCentre={(f, kind) => removeCostCentre(shownC.client, f, kind)}
          profileFor={profileForFolder}
          onOpenProfile={(f) => openFolderProfile(f, shownC.client)}
          parentClient={shownC.clickupFolder ? costCentreInfo.parentOf.get(shownC.clickupFolder) || null : null}
          onOpenClient={openDrawer}
          editingLogo={editingLogo}
          onToggleLogoEditor={() => setEditingLogo((o) => !o)}
          onLogoSaved={(patch) => {
            setClients((prev) => prev.map((x) => (x.client !== shownC.client ? x : { ...x, ...patch })));
            setEditingLogo(false);
          }}
          onClose={() => setOpenClient(null)}
          onSaved={() => { load(); loadEvents(); }}
          onEventsChanged={loadEvents}
        />
      )}
    </div>
  );
}
