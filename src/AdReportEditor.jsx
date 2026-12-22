import React, { useMemo, useState } from "react";
import { X, Plus, Trash2, RotateCcw } from "lucide-react";
import { useEscape } from "./useDismissable.js";
import {
  PLATFORMS, CAMPAIGN_STATES, AD_STATES, newId, num, normalizeReport,
  deriveTotals, campaignMetrics, fmtMoney, fmtX, monthLabel,
} from "./adReportData.js";

// Manual entry / correction for one client-month.
//
// The deliberate shape of this form: you enter only what the ad platforms
// actually report -- spend, revenue, leads, impressions, clicks -- and never a
// derived figure. ROAS, cost per lead and CTR are computed, shown live at the
// top as you type, and cannot be typed over. A report where someone pasted a
// ROAS that disagrees with its own spend and revenue is worse than no report.
//
// Blank is a real answer here: an empty field saves as null ("not reported")
// rather than 0, so a client who doesn't track revenue shows "n/a" for ROAS
// instead of a confident 0.0x.

const NUM_FIELDS = [
  { key: "spend", label: "Spend ($)" },
  { key: "revenue", label: "Revenue ($)" },
  { key: "leads", label: "Leads" },
  { key: "impressions", label: "Impressions" },
  { key: "clicks", label: "Clicks" },
];

const blankCampaign = () => ({ id: newId("camp"), name: "", platform: "google", spend: null, revenue: null, leads: null, impressions: null, clicks: null, state: "steady", note: "" });
const blankAd = () => ({ id: newId("ad"), campaignId: null, platform: "google", format: "", headline: "", body: "", url: "", cta: "", imageUrl: "", impressions: null, clicks: null, leads: null, spend: null, revenue: null, state: "active" });

function NumInput({ value, onChange, label }) {
  return (
    <label className="pg-field ar-ed__field">
      <span className="pg-field__label">{label}</span>
      <input
        className="pg-input" inputMode="decimal" value={value ?? ""}
        placeholder="—"
        onChange={(e) => onChange(e.target.value === "" ? null : num(e.target.value))}
      />
    </label>
  );
}

