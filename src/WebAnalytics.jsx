import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Sparkles, Activity, Target, PieChart, Globe2, MonitorSmartphone, Search,
  FileText, Flag, Building2, CalendarDays, Zap, ClipboardCheck, AlertTriangle, Smartphone,
} from "lucide-react";
import ArSelect from "./ArSelect.jsx";
import { TabStrip } from "./TabBar.jsx";
import { Sparkline } from "./Sparkline.jsx";
import {
  buildAnalyticsView, fmtDuration, MODES, DEFAULT_MODE,
} from "./webAnalyticsData.js";
import {
  loadWebAnalytics, webAnalyticsClients, webAnalyticsMonthsFor,
  WA_SOURCE_PLACEHOLDER, WA_SOURCE_LABELS, DEFAULT_WA_CLIENT, DEFAULT_WA_MONTH,
} from "./webAnalyticsSource.js";
import { monthLabel, fmtNum, fmtPct, fmtSignedPct, NA } from "./m3Format.js";
import { Eye, EyeOff } from "lucide-react";

// Website Analytics — what the site did this month, and whether the tracking
// behind it can be trusted.
//
// Every figure comes out of buildAnalyticsView (webAnalyticsData.js). Nothing
// on this page adds up a total of its own, so the ring, its legend and the
// headline beside it are one number read three times rather than three
// numbers that happen to agree today.

const pct0 = (v) => (v === null || v === undefined ? NA : `${Math.round(v * 100)}%`);
const pct1 = (v) => (v === null || v === undefined ? NA : `${(v * 100).toFixed(1)}%`);
// A movement in percentage POINTS, which is not the same claim as a percentage
// change and is labelled differently on the card for that reason.
const ptsText = (v) => {
  if (v === null || v === undefined) return NA;
  // Two decimals, then a trailing zero dropped: "+3.2 pts" reads as written,
  // while "+0.16 pts" needs both digits to say anything at all.
  const n = Math.abs(v * 100).toFixed(2).replace(/0$/, "").replace(/\.$/, "");
  return `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${n} pts`;
};
const toneOf = (v) => (v === null || v === undefined ? "" : v > 0 ? " wa-up" : v < 0 ? " wa-down" : "");
const ratioOf = (a, b) => (a === null || a === undefined || !b ? null : a / b);
const compact = (v) => (v === null || v === undefined ? NA
  : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));

// The ring colours, in the order the rows are drawn. Every entry is a var(),
// so a glow built from one must use color-mix -- `var(--x)80` parses as
// nothing and the glow silently does not render (Ad Reporting's ring, 2026-12).
const RING_TONES = ["var(--accent)", "var(--chart-hourly)", "var(--chart-quoted)", "var(--chart-map)", "var(--chart-project)"];

/* ---------- card chrome ---------------------------------------------------- */

// The reference design cut a notch out of each card's top-right corner for its
// icon button. That was built once for Ad Reporting and taken out again on
// 2026-12-22: against borderless cards the cut corner read as damage, and it
// forced a card to carry no shadow. The button keeps its place; the card keeps
// its edges.
function Card({ className = "", eyebrow, title, icon: Icon, chip, children }) {
  return (
    <section className={`wa-card ${className}`}>
      <div className="wa-card__head">
        {Icon && <span className="wa-card__btn" aria-hidden="true"><Icon size={16} /></span>}
        {eyebrow && <span className="wa-card__eyebrow">{eyebrow}</span>}
        {(title || chip) && (
          <h2 className="wa-card__title">
            {title}
            {chip}
          </h2>
        )}
      </div>
      {children}
    </section>
  );
}

/* ---------- the month's shape, with what happened written on it ------------ */

