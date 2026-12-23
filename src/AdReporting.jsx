import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  BarChart3, Megaphone, MousePointerClick, TrendingDown, Target, Eye, EyeOff,
  Pencil, X, ExternalLink, Search, Share2, RefreshCw, Building2, CalendarDays,
} from "lucide-react";
import { TabStrip } from "./TabBar.jsx";
import ArSelect from "./ArSelect.jsx";
import { useExitTransition } from "./exitTransition.js";
import { useEscape } from "./useDismissable.js";
import { AdReportEditor } from "./AdReportEditor.jsx";
import {
  ALL_PLATFORMS, PLATFORM_LABELS, CAMPAIGN_STATES, AD_STATES, TONE_COLORS,
  buildAdView, platformTabsFor, monthLabel, monthOptionsFor, toneAgainstTarget,
  fmtMoney, fmtMoney2, fmtNum, fmtX, fmtPct, fmtSignedPct, NA,
} from "./adReportData.js";
import {
  loadAdReport, saveManualReport, clearManualReport, knownClients, knownMonths,
  loadAdsCatalogue, adsCatalogue, unmappedAdAccounts, adsLastSynced,
  externalConfigured, SOURCE_LABELS, SOURCE_MANUAL, SOURCE_PLACEHOLDER, SOURCE_EXTERNAL,
  loadRunningAds,
} from "./adReportSource.js";

// Ad & Channel Reporting -- per client, per month ad performance across Google,
// Meta and LinkedIn, for the monthly client report and the WIP conversation.
//
// Data comes from adReportSource.js and nowhere else (see that file: manual
// entry wins, then the external ads database once connected, then the shipped
// placeholder month). Every number on screen is derived by adReportData.js from
// the campaign rows, so the platform tabs cannot disagree with each other.
//
// Client view (the eye toggle) is the one piece of real behaviour beyond
// display: it hides anything internal -- consultant notes and per-campaign
// working -- so the same page can be turned towards the client in a meeting
// without a second "client-safe" export to keep in step.

const stateMeta = (list, key) => list.find((s) => s.key === key) || list[1] || list[0];

function Tag({ tone, children }) {
  const color = TONE_COLORS[tone] || "var(--fg-tertiary)";
  return <span className="pg-tag pg-tag--pill ar-tag" style={{ color }}>{children}</span>;
}

// The design prefixes a delta with the direction it moved.
const arrow = (pct) => (pct === null || pct === undefined || pct === 0 ? "" : pct > 0 ? "\u2197" : "\u2198");

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-09" -> "Sep". An axis end has room for three letters, not a full label.
function shortMonth(mk) {
  const n = Number(String(mk || "").slice(5, 7));
  return n >= 1 && n <= 12 ? MONTH_ABBR[n - 1] : "";
}

function CardHead({ eyebrow, title, icon: Icon, actions, sub, chip }) {
  // The icons sit in the card's top-right corner. The design cut the corner
  // away and stood them in the gap; that was built and then taken out again --
  // against every other card in the app the cut-out read as damage rather than
  // as a flourish, and the hero was the one card that could carry no shadow
  // because a shadow clips at the notch. Same placement, ordinary edges.
  return (
    <>
      {(Icon || actions) && (
        <div className="ar-card__notch">
          {actions}
          {Icon && <span className="ar-card__icon" aria-hidden="true"><Icon size={16} /></span>}
        </div>
      )}
      <div className="ar-card__heading">
        {(eyebrow || chip) && (
          <span className="ar-card__eyebrow">{eyebrow}{chip}</span>
        )}
        <h3 className="ar-card__title">{title}</h3>
        {sub && <span className="ar-card__sub">{sub}</span>}
      </div>
    </>
  );
}

/* The hero's trend, drawn as the design draws it: a soft area under a round
   line, full card width, with the first and last period named underneath.
   Points are the real ROAS history; with fewer than two there is no trend to
   claim and nothing is drawn. */