export function AdReportEditor({ report, client, month, isManual, exiting, onSave, onRevert, onClose }) {
  useEscape(onClose);
  const [draft, setDraft] = useState(() => normalizeReport(report || {}, { client, month }));
  const [tab, setTab] = useState("campaigns");

  const live = useMemo(() => deriveTotals(draft.campaigns.map(campaignMetrics)), [draft.campaigns]);

  const patch = (changes) => setDraft((d) => ({ ...d, ...changes }));
  const patchCampaign = (id, changes) => setDraft((d) => ({
    ...d, campaigns: d.campaigns.map((c) => (c.id === id ? { ...c, ...changes } : c)),
  }));
  const patchAd = (id, changes) => setDraft((d) => ({
    ...d, ads: d.ads.map((a) => (a.id === id ? { ...a, ...changes } : a)),
  }));

  const campaignOptions = draft.campaigns.filter((c) => c.name);

  return (
    <>
      <div className={"wr-drawer-backdrop" + (exiting ? " wr-drawer-backdrop--closing" : "")} onClick={onClose} />
      <aside className={"wr-drawer ar-ed" + (exiting ? " wr-drawer--closing" : "")} role="dialog" aria-modal="true" aria-label={`Edit ad figures for ${client}`}>
        <div className="ar-ed__head">
          <div>
            <span className="ar-card__eyebrow">{client} · {monthLabel(month)}</span>
            <h2 className="ar-drawer__title">Edit ad figures</h2>
          </div>
          <button type="button" className="pg-btn-ghost" onClick={onClose} aria-label="Close editor"><X size={16} /></button>
        </div>

        {/* Live roll-up: the numbers the report will show, as you type them. */}
        <div className="ar-ed__totals">
          <div><span className="ar-stat__l">Spend</span><span className="ar-stat__big">{fmtMoney(live.spend)}</span></div>
          <div><span className="ar-stat__l">Revenue</span><span className="ar-stat__big">{fmtMoney(live.revenue)}</span></div>
          <div><span className="ar-stat__l">ROAS</span><span className="ar-stat__big">{fmtX(live.roas)}</span></div>
          <div><span className="ar-stat__l">Cost / lead</span><span className="ar-stat__big">{live.cpa === null ? "n/a" : fmtMoney(live.cpa)}</span></div>
        </div>
        <p className="ar-ed__hint">
          Enter only what the platforms report. ROAS, cost per lead and CTR are worked out from these and can't be typed over.
          Leave a box empty for “not reported” — it shows as n/a rather than zero.
        </p>

        <div className="pg-tabs ar-ed__tabs" role="tablist">
          {[["campaigns", `Campaigns (${draft.campaigns.length})`], ["ads", `Creatives (${draft.ads.length})`], ["notes", "Notes & targets"]].map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k}
              className={"pg-tab" + (tab === k ? " pg-tab--active" : "")} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>

        <div className="ar-ed__body">
          {tab === "campaigns" && (
            <div className="pg-tabpane">
              {draft.campaigns.length === 0 && <div className="pg-empty">No campaigns yet. Add the first one below.</div>}
              {draft.campaigns.map((c) => (
                <div className="ar-ed__block" key={c.id}>
                  <div className="ar-ed__block-head">
                    <input className="pg-input ar-ed__name" value={c.name} placeholder="Campaign name"
                      onChange={(e) => patchCampaign(c.id, { name: e.target.value })} aria-label="Campaign name" />
                    <button type="button" className="pg-btn-ghost" aria-label={`Remove ${c.name || "campaign"}`}
                      onClick={() => setDraft((d) => ({
                        ...d,
                        campaigns: d.campaigns.filter((x) => x.id !== c.id),
                        // Its creatives stay, unhooked, rather than disappearing with it.
                        ads: d.ads.map((a) => (a.campaignId === c.id ? { ...a, campaignId: null } : a)),
                      }))}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <div className="ar-ed__grid">
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Platform</span>
                      <select className="pg-select" value={c.platform} onChange={(e) => patchCampaign(c.id, { platform: e.target.value })}>
                        {PLATFORMS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                      </select>
                    </label>
                    {NUM_FIELDS.map((f) => (
                      <NumInput key={f.key} label={f.label} value={c[f.key]} onChange={(v) => patchCampaign(c.id, { [f.key]: v })} />
                    ))}
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Status</span>
                      <select className="pg-select" value={c.state} onChange={(e) => patchCampaign(c.id, { state: e.target.value })}>
                        {CAMPAIGN_STATES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                      </select>
                    </label>
                  </div>
                  <label className="pg-field">
                    <span className="pg-field__label">Consultant note (internal — hidden in client view)</span>
                    <textarea className="pg-input" rows={2} value={c.note} onChange={(e) => patchCampaign(c.id, { note: e.target.value })} />
                  </label>
                </div>
              ))}
              <button type="button" className="pg-btn-ghost" onClick={() => setDraft((d) => ({ ...d, campaigns: [...d.campaigns, blankCampaign()] }))}>
                <Plus size={14} /> Add campaign
              </button>
            </div>
          )}

          {tab === "ads" && (
            <div className="pg-tabpane">
              {draft.ads.length === 0 && <div className="pg-empty">No creatives yet. Add the ads that ran this month.</div>}
              {draft.ads.map((a) => (
                <div className="ar-ed__block" key={a.id}>
                  <div className="ar-ed__block-head">
                    <input className="pg-input ar-ed__name" value={a.headline} placeholder="Ad headline"
                      onChange={(e) => patchAd(a.id, { headline: e.target.value })} aria-label="Ad headline" />
                    <button type="button" className="pg-btn-ghost" aria-label={`Remove ${a.headline || "creative"}`}
                      onClick={() => setDraft((d) => ({ ...d, ads: d.ads.filter((x) => x.id !== a.id) }))}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <label className="pg-field">
                    <span className="pg-field__label">Body copy</span>
                    <textarea className="pg-input" rows={2} value={a.body} onChange={(e) => patchAd(a.id, { body: e.target.value })} />
                  </label>
                  <div className="ar-ed__grid">
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Campaign</span>
                      <select className="pg-select" value={a.campaignId || ""} onChange={(e) => patchAd(a.id, { campaignId: e.target.value || null })}>
                        <option value="">— none —</option>
                        {campaignOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </label>
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Platform</span>
                      <select className="pg-select" value={a.platform} onChange={(e) => patchAd(a.id, { platform: e.target.value })}>
                        {PLATFORMS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                      </select>
                    </label>
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Format</span>
                      <input className="pg-input" value={a.format} placeholder="Carousel · 4 cards" onChange={(e) => patchAd(a.id, { format: e.target.value })} />
                    </label>
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Display URL</span>
                      <input className="pg-input" value={a.url} placeholder="example.com.au/page" onChange={(e) => patchAd(a.id, { url: e.target.value })} />
                    </label>
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Call to action</span>
                      <input className="pg-input" value={a.cta} placeholder="Book now" onChange={(e) => patchAd(a.id, { cta: e.target.value })} />
                    </label>
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Status</span>
                      <select className="pg-select" value={a.state} onChange={(e) => patchAd(a.id, { state: e.target.value })}>
                        {AD_STATES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                      </select>
                    </label>
                    {NUM_FIELDS.map((f) => (
                      <NumInput key={f.key} label={f.label} value={a[f.key]} onChange={(v) => patchAd(a.id, { [f.key]: v })} />
                    ))}
                    <label className="pg-field ar-ed__field">
                      <span className="pg-field__label">Image URL (optional)</span>
                      <input className="pg-input" value={a.imageUrl} placeholder="https://…" onChange={(e) => patchAd(a.id, { imageUrl: e.target.value })} />
                    </label>
                  </div>
                </div>
              ))}
              <button type="button" className="pg-btn-ghost" onClick={() => setDraft((d) => ({ ...d, ads: [...d.ads, blankAd()] }))}>
                <Plus size={14} /> Add creative
              </button>
            </div>
          )}

          {tab === "notes" && (
            <div className="pg-tabpane">
              <div className="ar-ed__grid">
                <NumInput label="Target cost per lead ($)" value={draft.targets.cpa} onChange={(v) => patch({ targets: { ...draft.targets, cpa: v } })} />
                <NumInput label="Target ROAS (x)" value={draft.targets.roas} onChange={(v) => patch({ targets: { ...draft.targets, roas: v } })} />
                <label className="pg-field ar-ed__field">
                  <span className="pg-field__label">Benchmark CTR (%)</span>
                  <input className="pg-input" inputMode="decimal" placeholder="—"
                    value={draft.targets.ctr === null || draft.targets.ctr === undefined ? "" : (draft.targets.ctr * 100)}
                    onChange={(e) => {
                      const v = e.target.value === "" ? null : num(e.target.value);
                      patch({ targets: { ...draft.targets, ctr: v === null ? null : v / 100 } });
                    }} />
                </label>
              </div>
              <p className="ar-ed__hint">A target left empty means no colour coding — the figure is shown without a judgement attached.</p>

              {draft.notes.map((n, i) => (
                <div className="ar-ed__block" key={n.id}>
                  <div className="ar-ed__block-head">
                    <input className="pg-input ar-ed__name" value={n.title} placeholder="Takeaway"
                      onChange={(e) => patch({ notes: draft.notes.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} aria-label="Note title" />
                    <button type="button" className="pg-btn-ghost" aria-label="Remove note"
                      onClick={() => patch({ notes: draft.notes.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
                  </div>
                  <textarea className="pg-input" rows={2} value={n.body} placeholder="What you'd say about it in the WIP"
                    onChange={(e) => patch({ notes: draft.notes.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)) })} />
                </div>
              ))}
              <button type="button" className="pg-btn-ghost" onClick={() => patch({ notes: [...draft.notes, { id: newId("note"), title: "", body: "" }] })}>
                <Plus size={14} /> Add takeaway
              </button>
            </div>
          )}
        </div>

        <div className="ar-ed__foot">
          {isManual && (
            <button type="button" className="pg-btn-ghost" onClick={onRevert}
              title="Discard the manual entry and fall back to the ad database or the placeholder">
              <RotateCcw size={14} /> Discard manual entry
            </button>
          )}
          <span className="ar-ed__spacer" />
          <button type="button" className="pg-btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="pg-btn" onClick={() => onSave(normalizeReport(draft, { client, month }))}>Save figures</button>
        </div>
      </aside>
    </>
  );
}