// The hero line: this month solid, the month before dotted behind it, and the
// annotations standing where they fell. The axis names only its ends, so each
// point carries its own date and value for hover AND keyboard focus -- without
// that the middle of the line cannot be read at all.
function TrendChart({ daily, annotations }) {
  const w = 760;
  const h = 132;
  const vals = daily.map((d) => d.sessions).filter((v) => v !== null);
  const priors = daily.map((d) => d.priorSessions).filter((v) => v !== null);
  if (vals.length < 2) return <p className="wa-empty">No daily sessions for this month.</p>;

  const max = Math.max(...vals, ...priors) * 1.08;
  const x = (i) => (i / (daily.length - 1)) * w;
  const y = (v) => h - (v / max) * h;
  const line = (pick) => daily
    .map((d, i) => (pick(d) === null ? null : `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(pick(d)).toFixed(1)}`))
    .filter(Boolean).join(" ");

  const path = line((d) => d.sessions);
  const area = `${path} L${w},${h} L0,${h} Z`;
  const marks = (annotations || [])
    .map((a) => ({ ...a, i: daily.findIndex((d) => d.date === a.date) }))
    .filter((a) => a.i >= 0);

  return (
    <div className="wa-trend">
      <svg viewBox={`0 0 ${w} ${h}`} className="wa-trend__svg" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="wa-trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--m3-ink)" stopOpacity="0.20" />
            <stop offset="100%" stopColor="var(--m3-ink)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#wa-trend-fill)" />
        {/* Last month, behind: dotted so it reads as a reference, not a second
            series competing for attention. */}
        <path d={line((d) => d.priorSessions)} fill="none" stroke="var(--m3-ink-faint)"
          strokeWidth="1.5" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        {marks.map((a) => (
          <line key={a.date} x1={x(a.i)} x2={x(a.i)} y1="0" y2={h}
            stroke="var(--m3-outline)" strokeWidth="1" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
        ))}
        <path d={path} fill="none" stroke="var(--m3-primary)" strokeWidth="2"
          strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="wa-trend__dots" aria-hidden="false">
        {daily.map((d, i) => (
          <span key={d.date} className="wa-trend__dot" tabIndex={0} role="img"
            aria-label={`${d.date}: ${fmtNum(d.sessions)} sessions`}
            style={{ left: `${(i / (daily.length - 1)) * 100}%`, top: `${(y(d.sessions) / h) * 100}%` }}>
            <span className="wa-trend__tip">{fmtNum(d.sessions)} · {d.date.slice(8)} Dec</span>
          </span>
        ))}
        {marks.map((a) => (
          <span key={a.date} className="wa-trend__mark" aria-hidden="true"
            style={{
              left: `${(a.i / (daily.length - 1)) * 100}%`,
              top: `${(y(daily[a.i].sessions) / h) * 100}%`,
            }} />
        ))}
      </div>
      <div className="wa-trend__axis">
        <span>{daily[0]?.date.slice(8)} Dec</span>
        {marks.map((a) => (
          <span key={a.date} className="wa-trend__note">
            <i className="wa-dot" /> {Number(a.date.slice(8))} Dec · {a.label}
          </span>
        ))}
        <span>{daily[daily.length - 1]?.date.slice(8)} Dec</span>
      </div>
    </div>
  );
}

/* ---------- rings ---------------------------------------------------------- */