function AreaTrend({ points, labels, format = (v) => String(v) }) {
  // roasSparkline can carry nulls (a month with no spend); drop those and the
  // labels beside them rather than plotting a 0 that never happened.
  const kept = (points || []).map((v, i) => [v, labels?.[i]]).filter(([v]) => v !== null && v !== undefined);
  if (kept.length < 2) return null;
  const vals = kept.map(([v]) => v);
  const ends = kept.map(([, l]) => l).filter(Boolean);
  const W = 360, H = 56;
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  const xy = vals.map((v, i) => [
    (i / (vals.length - 1)) * W,
    H - 6 - ((v - lo) / span) * (H - 14),
  ]);
  const line = xy.map(([x, y], i) => (i ? `L ${x.toFixed(1)} ${y.toFixed(1)}` : `M ${x.toFixed(1)} ${y.toFixed(1)}`)).join(" ");
  return (
    <div className="ar-trend">
      <svg viewBox={`0 0 ${W} ${H}`} className="ar-trend__svg" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="ar-trend-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.24" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line} L ${W} ${H} L 0 ${H} Z`} fill="url(#ar-trend-grad)" />
        <path d={line} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {/* Dots sit in their own overlay rather than inside the stretched svg:
          preserveAspectRatio="none" squashes the viewBox horizontally, which
          would turn every circle into an ellipse.

          Each one names its own month and value on hover, and on keyboard
          focus too -- the axis labels only the ends, so the middle of the line
          was unreadable without hovering something that said nothing. */}
      <div className="ar-trend__dots">
        {xy.map(([x, y], i) => {
          const label = kept[i][1];
          const text = `${format(vals[i])}${label ? ` · ${label}` : ""}`;
          return (
            <span key={i} className="ar-trend__dot" tabIndex={0} role="img" aria-label={text}
              style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }}>
              <span className="ar-trend__tip" aria-hidden="true">{text}</span>
            </span>
          );
        })}
      </div>
      {ends.length === kept.length && ends.length > 1 && (
        <div className="ar-trend__axis">{ends.map((l, i) => <span key={i}>{l}</span>)}</div>
      )}
    </div>
  );
}

// Share-of-spend ring. One arc per entry so a three-way split reads as three
// slices rather than a single "53%" that hides the other two.
// The jewel-tone chart palette, not the status palette: these slices are
// categories, and a green/amber split would read as "good channel, warning
// channel" when it only means Google and Meta.
const SPLIT_TONES = ["var(--accent)", "var(--chart-hourly)", "var(--chart-quoted)", "var(--chart-package)", "var(--chart-map)"];

function SplitRing({ split }) {
  const r = 38;
  const c = 2 * Math.PI * r;
  const top = split[0];
  const ref = useRef(null);

  // Each arc sweeps out from its own start point, all of them together, eased
  // so the ring settles rather than stopping dead.
  //
  // It starts when the ring is actually ON SCREEN, not when it mounts. Shell
  // mounts every module the user can open at sign-in and switches between them
  // with `display`, so a mount-time animation here ran once at login, behind a
  // hidden pane, and had finished long before anyone opened Ad Reporting --
  // which is exactly what happened to the first version of this. An element
  // inside `display: none` has no box and so never intersects; it starts
  // intersecting the moment Shell shows the pane.
  const reduced = typeof window !== "undefined"
    && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [grown, setGrown] = useState(reduced ? 1 : 0);
  const key = split.map((s) => `${s.key}:${s.share}`).join("|");

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    if (reduced) { setGrown(1); return undefined; }

    let raf = 0;
    const DUR = 900;
    const run = () => {
      const start = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - start) / DUR);
        setGrown(1 - (1 - t) ** 3);          // ease-out cubic
        if (t < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };

    setGrown(0);
    // No IntersectionObserver (jsdom in the tests, very old browsers): just run.
    if (typeof IntersectionObserver === "undefined") { run(); return () => cancelAnimationFrame(raf); }

    const el = ref.current;
    if (!el) { run(); return () => cancelAnimationFrame(raf); }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); run(); }
    }, { threshold: 0.25 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [key, reduced]);

  let offset = 0;
  const arcs = [];
  const glow = [];
  split.forEach((s, i) => {
    const tone = SPLIT_TONES[i % SPLIT_TONES.length];
    const full = (s.share || 0) * c;
    const len = full * grown;
    const dash = `${Math.max(len - 2, 0)} ${c - Math.max(len - 2, 0)}`;
    const props = {
      cx: 48, cy: 48, r, fill: "none", strokeWidth: 8, strokeLinecap: "butt",
      stroke: tone, strokeDasharray: dash, strokeDashoffset: -offset, transform: "rotate(-90 48 48)",
    };
    glow.push(<circle key={s.key} {...props} />);
    arcs.push(<circle key={s.key} {...props} />);
    offset += full;
  });

  return (
    <div className="ar-ring" ref={ref}>
      <svg viewBox="0 0 96 96" className="ar-ring__svg" aria-hidden="true">
        <defs>
          {/* The halo is a blurred copy of the ring itself, so it follows the
              arcs exactly and each colour bleeds where its own arc is. The
              first version used a CSS drop-shadow per arc over a blurred
              radial gradient behind the ring; the gradient is a BOX, and
              blurring it left a soft rectangle showing through the hollow
              centre. A duplicate under an feGaussianBlur has no box to show. */}
          <filter id="ar-ring-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
        </defs>
        <circle cx="48" cy="48" r={r} fill="none" strokeWidth="8" stroke="var(--border-soft)" />
        <g filter="url(#ar-ring-glow)" className="ar-ring__glow">{glow}</g>
        {arcs}
      </svg>
      <span className="ar-ring__pct">{top ? fmtPct(top.share, 0) : "n/a"}</span>
    </div>
  );
}

function FunnelBars({ funnel }) {
  const top = funnel[0]?.value || 0;
  return (
    <div className="ar-funnel">
      {funnel.map((step) => {
        const width = top && step.value !== null ? Math.max((step.value / top) * 100, 1.5) : 0;
        return (
          <div className="ar-funnel__step" key={step.key}>
            <div className="ar-funnel__row">
              <span className="ar-funnel__label">
                {step.label}
                {step.rate !== null && step.rate !== undefined && <span className="ar-funnel__rate"> · {fmtPct(step.rate)}</span>}
              </span>
              <span className="ar-funnel__value">{fmtNum(step.value)}</span>
            </div>
            <div className="ar-funnel__track"><div className="ar-funnel__fill" style={{ width: `${width}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

function CreativeCard({ ad }) {
  const state = stateMeta(AD_STATES, ad.state);
  const ctr = ad.impressions ? ad.clicks / ad.impressions : null;
  const cpa = ad.leads ? ad.spend / ad.leads : null;
  const roas = ad.spend ? ad.revenue / ad.spend : null;
  return (
    <article className="ar-creative">
      <div className="ar-creative__top">
        <span className="ar-creative__platform">{PLATFORM_LABELS[ad.platform]}{ad.format ? ` · ${ad.format}` : ""}</span>
        <Tag tone={state.tone}>{state.label}</Tag>
      </div>
      <div className="ar-creative__preview">
        {/* No placeholder rectangle when there's no image: a search ad IS its
            copy, and five grey boxes down the row read as a broken page
            rather than as an ad with no picture. */}
        {ad.imageUrl && <img src={ad.imageUrl} alt="" className="ar-creative__img" />}
        <div className="ar-creative__copy">
          {ad.url && <span className="ar-creative__url">Sponsored · {ad.url}</span>}
          <p className="ar-creative__headline">{ad.headline}</p>
          {ad.body && <p className="ar-creative__body">{ad.body}</p>}
          {ad.cta && <span className="ar-creative__cta">{ad.cta}</span>}
        </div>
      </div>
      <div className="ar-creative__stats">
        <div><span className="ar-stat__v">{fmtPct(ctr)}</span><span className="ar-stat__l">CTR</span></div>
        <div><span className="ar-stat__v">{cpa === null ? "n/a" : fmtMoney(cpa)}</span><span className="ar-stat__l">Cost / lead</span></div>
        <div><span className="ar-stat__v">{fmtX(roas)}</span><span className="ar-stat__l">ROAS</span></div>
      </div>
    </article>
  );
}

// A running ad from the gallery (pginvoice_ads_gallery): last-30-day figures and a way to
// go and look at the ad itself.
//
// THE STATS ARE THE POINT HERE, not the picture. The mirror carries no image while the
// sync is manual -- an expiring Meta CDN link copied by hand would 404 within the week --
// so the creative is reached by the "View ad" link instead, and the card leads with the
// numbers you cannot get by clicking through.
function RunningAdCard({ ad, mode, currency, clientView }) {
  const lead = mode === "leads"
    ? [{ v: ad.leads === null ? NA : fmtNum(ad.leads), l: "Leads" },
       { v: ad.costPerLead === null ? NA : fmtMoney(ad.costPerLead, currency), l: "Cost / lead" }]
    : [{ v: ad.ctrPct === null ? NA : `${ad.ctrPct.toFixed(2)}%`, l: "CTR" },
       { v: ad.landingPageViews === null ? NA : fmtNum(ad.landingPageViews), l: "Page views" }];
  return (
    <article className="ar-running-ad">
      <div className="ar-running-ad__top">
        <span className="ar-running-ad__name">{ad.name || ad.headline || `Ad ${ad.adId}`}</span>
        {/* Only ever on a measured collapse. Null is not bad news -- see needsRefresh. */}
        {ad.needsRefresh && <Tag tone="danger">Needs refresh</Tag>}
      </div>
      {/* Every creative element is dropped when empty rather than filled with a
          placeholder: a video or post ad genuinely has no headline or button. */}
      {ad.headline && ad.headline !== ad.name && <p className="ar-running-ad__headline">{ad.headline}</p>}
      {ad.body && <p className="ar-running-ad__body">{ad.body}</p>}
      {!clientView && (ad.campaign || ad.adset) && (
        <p className="ar-running-ad__where">{[ad.campaign, ad.adset].filter(Boolean).join(" · ")}</p>
      )}
      <div className="ar-running-ad__stats">
        <div><span className="ar-stat__v">{ad.spend === null ? NA : fmtMoney(ad.spend, currency)}</span><span className="ar-stat__l">Spend</span></div>
        {lead.map((m) => (
          <div key={m.l}><span className="ar-stat__v">{m.v}</span><span className="ar-stat__l">{m.l}</span></div>
        ))}
      </div>
      <div className="ar-running-ad__foot">
        {ad.cta && <span className="ar-running-ad__cta">{ad.cta}</span>}
        {/* The preview cannot be embedded -- Facebook refuses to be framed -- so this
            opens in a new tab. No link at all means no button, never a dead one. */}
        {ad.link && (
          <a className="ar-running-ad__link" href={ad.link} target="_blank" rel="noopener noreferrer">
            View ad <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
      </div>
    </article>
  );
}

function CampaignDrawer({ campaign, currency, clientView, exiting, onClose }) {
  useEscape(onClose);
  const state = stateMeta(CAMPAIGN_STATES, campaign.state);
  return (
    <aside className={"pg-drawer pg-drawer--push ar-drawer" + (exiting ? " pg-drawer--closing" : "")} role="dialog" aria-modal="true" aria-label={campaign.name}>
      <div className="ar-drawer__head">
        <div>
          <span className="ar-card__eyebrow">{PLATFORM_LABELS[campaign.platform]} · campaign</span>
          <h2 className="ar-drawer__title">{campaign.name}</h2>
        </div>
        <button type="button" className="pg-btn-ghost" onClick={onClose} aria-label="Close campaign details"><X size={16} /></button>
      </div>
      <div className="ar-drawer__body">
        <div className="ar-drawer__stats">
          <div><span className="ar-stat__l">Spend</span><span className="ar-stat__big">{fmtMoney(campaign.spend, currency)}</span></div>
          <div><span className="ar-stat__l">Leads</span><span className="ar-stat__big">{fmtNum(campaign.leads)}</span></div>
          <div><span className="ar-stat__l">ROAS</span><span className="ar-stat__big">{fmtX(campaign.roas)}</span></div>
          <div><span className="ar-stat__l">Cost / lead</span><span className="ar-stat__big">{campaign.cpa === null ? "n/a" : fmtMoney(campaign.cpa, currency)}</span></div>
          <div><span className="ar-stat__l">Impressions</span><span className="ar-stat__big">{fmtNum(campaign.impressions)}</span></div>
          <div><span className="ar-stat__l">CTR</span><span className="ar-stat__big">{fmtPct(campaign.ctr)}</span></div>
        </div>
        <div className="ar-drawer__row"><span className="ar-stat__l">Status</span> <Tag tone={state.tone}>{state.label}</Tag></div>
        {/* The note is the consultant's own working, so it stays internal. */}
        {!clientView && campaign.note && (
          <div className="ar-drawer__note">
            <span className="ar-card__eyebrow">Consultant note</span>
            <p>{campaign.note}</p>
          </div>
        )}
      </div>
    </aside>
  );
}

// "16 - 22 Dec" from a coverage block. Built from the string's own parts and a local-time
// Date, never from `new Date("2026-12-16")`, which is parsed as UTC and prints the day
// before in every Australian zone -- the same trap DateRangePicker.jsx exists to avoid.
function fmtDayRange(coverage) {
  const day = (iso) => {
    const [y, m, d] = String(iso).split("-").map(Number);
    if (!y || !m || !d) return iso;
    return new Date(y, m - 1, d);
  };
  const a = day(coverage.firstDate);
  const b = day(coverage.lastDate);
  if (!(a instanceof Date) || !(b instanceof Date)) return `${coverage.firstDate} to ${coverage.lastDate}`;
  const month = (dt) => dt.toLocaleDateString("en-AU", { month: "short" });
  const same = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  return same
    ? `${a.getDate()} - ${b.getDate()} ${month(b)}`
    : `${a.getDate()} ${month(a)} - ${b.getDate()} ${month(b)}`;
}

export default function AdReporting() {
  const [clients, setClients] = useState(() => knownClients());
  const [client, setClient] = useState(() => knownClients()[0] || null);
  const [month, setMonth] = useState(null);
  const [platform, setPlatform] = useState(ALL_PLATFORMS);
  const [report, setReport] = useState(null);
  const [source, setSource] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [clientView, setClientView] = useState(false);
  const [openCampaign, setOpenCampaign] = useState(null);
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState("");
  // The catalogue (which ad accounts exist, who they map to, which months hold figures)
  // comes from the database, so it cannot be read while first rendering. Until it lands the
  // picker shows whatever is local -- a manual entry and the sample client.
  const [catalogue, setCatalogue] = useState(() => adsCatalogue());
  // Loaded apart from the month report: a rolling last-30-day window belongs to no month.
  const [running, setRunning] = useState({ ads: [], mode: "traffic", error: null, missing: false });

  useEffect(() => {
    let cancelled = false;
    loadAdsCatalogue().then((c) => {
      if (cancelled) return;
      setCatalogue(c);
      const next = knownClients();
      setClients(next);
      // Only move the selection if the current one has gone, so a catalogue arriving late
      // never pulls the page off a client someone has already chosen.
      setClient((cur) => (cur && next.includes(cur) ? cur : next[0] || null));
    });
    return () => { cancelled = true; };
  }, []);

  const months = useMemo(() => monthOptionsFor(knownMonths(client), null), [client, report, catalogue]);
  useEffect(() => { if (!month || !months.includes(month)) setMonth(months[0] || null); }, [months, month]);

  const refresh = useCallback(() => {
    if (!client || !month) { setReport(null); setSource(null); return undefined; }
    let cancelled = false;
    setLoading(true);
    loadAdReport(client, month)
      .then((res) => {
        if (cancelled) return;
        setReport(res.report); setSource(res.source); setLoadError(res.error);
      })
      .catch((e) => { if (!cancelled) { setReport(null); setLoadError(e?.message || String(e)); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [client, month]);
  useEffect(refresh, [refresh]);

  // Keyed on the client alone -- changing the month must not refetch or blank the gallery,
  // because the gallery is not about the month.
  useEffect(() => {
    let cancelled = false;
    loadRunningAds(client)
      .then((r) => { if (!cancelled) setRunning(r); })
      .catch((e) => { if (!cancelled) setRunning({ ads: [], mode: "traffic", error: e?.message || String(e), missing: false }); });
    return () => { cancelled = true; };
  }, [client, catalogue]);

  const unmapped = useMemo(() => unmappedAdAccounts(), [catalogue]);
  const lastSynced = useMemo(() => adsLastSynced(), [catalogue]);

  const tabs = useMemo(() => (report ? platformTabsFor(report) : []), [report]);
  useEffect(() => {
    if (tabs.length && !tabs.some((t) => t.key === platform)) setPlatform(tabs[0].key);
  }, [tabs, platform]);

  const view = useMemo(() => (report ? buildAdView(report, platform) : null), [report, platform]);

  const campaigns = useMemo(() => {
    if (!view) return [];
    const q = search.trim().toLowerCase();
    return q ? view.campaigns.filter((c) => c.name.toLowerCase().includes(q)) : view.campaigns;
  }, [view, search]);

  const [shownCampaign, campaignExiting] = useExitTransition(openCampaign);
  const [shownEditor, editorExiting] = useExitTransition(editing ? (report || true) : null);

  const onSave = (next) => {
    saveManualReport(client, month, next);
    setClients(knownClients());
    setEditing(false);
    refresh();
  };

  const onRevert = () => {
    clearManualReport(client, month);
    setEditing(false);
    refresh();
  };

  const totals = view?.totals;
  const targets = view?.targets || {};
  const pacing = targets.budget && totals?.spend != null && targets.budget > 0
    ? { share: totals.spend / targets.budget, budget: targets.budget }
    : null;
  const roasTone = toneAgainstTarget(totals?.roas, targets.roas);
  const cpaTone = toneAgainstTarget(totals?.cpa, targets.cpa, { lowerIsBetter: true });
  const ctrTone = toneAgainstTarget(totals?.ctr, targets.ctr);

  return (
    <div className={"pg-app ar-root pg-m3" + (shownCampaign ? " pg-app--drawer" : "") + (campaignExiting ? " pg-app--drawer-closing" : "")}>
      <div className="pg-container">
        <div className="pg-app-header">
          <div>
            <span className="pg-eyebrow">Purple Giraffe · {clientView ? "Client view" : "Internal"}</span>
            <h1 className="pg-app-header__title">Ad &amp; Channel Reporting.</h1>
            <p className="pg-app-header__sub">
              {client ? `${client} · ${month ? monthLabel(month) : "no month"}` : "No client selected"}
              {view && !view.isEmpty && ` · ${view.platform === ALL_PLATFORMS ? `${view.accountCount} platforms` : PLATFORM_LABELS[view.platform]}`}
            </p>
          </div>
          <div className="ar-head-actions">
            <button type="button" className="pg-btn-ghost" onClick={() => setClientView((v) => !v)}
              title={clientView ? "Show internal notes again" : "Hide internal notes and working"}>
              {clientView ? <EyeOff size={14} /> : <Eye size={14} />} {clientView ? "Team view" : "Client view"}
            </button>
            <button type="button" className="pg-btn-ghost" onClick={refresh} title="Reload this month" disabled={loading}>
              <RefreshCw size={14} /> {loading ? "Loading…" : "Refresh"}
            </button>
            <button type="button" className="pg-btn" onClick={() => setEditing(true)} disabled={!client || !month}>
              <Pencil size={14} /> Edit figures
            </button>
          </div>
        </div>

        {/* Where these numbers came from. Never let a placeholder month pass for real data. */}
        {source === SOURCE_PLACEHOLDER && (
          <div className="pg-banner-warn">
            {SOURCE_LABELS[SOURCE_PLACEHOLDER]} — a sample month shipped with the module, not {client}'s real figures.
            {externalConfigured() ? " The ad database is connected but has nothing for this month." : " Connect the ad database, or enter the month's figures with “Edit figures”."}
          </div>
        )}
        {loadError && <div className="pg-banner-warn">Couldn't load live ad data: {loadError}</div>}
        {catalogue.error && <div className="pg-banner-warn">Couldn't read the ad tables: {catalogue.error}</div>}
        {catalogue.missing && (
          <div className="pg-banner-warn">
            The ad tables aren't set up in this project yet — apply
            <code> supabase-migrations/20261223_ads_performance.sql</code>. Showing the sample month until then.
          </div>
        )}

        {/* A feed that covers part of a month must not be read as the whole month. */}
        {report?.coverage?.partial && source === SOURCE_EXTERNAL && (
          <div className="pg-banner-warn">
            Part month: {fmtDayRange(report.coverage)} — {report.coverage.days} of {report.coverage.monthDays} days.
            Every figure below covers those days only, so it is not comparable with a full month.
          </div>
        )}

        {/* An ad account nobody has mapped is spend attributed to no client. Showing it is
            the point: guessing the client is how the wrong figures reach a client report. */}
        {!clientView && unmapped.length > 0 && (
          <div className="pg-banner-warn">
            {unmapped.length === 1 ? "One ad account isn't" : `${unmapped.length} ad accounts aren't`} mapped to a client,
            so {unmapped.length === 1 ? "its" : "their"} spend appears under no client here:{" "}
            {unmapped.map((a) => a.account_name || a.external_account_id).join(", ")}.
          </div>
        )}

        <div className="ar-controls">
          <ArSelect
            id="ar-client" label="Client" heading="Client" icon={Building2}
            value={client} options={clients} onChange={setClient}
            searchable placeholder="Search clients…" emptyLabel="No clients yet"
          />
          <ArSelect
            id="ar-month" label="Month" heading="Reporting period" icon={CalendarDays}
            value={month} options={months.map((m) => ({ value: m, label: monthLabel(m) }))}
            onChange={setMonth} emptyLabel="No months yet"
          />
          {source && source !== SOURCE_PLACEHOLDER && (
            <span className="ar-source">
              {SOURCE_LABELS[source]}
              {report?.updatedAt ? ` · updated ${new Date(report.updatedAt).toLocaleDateString("en-AU")}` : ""}
              {source === SOURCE_EXTERNAL && lastSynced ? ` · mirrored ${new Date(lastSynced).toLocaleDateString("en-AU")}` : ""}
            </span>
          )}
        </div>

        {!view || view.isEmpty ? (
          <div className="pg-empty">
            {client && month
              ? <>Nothing recorded for {client} in {monthLabel(month)} yet. Use “Edit figures” to enter the month, or connect the ad database.</>
              : <>Pick a client and a month, or enter one with “Edit figures”.</>}
          </div>
        ) : (
          <>
            {tabs.length > 1 && (
              <div className="ar-tabs-row">
                <TabStrip active={platform} className="pg-tabs pg-tabs--ink ar-tabs" role="tablist" aria-label="Advertising platform">
                  {tabs.map((t) => (
                    <button key={t.key} type="button" role="tab" aria-selected={platform === t.key}
                      data-pg-active={platform === t.key} className={"pg-tab" + (platform === t.key ? " pg-tab--active" : "")}
                      onClick={() => setPlatform(t.key)}>{t.label}</button>
                  ))}
                </TabStrip>
                <span className="ar-scope-note">
                  {view.campaigns.length} campaign{view.campaigns.length === 1 ? "" : "s"}
                  {view.platform === ALL_PLATFORMS ? ` across ${view.accountCount} platform${view.accountCount === 1 ? "" : "s"}` : ""}
                </span>
              </div>
            )}

            {/* Row 1 — the headline: return, cost per lead, click-through. */}
            <section className="ar-bento ar-bento--hero" aria-label="Headline ad performance">
              <div className="ar-card ar-card--hero">
                <CardHead
                  eyebrow="Return on ad spend · Blended" title="Ad Performance" icon={Megaphone}
                  chip={pacing && <span className="ar-chip">{fmtPct(pacing.share, 1)} of {fmtMoney(pacing.budget, report.currency)} paced</span>}
                />
                <div className="ar-figures">
                  <span className="ar-figure ar-figure--hero">{fmtX(totals.roas)}</span>
                  <div><span className="ar-stat__l">Ad spend</span><span className="ar-stat__big">{fmtMoney(totals.spend, report.currency)}</span></div>
                  <div><span className="ar-stat__l">Attributed revenue</span><span className="ar-stat__big">{fmtMoney(totals.revenue, report.currency)}</span></div>
                </div>
                <div className="ar-card__foot">
                  <p className="ar-delta">
                    {view.delta?.roasPct !== undefined
                      ? <>{arrow(view.delta.roasPct)} {fmtSignedPct(view.delta.roasPct)} ROAS vs {monthLabel(view.delta.month)}</>
                      : <span className="ar-delta--none">No earlier month to compare against</span>}
                    {targets.roas ? <span className="ar-delta__target"> · target {fmtX(targets.roas)}</span> : null}
                  </p>
                  <AreaTrend points={view.sparkline} labels={(view.sparklineMonths || []).map(shortMonth)} format={fmtX} />
                </div>
              </div>

              <div className="ar-card">
                <CardHead eyebrow={targets.cpa ? `Target ${fmtMoney(targets.cpa)}` : "No target set"} title="Cost Per Lead" icon={TrendingDown} />
                <span className="ar-figure">{totals.cpa === null ? "n/a" : fmtMoney2(totals.cpa)}</span>
                <p className={"ar-delta" + (cpaTone ? " ar-delta--" + cpaTone : "")}>
                  {view.delta?.cpaPct !== undefined
                    ? <>{arrow(view.delta.cpaPct)} {fmtSignedPct(view.delta.cpaPct)} vs {monthLabel(view.delta.month)}</>
                    : <span className="ar-delta--none">First month on record</span>}
                </p>
                <div className="ar-minibars">
                  {view.campaigns.slice(0, 5).map((c) => {
                    const worst = Math.max(...view.campaigns.map((x) => x.cpa ?? 0), 1);
                    const h = c.cpa === null ? 4 : Math.max((c.cpa / worst) * 46, 4);
                    // The design picks out the campaigns beating the target in the
                    // accent and leaves the rest in the surface ramp, rather than
                    // painting every bar its own tone -- five colours in a 64px
                    // strip is noise, and the figure above already carries the verdict.
                    const good = toneAgainstTarget(c.cpa, targets.cpa, { lowerIsBetter: true }) === "ok";
                    return (
                      <div className="ar-minibars__col" key={c.id} title={`${c.name} · ${c.cpa === null ? "n/a" : fmtMoney(c.cpa)} per lead`}>
                        <div className={"ar-minibars__bar" + (good ? " ar-minibars__bar--on" : "")} style={{ height: h }} />
                        <span className="ar-minibars__lbl">{c.name.split("—").slice(-1)[0].trim().split(" ")[0]}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="ar-card">
                <CardHead eyebrow={targets.ctr ? `Benchmark ${fmtPct(targets.ctr, 1)}` : "No benchmark set"} title="Click-Through Rate" icon={MousePointerClick} />
                <span className="ar-figure">{fmtPct(totals.ctr)}</span>
                <p className="ar-delta">{fmtNum(totals.clicks)} clicks from {fmtNum(totals.impressions)} impressions</p>
                <div className="ar-ctr-list">
                  {view.campaigns.slice(0, 4).map((c) => (
                    <div className="ar-ctr-list__row" key={c.id}>
                      <span className="ar-ctr-list__name">{c.name}</span>
                      <span className="ar-ctr-list__val">{fmtPct(c.ctr)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Row 2 — where the money went, what worked, and the funnel. */}
            <section className="ar-bento ar-bento--three" aria-label="Channel mix and funnel">
              <div className="ar-card">
                <CardHead eyebrow={view.platform === ALL_PLATFORMS ? "Platform budget split" : "Campaign budget split"} title="Spend Allocation" icon={Target} />
                <div className="ar-split">
                  <SplitRing split={view.split} />
                  <div className="ar-split__legend">
                    {view.split.length === 0 && <span className="ar-delta--none">No spend recorded</span>}
                    {view.split.map((s, i) => (
                      <span className={"ar-split__row" + (i === 0 ? " ar-split__row--lead" : "")} key={s.key}>
                        {/* The same index the ring uses, so the swatch and its
                            arc can never drift apart. Without it the ring is
                            three colours and no way to tell which is which. */}
                        <span className="ar-split__dot" aria-hidden="true"
                          style={{ background: SPLIT_TONES[i % SPLIT_TONES.length] }} />
                        <span className="ar-split__name">{s.label} · {fmtMoney(s.spend, report.currency)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ar-card">
                <CardHead eyebrow="Best performing creative" title={view.top ? view.top.headline : "No creatives"} icon={BarChart3} />
                {view.top ? (
                  <>
                    <div className="ar-top__stats">
                      <div><span className="ar-stat__big">{fmtNum(view.top.leads)}</span><span className="ar-stat__l">leads</span></div>
                      <div><span className="ar-stat__big">{view.top.cpa === null ? "n/a" : fmtMoney(view.top.cpa)}</span><span className="ar-stat__l">cost / lead</span></div>
                      <div><span className="ar-stat__big">{fmtPct(view.top.ctr)}</span><span className="ar-stat__l">CTR</span></div>
                    </div>
                    <p className="ar-top__meta">{PLATFORM_LABELS[view.top.platform]}{view.top.format ? ` · ${view.top.format}` : ""} · {fmtX(view.top.roas)} ROAS</p>
                  </>
                ) : <div className="pg-empty">No creatives recorded for this month.</div>}
              </div>

              <div className="ar-card">
                <CardHead eyebrow="Impression to enquiry" title="Conversion Funnel" icon={Search} />
                <FunnelBars funnel={view.funnel} />
              </div>
            </section>

            {/* Row 3 — campaigns, and (internally) what to do about them. */}
            <section className={"ar-bento " + (clientView ? "ar-bento--one" : "ar-bento--split")} aria-label="Campaign breakdown">
              <div className="ar-card">
                <CardHead eyebrow="Select a campaign for its detail" title="Campaign Breakdown"
                  actions={view.campaigns.length > 4 ? (
                    <input className="pg-input ar-search" value={search} onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter campaigns…" aria-label="Filter campaigns" />
                  ) : null} />
                <div className="ar-campaigns">
                  {campaigns.length === 0 && <div className="pg-empty">No campaigns match that filter.</div>}
                  {campaigns.map((c) => {
                    const state = stateMeta(CAMPAIGN_STATES, c.state);
                    return (
                      <button type="button" key={c.id} className="pg-row ar-campaign" onClick={() => setOpenCampaign(c)}>
                        <span className="ar-campaign__main">
                          <span className="ar-campaign__name">{c.name}</span>
                          <span className="ar-campaign__sub">
                            {fmtMoney(c.spend, report.currency)} spend · {fmtNum(c.leads)} leads
                            · {c.cpa === null ? "n/a" : fmtMoney(c.cpa)} per lead · {fmtPct(c.ctr)} CTR
                          </span>
                        </span>
                        <span className="ar-campaign__right">
                          <span className="ar-campaign__roas">{fmtX(c.roas)} ROAS</span>
                          <Tag tone={state.tone}>{state.label}</Tag>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Internal only: the consultant's read on the month. */}
              {!clientView && (
                <div className="ar-card">
                  <CardHead eyebrow="Consultant notes" title="Key Takeaways" />
                  {report.notes.length === 0
                    ? <div className="pg-empty">No notes for this month yet — add them with “Edit figures”.</div>
                    : (
                      <div className="ar-notes">
                        {report.notes.map((n) => (
                          <div className="ar-note" key={n.id}>
                            <span className="ar-note__title">{n.title}</span>
                            {n.body && <span className="ar-note__body">{n.body}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                </div>
              )}
            </section>

            {/* Row 4 — the ads themselves. Two different windows, so two sections rather
                than one heading over figures that do not share a period: the gallery is a
                rolling last 30 days, the creatives below are this month's. */}
            {(running.ads.length > 0 || running.error) && (
              <section className="ar-card ar-running" aria-label="Running ads">
                <CardHead eyebrow="Last 30 days, across all campaigns" title="Running Ads"
                  actions={<span className="ar-count">{running.ads.length} live</span>} />
                {running.error
                  ? <div className="pg-empty">Couldn't read the running ads: {running.error}</div>
                  : <>
                      <div className="ar-running__grid">
                        {running.ads.map((a) => (
                          <RunningAdCard ad={a} mode={running.mode} currency={report.currency} clientView={clientView} key={a.id} />
                        ))}
                      </div>
                      {!clientView && (
                        <p className="pg-footnote ar-running__note">
                          A rolling 30-day window, so these figures do not match the month above.
                          Meta only: Google is campaign-level at source and LinkedIn is not synced yet.
                          Ad images are not mirrored - the preview links expire within days - so
                          &ldquo;View ad&rdquo; opens the ad itself on Facebook or Instagram.
                        </p>
                      )}
                    </>}
              </section>
            )}

            <section className="ar-card ar-running" aria-label="Creatives this month">
              <CardHead eyebrow="Live creatives and copy" title={`Creatives · ${monthLabel(month)}`}
                actions={<span className="ar-count">{view.ads.length} live</span>} />
              {view.ads.length === 0
                ? <div className="pg-empty">No creatives recorded for this month.</div>
                : <div className="ar-creatives">{view.ads.map((a) => <CreativeCard ad={a} key={a.id} />)}</div>}
            </section>
          </>
        )}

        <p className="pg-footnote">
          Figures are whatever the source holds for the month: <b>manual entries</b> win over the ad database,
          and a month with neither falls back to the shipped placeholder, which is always labelled as such.
          Every headline number is derived from the campaign rows below it, so the platform tabs always add up.
        </p>
      </div>

      {shownCampaign && (
        <CampaignDrawer campaign={shownCampaign} currency={report?.currency} clientView={clientView}
          exiting={campaignExiting} onClose={() => setOpenCampaign(null)} />
      )}

      {shownEditor && (
        <AdReportEditor
          report={report}
          client={client}
          month={month}
          isManual={source === SOURCE_MANUAL}
          exiting={editorExiting}
          onSave={onSave}
          onRevert={onRevert}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