// A ring whose arcs sweep out together when it first comes ON SCREEN, not when
// it mounts. Shell mounts every module at sign-in behind display:none, and an
// element with no box never intersects -- a mount-time animation here would
// run at login and be over before anyone opened the page (Ad Reporting's ring
// did exactly that). The halo is a blurred copy of the arcs inside the svg: a
// CSS glow behind it is a blurred BOX and shows as a soft rectangle through
// the hollow centre.
// `slices` draws one ring split between the slices; `rings` draws one ring per
// entry, nested, each showing its own share of the same whole.
function Ring({ slices, rings, size = 112, stroke = 12, centre, sub, tones = RING_TONES, glowId }) {
  const ref = useRef(null);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const reduced = typeof window !== "undefined"
    && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [grown, setGrown] = useState(reduced ? 1 : 0);
  const key = (slices || rings || []).map((s) => `${s.key}:${s.share}`).join("|");

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    if (reduced) { setGrown(1); return undefined; }
    let raf = 0;
    const run = () => {
      const start = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - start) / 900);
        setGrown(1 - (1 - t) ** 3);
        if (t < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    setGrown(0);
    if (typeof IntersectionObserver === "undefined" || !ref.current) { run(); return () => cancelAnimationFrame(raf); }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); run(); }
    }, { threshold: 0.25 });
    io.observe(ref.current);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [key, reduced]);

  const arcs = [];
  const tracks = [];
  if (rings) {
    rings.forEach((s, i) => {
      const rr = r - i * (stroke + 4);
      if (rr <= 0) return;
      const cc = 2 * Math.PI * rr;
      const len = Math.max((s.share || 0) * cc * grown - 2, 0);
      tracks.push(<circle key={`t${s.key}`} cx={size / 2} cy={size / 2} r={rr} fill="none"
        strokeWidth={stroke} stroke="var(--m3-high)" />);
      arcs.push(
        <circle key={s.key} cx={size / 2} cy={size / 2} r={rr} fill="none" strokeWidth={stroke}
          strokeLinecap="round" stroke={s.tone || tones[i % tones.length]}
          strokeDasharray={`${len} ${cc - len}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />,
      );
    });
  } else {
    let offset = 0;
    tracks.push(<circle key="t" cx={size / 2} cy={size / 2} r={r} fill="none"
      strokeWidth={stroke} stroke="var(--m3-high)" />);
    slices.forEach((s, i) => {
      const tone = s.tone || tones[i % tones.length];
      const full = (s.share || 0) * c;
      const len = Math.max(full * grown - 2, 0);
      arcs.push(
        <circle key={s.key} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke}
          strokeLinecap="butt" stroke={tone} strokeDasharray={`${len} ${c - len}`}
          strokeDashoffset={-offset} transform={`rotate(-90 ${size / 2} ${size / 2})`} />,
      );
      offset += full;
    });
  }
  const filterId = `wa-ring-glow-${glowId || "a"}`;

  return (
    <div className="wa-ring" ref={ref} style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <defs>
          <filter id={filterId} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
        </defs>
        {tracks}
        <g filter={`url(#${filterId})`} className="wa-ring__glow">{arcs}</g>
        {arcs}
      </svg>
      <span className="wa-ring__centre">
        <b>{centre}</b>
        {sub && <i>{sub}</i>}
      </span>
    </div>
  );
}

// Half-ring, for a two-way split that reads as a dial rather than a pie.
function Gauge({ share, left, right }) {
  const w = 180;
  const r = 70;
  const cx = w / 2;
  const cy = 78;
  const arc = (from, to) => {
    const pt = (f) => [cx + r * Math.cos(Math.PI * (1 - f)), cy - r * Math.sin(Math.PI * (1 - f))];
    const [x1, y1] = pt(from);
    const [x2, y2] = pt(to);
    // large-arc-flag is always 0: `from`/`to` are fractions of a semicircle, so
    // the widest arc this can draw is 180 degrees. Setting it from `to - from`
    // sent the long way round and left a gap with the track showing through.
    return `M${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 0 1 ${x2.toFixed(1)},${y2.toFixed(1)}`;
  };
  const s = share === null || share === undefined ? null : Math.max(0, Math.min(1, share));
  return (
    <svg viewBox={`0 0 ${w} 88`} className="wa-gauge" role="img" aria-label={`${left.label} ${pct0(s)}, ${right.label} ${pct0(s === null ? null : 1 - s)}`}>
      <path d={arc(0, 1)} fill="none" stroke="var(--m3-high)" strokeWidth="14" strokeLinecap="round" />
      {s !== null && s < 1 && (
        <path d={arc(s, 1)} fill="none" stroke="var(--m3-primary-c)" strokeWidth="14" strokeLinecap="butt" />
      )}
      {s !== null && <path d={arc(0, s)} fill="none" stroke="var(--m3-primary)" strokeWidth="14" strokeLinecap="butt" />}
    </svg>
  );
}

/* ---------- the module ------------------------------------------------------ */

export default function WebAnalytics() {
  const [client, setClient] = useState(DEFAULT_WA_CLIENT);
  const [month, setMonth] = useState(DEFAULT_WA_MONTH);
  const [mode, setMode] = useState(DEFAULT_MODE);
  const [copied, setCopied] = useState(false);
  // The mockup marks the consultant-only bits `team-only` and hides them behind
  // "View as client", so the same page can be turned towards the client rather
  // than kept in step with a second client-safe export.
  const [clientView, setClientView] = useState(false);

  const clients = useMemo(() => webAnalyticsClients(), []);
  const months = useMemo(() => webAnalyticsMonthsFor(client), [client]);
  useEffect(() => {
    if (months.length && !months.includes(month)) setMonth(months[0]);
  }, [months, month]);

  const loaded = useMemo(() => loadWebAnalytics(client, month), [client, month]);
  const view = useMemo(() => buildAnalyticsView(loaded.report, mode), [loaded.report, mode]);
  const source = loaded.source;

  const h = view?.headline;
  const signalText = useMemo(() => {
    if (!view?.signal) return null;
    return view.signal.replace("{keyEventsDelta}", fmtSignedPct(h?.keyEventsDelta));
  }, [view, h]);

  const copyNote = () => {
    if (!view) return;
    const lines = [
      `${client} - Website Analytics - ${monthLabel(month)} (${view.modeLabel})`,
      "",
      `Sessions: ${fmtNum(h.sessions)} (${fmtSignedPct(h.sessionsDelta)} MoM)`,
      `Users: ${fmtNum(h.users)} (${fmtSignedPct(h.usersDelta)} MoM)`,
      `Engaged: ${pct1(h.engagementRate)} (${ptsText(h.engagementPoints)})`,
      `Key events: ${fmtNum(h.keyEvents)} (${fmtSignedPct(h.keyEventsDelta)} MoM), key rate ${fmtPct(h.keyRate)}`,
      `Quality: ${fmtNum(view.quality.real)} real, ${fmtNum(view.quality.spam)} spam`,
      "",
      "Channels:",
      ...view.channels.map((c) => `- ${c.label}: ${pct0(c.share)} (${fmtNum(c.value)} sessions)`),
      "",
      "Key events:",
      ...view.events.map((e) => `- ${e.name}: ${fmtNum(e.count)} (${fmtPct(e.share)})${e.stale ? " - nothing in 48h" : ""}`),
    ];
    if (view.alerts.length) {
      lines.push("", `Needs a look: ${view.alerts.map((a) => a.label).join(", ")} - nothing recorded in 48h.`);
    }
    navigator.clipboard?.writeText(lines.join("\n"));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="pg-app wa-root pg-m3">
      <div className="pg-container">
        <div className="pg-app-header">
          <div>
            <span className="pg-eyebrow">Client Reporting · Website Analytics</span>
            <h1 className="pg-app-header__title">
              Website Analytics
              {h?.keyEventsDelta !== null && h?.keyEventsDelta !== undefined && (
                <span className={"wa-chip wa-chip--mom" + toneOf(h.keyEventsDelta)}>
                  {fmtSignedPct(h.keyEventsDelta)} MoM
                </span>
              )}
              {!clientView && view?.alerts?.map((a) => (
                <span key={a.key} className="wa-chip wa-chip--warn">
                  <AlertTriangle size={13} /> {a.label} · 0 in 48h
                </span>
              ))}
            </h1>
            <p className="pg-app-header__sub">
              {client}
              {loaded.report?.property && <> · {loaded.report.property}</>}
              {" · "}{monthLabel(month)}
              {source && source !== WA_SOURCE_PLACEHOLDER && <> · {WA_SOURCE_LABELS[source]}</>}
            </p>
          </div>
          <div className="pg-app-header__actions wa-actions">
            <button type="button" className="pg-btn-ghost"
              onClick={() => setClientView((v) => !v)}
              aria-pressed={clientView}>
              {clientView ? <EyeOff size={15} /> : <Eye size={15} />}
              {clientView ? "Team view" : "View as client"}
            </button>
            <TabStrip active={mode} className="pg-tabs pg-tabs--ink wa-tabs" role="tablist" aria-label="Conversion model">
              {MODES.map((m) => (
                <button key={m.key} type="button" role="tab" aria-selected={mode === m.key}
                  data-pg-active={mode === m.key} className={"pg-tab" + (mode === m.key ? " pg-tab--active" : "")}
                  onClick={() => setMode(m.key)}>{m.label}</button>
              ))}
            </TabStrip>
            <ArSelect
              id="wa-client" label="Client" heading="Client" icon={Building2}
              value={client} options={clients} onChange={setClient}
              searchable placeholder="Search clients…" emptyLabel="No clients yet"
            />
            <ArSelect
              id="wa-month" label="Month" heading="Reporting period" icon={CalendarDays}
              value={month} options={months.map((m) => ({ value: m, label: monthLabel(m) }))}
              onChange={setMonth} emptyLabel="No months yet"
            />
            <button type="button" className="pg-btn" onClick={copyNote} disabled={!view}>
              {copied ? <ClipboardCheck size={15} /> : <Zap size={15} />}
              {copied ? "Note copied" : "Prep WIP"}
            </button>
          </div>
        </div>

        {source === WA_SOURCE_PLACEHOLDER && (
          <div className="pg-banner-warn">
            Placeholder data — a sample month shipped with the module, not {client}'s real traffic.
            GA4 and Search Console are not connected yet.
          </div>
        )}

        {!view && (
          <div className="wa-blank">
            <h2>Nothing on file for {monthLabel(month)}</h2>
            <p>
              No analytics have been recorded for {client} in this month. Once GA4 and Search Console
              are connected this page fills itself; until then a month can be entered by hand.
            </p>
          </div>
        )}

        {view && !view.hasMode && (
          <div className="pg-banner-warn">
            No {view.modeLabel.toLowerCase()} events were recorded this month, so the conversion cards
            below are empty rather than showing zeroes. Traffic figures cover the whole property.
          </div>
        )}

        {view && (
          <>
            {/* ---- row 1 ------------------------------------------------- */}
            <div className="wa-bento wa-bento--hero">
              <Card className="wa-card--signal" eyebrow={<><Sparkles size={13} /> Consultant signal</>} icon={Activity}>
                {signalText && <p className="wa-signal">{signalText}</p>}
                <div className="wa-stats">
                  <Stat label="Users" value={fmtNum(h.users)} note={`${fmtSignedPct(h.usersDelta)} MoM`}
                    tone={toneOf(h.usersDelta)} trend={view.daily.map((d) => d.sessions)} />
                  <Stat label="Sessions" value={fmtNum(h.sessions)} note={`${fmtSignedPct(h.sessionsDelta)} MoM`}
                    tone={toneOf(h.sessionsDelta)} trend={view.daily.map((d) => d.sessions)} />
                  <Stat label="Engaged" value={pct1(h.engagementRate)} note={ptsText(h.engagementPoints)}
                    tone={toneOf(h.engagementPoints)} trend={view.daily.map((d) => d.sessions)} />
                  <Stat label="Key Rate" value={fmtPct(h.keyRate)} note={ptsText(h.keyRatePoints)}
                    tone={toneOf(h.keyRatePoints)} trend={view.daily.map((d) => d.sessions)} />
                </div>
                <TrendChart daily={view.daily} annotations={view.annotations} />
              </Card>

              <Card eyebrow="Key events & quality" title={null} icon={Target}>
                <div className="wa-figure-row">
                  <span className="wa-figure">{fmtNum(h.keyEvents)}</span>
                  {h.keyEventsChange !== null && (
                    <span className={"wa-chip wa-chip--mom" + toneOf(h.keyEventsChange)}>
                      {h.keyEventsChange > 0 ? "+" : ""}{fmtNum(h.keyEventsChange)} MoM
                    </span>
                  )}
                </div>
                <div className="wa-quality">
                  {/* Two concentric arcs, as the design has it: real on the
                      outer ring, spam on the inner, both out of the same total.
                      One ring showing only "real" would leave the spam share to
                      be inferred from the legend. */}
                  <Ring glowId="quality" size={104} stroke={9}
                    rings={[
                      { key: "real", share: view.quality.realRate, tone: "var(--accent)" },
                      { key: "spam", share: ratioOf(view.quality.spam, view.quality.total), tone: "var(--chart-quoted)" },
                    ]}
                    centre={pct0(view.quality.realRate)} />
                  <ul className="wa-legend">
                    <li><i className="wa-sw" style={{ background: RING_TONES[0] }} />{fmtNum(view.quality.real)} Real</li>
                    <li><i className="wa-sw" style={{ background: "var(--chart-quoted)" }} />{fmtNum(view.quality.spam)} Spam</li>
                  </ul>
                </div>
                <div className="wa-minis">
                  {view.events.filter((e) => e.group).map((e, i) => (
                    <div key={e.key} className="wa-mini">
                      <span className="wa-mini__label">{e.group}</span>
                      <span className="wa-mini__value">{fmtNum(e.count)} · {e.goal}</span>
                      <span className="wa-sr">{pct0(ratioOf(e.count, h.keyEvents))} of key events</span>
                      <span className="wa-mini__bar">
                        <i style={{ width: `${Math.min(1, (e.count ?? 0) / Math.max(1, h.keyEvents ?? 1)) * 100}%`, background: RING_TONES[i % RING_TONES.length] }} />
                      </span>
                    </div>
                  ))}
                </div>
              </Card>

              <Card eyebrow="Traffic mix & time" title="Channel Share" icon={PieChart}>
                <div className="wa-ring-wrap">
                  <Ring glowId="channels" slices={view.channels} centre={compact(view.channelSessions)} sub="Sess." />
                </div>
                <ul className="wa-rows">
                  {view.channels.map((c, i) => (
                    <li key={c.key}>
                      <i className="wa-sw" style={{ background: RING_TONES[i % RING_TONES.length] }} />
                      <span className="wa-rows__name">{c.label}</span>
                      <span className="wa-rows__meta">
                        {pct0(c.share)} ·{" "}
                        {/* No engagement time published for this channel: its
                            growth is shown rather than a blank or a false 0. */}
                        {c.avgEngagementSec !== undefined && c.avgEngagementSec !== null
                          ? fmtDuration(c.avgEngagementSec)
                          : <b className={toneOf(c.priorSessions ? (c.value - c.priorSessions) / c.priorSessions : null)}>
                              {fmtSignedPct(c.priorSessions ? (c.value - c.priorSessions) / c.priorSessions : null)}
                            </b>}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>

            {/* ---- row 2 ------------------------------------------------- */}
            <div className="wa-bento wa-bento--four">
              <Card eyebrow="Audience geo" title={`${view.topCountry?.label ?? NA} · ${pct1(view.topCountry?.share)}`} icon={Globe2}>
                <GeoPlot countries={view.countries} />
                <div className="wa-geo__rows">
                  <span className="wa-geo__codes">{view.countries.map((c) => c.code).join(" · ")}</span>
                  <span className="wa-geo__nums">{view.countries.map((c) => fmtNum(c.value)).join(" · ")}</span>
                </div>
                <div className="wa-split">
                  <i style={{ width: `${(view.visitors.newShare ?? 0) * 100}%` }} />
                </div>
                <div className="wa-split__labels">
                  <span>{pct0(view.visitors.newShare)} New</span>
                  <span>{pct0(view.visitors.returningShare)} Returning</span>
                </div>
              </Card>

              <Card eyebrow="Device telemetry" title={`${view.topDevice?.label ?? NA} ${pct0(view.topDevice?.share)}`} icon={MonitorSmartphone}>
                <div className="wa-device">
                  <DeviceRings devices={view.devices} />
                  <Smartphone size={18} className="wa-device__icon" aria-hidden="true" />
                </div>
                <ul className="wa-inline">
                  {view.devices.map((d, i) => (
                    <li key={d.key}>
                      <i className="wa-sw" style={{ background: RING_TONES[i % RING_TONES.length] }} />
                      {d.label.slice(0, 4)} {pct0(d.share)}
                    </li>
                  ))}
                </ul>
                <div className="wa-health">
                  <span>Site Health</span>
                  <span className="wa-pill">{fmtPct(view.siteHealth.cwvPassRate)} CWV</span>
                </div>
              </Card>

              <Card className="wa-card--wide" eyebrow="Google search & AI"
                title={<>{fmtNum(view.search.clicks)} clicks <em>{fmtPct(view.search.ctr, 1)} CTR</em></>} icon={Search}>
                <div className="wa-pair">
                  <div className="wa-pair__col">
                    <Gauge share={view.search.nonBrandShare}
                      left={{ label: "Non-Brand" }} right={{ label: "Brand" }} />
                    <div className="wa-gauge__labels">
                      <span className="wa-accent">Non-Brand {pct0(view.search.nonBrandShare)}</span>
                      <span>Brand {pct0(view.search.brandShare)}</span>
                    </div>
                    <div className="wa-tiles">
                      <div className="wa-tile">
                        <span>Avg Pos</span>
                        <b>{view.search.avgPosition ?? NA}</b>
                      </div>
                      <div className="wa-tile">
                        <span>AI Referrals</span>
                        <b>{fmtNum(view.search.aiReferrals)} · <em className={toneOf(view.search.aiReferralsDelta)}>{fmtSignedPct(view.search.aiReferralsDelta)}</em></b>
                      </div>
                    </div>
                  </div>
                  <div className="wa-pair__col">
                    <div className="wa-pair__head">
                      <span className="wa-card__eyebrow">Conversion journey</span>
                      <span className="wa-pair__title">
                        {view.funnel.length
                          ? `${view.funnel[0].label} \u2192 ${view.funnel[view.funnel.length - 1].label}`
                          : "No journey"}
                      </span>
                    </div>
                    {view.funnel.length ? (
                      <>
                        <Funnel steps={view.funnel} />
                        <div className="wa-funnel__labels">
                          {view.funnel.map((s) => (
                            <span key={s.key} className={s.flagged ? "wa-flagged" : undefined}>
                              <b>{fmtNum(s.count)}</b>
                              {s.label}
                            </span>
                          ))}
                        </div>
                      </>
                    ) : <p className="wa-empty">No {view.modeLabel.toLowerCase()} journey recorded.</p>}
                  </div>
                </div>
              </Card>
            </div>

            {/* ---- row 3 ------------------------------------------------- */}
            <div className="wa-bento wa-bento--two">
              <Card eyebrow="Content performance" title="Top Pages" icon={FileText}
                chip={<span className="wa-colheads">Trend · Views · Keys</span>}>
                <ul className="wa-pages">
                  {view.pages.map((p) => (
                    <li key={p.path}>
                      <span className="wa-pages__path">
                        <b>{p.path}</b>
                        <i>{fmtDuration(p.avgTimeSec)} · {p.note || `${pct1(p.keyRate)} Key Rate`}</i>
                      </span>
                      <span className="wa-pages__spark"><Sparkline points={p.trend} color="var(--m3-primary)" width={70} height={22} /></span>
                      <span className="wa-pages__num">
                        {fmtNum(p.views)} · <b>{fmtNum(p.keyEvents)}</b>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card eyebrow="Goal-linked conversions" title="Key Events" icon={Flag}
                chip={<span className="wa-colheads">Share · Count · Goal</span>}>
                {view.events.length ? (
                  <ul className="wa-events">
                    {view.events.map((e, i) => (
                      <li key={e.key}>
                        <span className="wa-events__dial" aria-hidden="true">
                          <Ring glowId={`ev-${e.key}`} size={22} stroke={4}
                            slices={[{ key: e.key, share: ratioOf(e.count, h.keyEvents) ?? 0, tone: RING_TONES[i % RING_TONES.length] }]}
                            centre="" />
                        </span>
                        <span className="wa-events__name">{e.name}</span>
                        {e.stale && !clientView ? (
                          <span className="wa-chip wa-chip--warn wa-events__alert">0 in 48h</span>
                        ) : (
                          <span className="wa-events__nums">{fmtNum(e.count)} · {fmtPct(e.share)}</span>
                        )}
                        <span className="wa-goal">{e.goal} · {e.goalLabel}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="wa-empty">No {view.modeLabel.toLowerCase()} events recorded this month.</p>}
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, note, tone, trend }) {
  return (
    <div className="wa-stat">
      <div className="wa-stat__top">
        <span className="wa-stat__label">{label}</span>
        <span className="wa-stat__spark"><Sparkline points={trend} color="var(--m3-ink-faint)" width={54} height={16} /></span>
      </div>
      <b className="wa-stat__value">{value}</b>
      <span className={"wa-stat__note" + tone}>{note}</span>
    </div>
  );
}

// A quiet abstraction of where the users were, not a map: we have country
// totals, not coordinates, so drawing a real map would imply a precision the
// data does not have. Each country is a point sized by its share, on an arc.
function DeviceRings({ devices }) {
  return (
    <svg viewBox="0 0 92 92" className="wa-device__svg" aria-hidden="true">
      {devices.map((d, i) => {
        const r = 38 - i * 11;
        const c = 2 * Math.PI * r;
        const len = (d.share ?? 0) * c;
        return (
          <g key={d.key}>
            <circle cx="46" cy="46" r={r} fill="none" strokeWidth="6" stroke="var(--m3-high)" />
            <circle cx="46" cy="46" r={r} fill="none" strokeWidth="6" strokeLinecap="round"
              stroke={RING_TONES[i % RING_TONES.length]}
              strokeDasharray={`${len} ${c - len}`} transform="rotate(-90 46 46)" />
          </g>
        );
      })}
    </svg>
  );
}

// The mockup's dot-matrix radar: a suggestion of continents with a beacon per
// country, not a map. We hold country totals, not coordinates, so the dots are
// fixed scaffolding and only the beacons carry data -- each sized by its own
// share. Drawing a real choropleth would imply a precision the data lacks.
const GEO_DOTS = [
  [32, 28], [40, 26], [48, 30], [36, 36], [44, 38],
  [52, 54], [58, 62], [54, 70],
  [104, 24], [112, 26], [120, 24],
  [108, 42], [114, 50], [110, 58],
  [136, 26], [146, 28], [156, 32], [164, 38], [148, 40],
  [168, 64], [176, 62], [182, 68], [172, 72],
];
// Where each beacon sits, in rank order: the busiest country anchors the
// bottom right, the next two sit back along the arc towards it.
const GEO_BEACONS = [[174, 68], [156, 48], [42, 32]];

function GeoPlot({ countries }) {
  const shown = (countries || []).slice(0, 3);
  return (
    <svg viewBox="0 0 220 96" className="wa-geo" aria-hidden="true">
      <g className="wa-geo__matrix">
        {GEO_DOTS.map(([cx, cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="2" />)}
      </g>
      {shown.length > 2 && (
        <path d="M 42 32 Q 110 12 174 68" fill="none" stroke="var(--m3-primary)" strokeWidth="1"
          strokeDasharray="2 2" opacity="0.45" />
      )}
      {shown.length > 1 && (
        <path d="M 156 48 Q 166 56 174 68" fill="none" stroke="var(--m3-primary)" strokeWidth="1"
          strokeDasharray="2 2" opacity="0.6" />
      )}
      {shown.map((c, i) => {
        const [cx, cy] = GEO_BEACONS[i];
        const r = 3 + (c.share ?? 0) * 3;
        const tone = RING_TONES[i % RING_TONES.length];
        return (
          <g key={c.code}>
            {i === 0 && <>
              <circle cx={cx} cy={cy} r={r * 3.4} fill={tone} opacity="0.15" />
              <circle cx={cx} cy={cy} r={r * 2} fill={tone} opacity="0.3" />
            </>}
            <circle cx={cx} cy={cy} r={r} fill={tone} />
          </g>
        );
      })}
    </svg>
  );
}

// The journey, drawn as one narrowing band rather than four loose bars: the
// shape itself is the message, and each step's own height is its count against
// the first step, so the taper cannot disagree with the numbers under it.
function Funnel({ steps }) {
  const w = 240;
  const h = 78;
  const top = steps[0]?.count || 0;
  const colW = w / steps.length;
  // Proportional to the first step, but over a floored range rather than
  // clamped to a floor. This journey runs 6,140 -> 142: at a straight scale
  // the last two steps are under 4px and read as nothing, and clamping them
  // both to the same minimum draws 310 and 142 the same size, which says they
  // are equal. Sliding the whole scale up keeps every step distinguishable
  // AND keeps the order and rough proportion intact. The counts printed under
  // each step remain the figures that answer "how many".
  const FLOOR = 0.14;
  const heightAt = (i) => {
    const c = steps[i]?.count;
    if (!top || c === null || c === undefined) return h * FLOOR;
    return h * (FLOOR + (1 - FLOOR) * Math.max(0, Math.min(1, c / top)));
  };
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="wa-funnel" role="img"
      aria-label={steps.map((s) => `${s.label} ${s.count}`).join(", ")}>
      {steps.map((s, i) => {
        const x = i * colW;
        const hl = heightAt(i);
        const hr = heightAt(Math.min(i + 1, steps.length - 1));
        const pad = 3;
        return (
          <path key={s.key}
            d={`M${x + pad},${(h - hl) / 2} L${x + colW - pad},${(h - hr) / 2} L${x + colW - pad},${(h + hr) / 2} L${x + pad},${(h + hl) / 2} Z`}
            fill="var(--m3-primary)" opacity={1 - i * 0.16}>
            {s.fromPrev !== null && s.fromPrev !== undefined && (
              <title>{`${s.label}: ${(s.fromPrev * 100).toFixed(1)}% of ${steps[i - 1].label}`}</title>
            )}
          </path>
        );
      })}
    </svg>
  );
}
