import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from "react";
import { LayoutDashboard, FileText, BarChart3, TrendingUp, CalendarDays, Clock, Users, Building2, Sun, Moon, LogOut, ChevronLeft, ChevronRight, Settings, HelpCircle, Menu, X, MoreHorizontal, Handshake, Wallet, Megaphone, Goal, ChevronDown, PieChart, LineChart, Workflow, MessagesSquare } from "lucide-react";
import Overview from "./Overview.jsx";
import PlaceholderPage from "./PlaceholderPage.jsx";
import LoginScreen from "./LoginScreen.jsx";
import AuroraBackdrop from "./AuroraBackdrop.jsx";
import PGReconciliation from "./App.jsx";
import CapacityDashboard from "./CapacityDashboard.jsx";
import PerformanceScorecard from "./PerformanceScorecard.jsx";
import TimesheetSummary from "./TimesheetSummary.jsx";
import AdReporting from "./AdReporting.jsx";
import ClientGoals from "./ClientGoals.jsx";
import WebAnalytics from "./WebAnalytics.jsx";
import WipMeetings from "./WipMeetings.jsx";
import ClientAccruals from "./ClientAccruals.jsx";
import Clients from "./Clients.jsx";
import TeamDashboard from "./TeamDashboard.jsx";
import SettingsPage from "./Settings.jsx";
import WagesReview from "./WagesReview.jsx";
import WagesSelf from "./WagesSelf.jsx";
import ForcePasswordChange from "./ForcePasswordChange.jsx";
import { supabase } from "./supabaseClient.js";
import { fetchCostCentres } from "./clientsSync.js";
import { setDynamicCostCentres } from "./nameMatch.js";
import { PG_DATA_EVENT, idbClear } from "./idbStore.js";
import { ensureCacheOwner, releaseCacheOwner } from "./cacheOwner.js";
import { PG_COST_CENTRES_KEY, THEME_KEY, COLLAPSE_KEY } from "./storageKeys.js";
import { fetchOwnProfile, fetchOwnAccess, ROLE_LABELS } from "./usersSync.js";
import { visibleNav, groupNav, bottomNavFor, reachableKeys, canSee, settingsTabsFor, resolveAccess, isMissingRpcError, moduleScopeProps } from "./permissions.js";
import { fetchClientDirectory, directoryToInputs } from "./clientDirectory.js";
import { useExitTransition, prefersReducedMotion } from "./exitTransition.js";

// Which nav items a user gets comes from permissions.js (driven by pginvoice_my_access());
// this only adds the icons. Order/labels live there and are pinned by permissions.test.js.
const NAV_ICONS = {
  overview: LayoutDashboard, invoicing: FileText, capacity: BarChart3, team: Users, clients: Building2,
  timesheet: CalendarDays, accruals: Clock, performance: TrendingUp, wages: Wallet, bdm: Handshake, adreporting: Megaphone, goals: Goal, webanalytics: LineChart, wip: MessagesSquare,
  settings: Settings, help: HelpCircle,
  // Not pages: the parent rows of the sidebar groups (permissions.js NAV_GROUPS).
  operations: Workflow, clientreporting: PieChart,
};
const withIcon = (m) => ({ ...m, icon: NAV_ICONS[m.key] });

/* A nav group whose "which item is active" highlight is ONE element that slides
   between items, instead of each button painting its own background on click --
   that instant repaint is what made switching modules feel like a hard jump.
   The pill is measured off the active button (offsetTop/offsetHeight) and moved
   with a transform, so the travel is GPU-composited and nothing re-layouts.
   First paint is positioned WITHOUT a transition (`settled`), otherwise the pill
   visibly flies in from the top of the sidebar on every page load; the sidebar's
   own width animates when collapsing, and labels can wrap, so a ResizeObserver
   re-measures rather than leaving the pill stranded at a stale offset. */
function SidebarNav({ items, active, onGo, collapsed, style }) {
  const ref = useRef(null);
  const [pill, setPill] = useState(null);
  const [settled, setSettled] = useState(false);

  // Which group (if any) is expanded. One at a time: this is a sidebar, not a tree.
  const [openKey, setOpenKey] = useState(null);
  const activeGroupKey = items.find((it) => it.group && it.children.some((c) => c.key === active))?.key ?? null;
  // Opening/closing follows the page: land inside a group and it opens, go anywhere else
  // and it closes. Keyed on `active` rather than on activeGroupKey alone so that selecting
  // one ordinary item after another still collapses a group the user opened by hand --
  // activeGroupKey stays null across those, and the group would otherwise sit open. It
  // does NOT re-run while `active` holds still, which is what lets a hand-opened group
  // stay open on the page the user opened it from.
  useEffect(() => { setOpenKey(activeGroupKey); }, [active, activeGroupKey]);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    const measure = () => {
      const el = root.querySelector('[data-pg-active="true"]');
      // Measured against the nav's own box, NOT with offsetTop: a row inside a group
      // sits in a wrapper, and the moment anything in that chain is positioned (the
      // hairline down the group needs it) offsetTop starts counting from the wrapper
      // instead of the nav, and the pill lands near the top of the sidebar. Rects are
      // relative to the viewport for everyone, so no ancestor can change the answer.
      // Active item lives in the other nav group (or none is reachable): fade the
      // pill out where it stands (geometry kept) rather than sliding it up to 0
      // on its way out, which reads as a stray object flying across the nav.
      const base = root.getBoundingClientRect();
      const box = el?.getBoundingClientRect();
      setPill((prev) => (el
        ? { top: box.top - base.top, height: box.height, visible: true }
        : (prev ? { ...prev, visible: false } : null)));
    };
    measure();
    // Also re-measures every frame of a group's expand/collapse: the nav's own height
    // changes as the sub-list grows, so the rows below it move and the pill has to
    // travel with them instead of waiting for the animation to finish and jumping.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(root);
    return () => { if (ro) ro.disconnect(); };
  }, [items, active, collapsed, openKey]);
  useEffect(() => {
    if (!pill || settled) return undefined;
    const id = window.requestAnimationFrame(() => setSettled(true));
    return () => window.cancelAnimationFrame(id);
  }, [pill, settled]);

  const link = (m, { child = false, hidden = false } = {}) => (
    <button
      key={m.key}
      data-pg-active={active === m.key ? "true" : undefined}
      className={"pg-sidebar__link" + (child ? " pg-navgroup__child" : "") + (active === m.key ? " pg-sidebar__link--active" : "")}
      onClick={() => { if (!child) setOpenKey(null); onGo(m.key); }}
      title={collapsed ? m.label : undefined}
      // A collapsed group's rows are clipped, not removed, so that the height can
      // animate -- which would otherwise leave them in the tab order, invisible.
      tabIndex={hidden ? -1 : undefined}
      aria-hidden={hidden ? "true" : undefined}
    >
      <m.icon size={16} />
      <span className="pg-sidebar__hide-collapsed">{m.label}</span>
    </button>
  );

  return (
    <nav className="pg-sidebar__nav" style={style} ref={ref}>
      <span
        aria-hidden="true"
        className={"pg-sidebar__pill" + (settled ? " pg-sidebar__pill--settled" : "")}
        style={pill
          ? { transform: `translateY(${pill.top}px)`, height: pill.height, opacity: pill.visible ? 1 : 0 }
          : { opacity: 0 }}
      />
      {items.map((m) => {
        if (!m.group) return link(m);
        const open = openKey === m.key;
        // Closed over the page you are on: the parent row carries the highlight, so the
        // pill has something to sit on and the nav still says where you are. Without
        // this it would measure a clipped child and strand itself past the group.
        const standIn = !open && activeGroupKey === m.key;
        return (
          <div className="pg-navgroup" key={m.key}>
            <button
              type="button"
              data-pg-active={standIn ? "true" : undefined}
              className={"pg-sidebar__link pg-navgroup__parent" + (standIn ? " pg-sidebar__link--active" : "")}
              aria-expanded={open}
              onClick={() => setOpenKey((k) => (k === m.key ? null : m.key))}
              title={collapsed ? m.label : undefined}
            >
              <m.icon size={16} />
              <span className="pg-sidebar__hide-collapsed">{m.label}</span>
              <ChevronDown
                size={14}
                aria-hidden="true"
                className={"pg-chevron pg-navgroup__chev pg-sidebar__hide-collapsed" + (open ? " pg-chevron--open" : "")}
              />
            </button>
            <div className={"pg-navgroup__items" + (open ? " pg-navgroup__items--open" : "")}>
              <div className="pg-navgroup__inner" role="group" aria-label={m.label}>
                {m.children.map((c) => link(c, { child: true, hidden: !open }))}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

// Centred message + actions, for every "can't show the app" state below.
function FullScreenNotice({ children, onReload, onSignOut }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", padding: 16, textAlign: "center" }}>
      <div>
        <p>{children}</p>
        {onReload && <button className="pg-btn" onClick={() => window.location.reload()} style={{ marginTop: 12, marginRight: 8 }}>Reload</button>}
        {onSignOut && <button className="pg-btn" onClick={onSignOut} style={{ marginTop: 12 }}>Sign out</button>}
      </div>
    </div>
  );
}

// Auth is real and checked server-side: every pginvoice_* table's RLS policy
// requires the `authenticated` role, so signing in is what actually unlocks
// data access, not just a client-side gate on the UI. The sign-in screen itself
// lives in LoginScreen.jsx.

export default function Shell() {
  // null = still checking for an existing session (avoids a login-screen flash
  // for someone who's already signed in); false/session once known.
  const [session, setSession] = useState(null);
  // null = still loading; false = loaded but no pginvoice_profiles row (no access).
  // Otherwise the profile plus `access` (permissions.js shape; null = couldn't load it).
  const [profile, setProfile] = useState(null);
  // User id whose cached data (IndexedDB + user-data localStorage) has been verified as
  // theirs -- modules don't mount until this matches the session, see cacheOwner.js.
  const [cacheReadyFor, setCacheReadyFor] = useState(null);
  // Set when that wipe failed: fail closed rather than mount over someone else's data.
  const [cacheError, setCacheError] = useState(null);
  const [active, setActive] = useState("overview");
  const [theme, setTheme] = useState(() => {
    try { return window.localStorage.getItem(THEME_KEY) || "light"; } catch (e) { return "light"; }
  });
  const [collapsed, setCollapsed] = useState(() => {
    try { return window.localStorage.getItem(COLLAPSE_KEY) === "1"; } catch (e) { return false; }
  });
  // Mobile only — the sidebar becomes a compact top bar (brand + hamburger) below
  // 760px, and this opens it as a full-screen sheet instead of the desktop
  // collapse-to-icons behavior, per §15 "navigation becomes a sheet" on mobile.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // The sheet and its scrim stay up for their exit animation after a tap closes
  // them (exitTransition.js); `mobileNavOpen` itself flips immediately, so the
  // "More" tab's own state and every nav action react at once.
  const [sheetShown, sheetExiting] = useExitTransition(mobileNavOpen);
  const goTo = (key) => { setActive(key); setMobileNavOpen(false); };

  // Applied on <html> (not just the shell) so the whole document — including anything
  // rendered outside .pg-shell, like a future modal or the browser's own UI chrome via
  // color-scheme — picks up the theme, not just the app content.
  const firstThemeRun = useRef(true);
  useEffect(() => {
    // Cross-fade the colours, but only while actually switching: the class carries a
    // `* { transition: ... }` rule, which left on permanently would lag every hover
    // and keep the whole tree on the compositor. Skipped on the first run (that's the
    // saved theme being applied at startup, not a switch) and under reduced motion,
    // where it is a no-op anyway. The timer is cleared if the theme changes again
    // mid-fade, so a double-click can't strand the class on <html>.
    const root = document.documentElement;
    let timer = null;
    if (!firstThemeRun.current && !prefersReducedMotion()) {
      root.classList.add("pg-theme-anim");
      timer = window.setTimeout(() => root.classList.remove("pg-theme-anim"), 320);
    }
    firstThemeRun.current = false;
    root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme;
    try { window.localStorage.setItem(THEME_KEY, theme); } catch (e) {}
    return () => {
      if (timer) { window.clearTimeout(timer); root.classList.remove("pg-theme-anim"); }
    };
  }, [theme]);

  useEffect(() => {
    try { window.localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0"); } catch (e) {}
  }, [collapsed]);

  // supabase-js persists the session in localStorage and auto-refreshes the
  // token, so this also covers "already signed in from a previous visit"
  // and "signed out in another tab" without extra plumbing.
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session ?? false));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => setSession(newSession ?? false));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Wipe the previous user's cached data before any module mounts (they read it on mount).
  // Every user change (including sign-out) starts unverified, so the same user signing
  // back in after an explicit sign-out waits for the re-clear too.
  const userId = session?.user?.id ?? null;
  useEffect(() => {
    setCacheReadyFor(null);
    setCacheError(null);
    setProfile(null); // don't render the new user's modules with the previous user's role/nav
    if (!userId) return;
    let cancelled = false;
    ensureCacheOwner(userId, { storage: window.localStorage, clearIdb: idbClear })
      .then(() => { if (!cancelled) setCacheReadyFor(userId); })
      .catch((e) => { console.error("Couldn't clear the previous user's cached data", e); if (!cancelled) setCacheError(e); });
    return () => { cancelled = true; };
  }, [userId]);

  // Explicit sign-out also wipes the cache, so nothing is left at rest for whoever uses
  // this browser next. Sign out first so the modules unmount and can't write it back.
  const logOut = async () => {
    let error = null;
    try { ({ error } = await supabase.auth.signOut()); } catch (e) { error = e; }
    // Offline with an expired token, the global sign-out returns an error and keeps the
    // stored session -- drop it locally instead (no network call), which emits SIGNED_OUT.
    if (error) { try { await supabase.auth.signOut({ scope: "local" }); } catch (e) { /* ignore */ } }
    releaseCacheOwner({ storage: window.localStorage, clearIdb: idbClear })
      .catch((e) => console.warn("Couldn't clear cached data on sign-out", e));
  };

  // Own role + effective module access (pginvoice_my_access) — decides which nav items
  // render and which modules mount. The actual data access restriction happens at the
  // RLS layer regardless of what's shown here; this just keeps the UI honest about it.
  useEffect(() => {
    if (!session) { setProfile(session === false ? false : null); return; }
    let cancelled = false;
    const reload = async () => {
      const [p, result] = await Promise.all([
        fetchOwnProfile(),
        fetchOwnAccess().then((access) => ({ access }), (error) => ({ error })),
      ]);
      if (cancelled) return;
      if (!p) { setProfile(false); return; }
      if (result.error) console.warn("Couldn't load module access", result.error);
      setProfile((prev) => ({ ...p, access: resolveAccess(p, result, prev) }));
    };
    reload();
    // An admin changing someone's role while they have a tab open otherwise leaves
    // that tab's nav stale until a manual reload -- refetch on refocus so the common
    // case (switch away, come back) picks it up without needing a realtime subscription.
    window.addEventListener("focus", reload);
    return () => { cancelled = true; window.removeEventListener("focus", reload); };
  }, [session]);

  // The cost-centre rules singleton (nameMatch.js setDynamicCostCentres) and the client
  // directory have ONE owner: this effect. Every module mounts at once and nameMatch's
  // matching is synchronous, so pages never fetch or set the rules themselves -- they read
  // `costCentres.version` (bumped after each apply) and call `costCentres.refresh()` after
  // their own edits (Clients.jsx). Waits for access, since the source depends on it:
  //   - admin tier, or no Invoicing: the table (fetchCostCentres; RLS-scoped for a
  //     non-admin, which only matters to the modules they can open);
  //   - a non-admin with Invoicing: pginvoice_client_directory(), fetched ONCE here, its cost
  //     centres applied before `directory` is handed to Client Invoicing (App.jsx), whose
  //     task-prefix split runs when it fetches entries. Their own RLS read would cover only
  //     their clients and change folder matching for everyone's hours.
  // A missing RPC (migration not applied) falls back to the table read and marks the
  // directory "unavailable"; a failed refresh after a good load keeps the last good one.
  const access0 = profile?.access ?? null;
  const accessKey = access0 ? JSON.stringify(access0) : "";
  // Keyed on content: access is refetched (as a new object) on every window focus.
  const scopes = useMemo(() => moduleScopeProps(access0), [accessKey]);
  const useDirectory = !!access0 && !access0.isAdminTier && canSee(access0, "invoicing");
  const [directory, setDirectory] = useState(null); // { status: loading|ready|unavailable|error, inputs?, message? }
  const [costCentreState, setCostCentreState] = useState({ version: 0, error: null });
  const loadRulesRef = useRef(null);
  useEffect(() => {
    if (!session || !access0) return;
    let cancelled = false;
    let dirReady = false;
    const applied = (rows) => {
      if (cancelled) return;
      setDynamicCostCentres(rows);
      setCostCentreState((s) => ({ version: s.version + 1, error: null }));
    };
    const load = async () => {
      if (!useDirectory) {
        try { applied(await fetchCostCentres()); } catch (e) {
          console.error("Couldn't load cost centres:", e);
          if (!cancelled) setCostCentreState((s) => ({ ...s, error: e?.message || String(e) }));
          throw e;
        }
        return;
      }
      try {
        const inputs = directoryToInputs(await fetchClientDirectory());
        if (cancelled) return;
        applied(inputs.costCentres);
        dirReady = true;
        setDirectory({ status: "ready", inputs });
      } catch (e) {
        if (cancelled || dirReady) return;
        const missing = isMissingRpcError(e);
        if (!missing) console.error("Client directory fetch failed:", e);
        setDirectory(missing ? { status: "unavailable" } : { status: "error", message: e?.message || String(e) });
        try { applied(await fetchCostCentres()); } catch (e2) { /* the module already shows the error */ }
      }
    };
    if (useDirectory) setDirectory({ status: "loading" });
    loadRulesRef.current = load;
    load().catch(() => {});
    const onUpdate = (e) => { if (!e.detail || e.detail.key === PG_COST_CENTRES_KEY) load().catch(() => {}); };
    window.addEventListener(PG_DATA_EVENT, onUpdate);
    return () => { cancelled = true; loadRulesRef.current = null; window.removeEventListener(PG_DATA_EVENT, onUpdate); };
  // accessKey: re-run when the user's access really changes (e.g. newly assigned clients).
  }, [session, accessKey, useDirectory]);
  const refreshCostCentres = useCallback(() => loadRulesRef.current?.() ?? Promise.resolve(), []);
  const costCentres = useMemo(() => ({ ...costCentreState, refresh: refreshCostCentres }), [costCentreState, refreshCostCentres]);

  if (session === null) return null; // brief check, avoids a login-screen flash
  if (!session) return <LoginScreen onSuccess={setSession} />;
  if (cacheError) {
    return <FullScreenNotice onReload onSignOut={logOut}>Couldn't clear data saved in this browser by a previous account. Reload to try again.</FullScreenNotice>;
  }
  if (!userId || cacheReadyFor !== userId) return null; // brief: previous user's cache being cleared
  if (profile === null) return null; // brief check, avoids a nav flash of the wrong scope
  if (!profile) {
    return <FullScreenNotice onSignOut={logOut}>Your account isn't set up with access yet. Ask an Admin to add you in Settings → Users &amp; permissions.</FullScreenNotice>;
  }
  if (profile.mustChangePassword) {
    return <ForcePasswordChange userId={profile.userId} onDone={() => setProfile((p) => ({ ...p, mustChangePassword: false }))} />;
  }

  const access = profile.access;
  if (!access) {
    return <FullScreenNotice onReload onSignOut={logOut}>Couldn't load what your account can access. Check your connection and reload.</FullScreenNotice>;
  }
  const nav = visibleNav(access);
  // groupNav folds each NAV_GROUPS set under one expanding parent ("Operations",
  // "Client Reporting"); every other item is untouched, and the children keep their
  // own module keys.
  const visibleModules = groupNav(nav.modules).map((m) => (m.group
    ? { ...withIcon(m), children: m.children.map(withIcon) }
    : withIcon(m)));
  const visibleSecondary = nav.secondary.map(withIcon);
  const visibleBottomNav = bottomNavFor(access).map(withIcon);
  const settingsTabs = settingsTabsFor(access);
  const reachable = reachableKeys(access);
  if (!reachable.length) {
    return <FullScreenNotice onSignOut={logOut}>No modules have been turned on for your account yet. Ask an Admin to grant access in Settings → Users &amp; permissions.</FullScreenNotice>;
  }
  // Redirect guard: access can shrink while a tab is open (refetched on focus).
  if (!reachable.includes(active)) { setActive(reachable[0]); return null; }
  // Each module stays mounted and is shown/hidden with `display` (see the comment
  // on <main> below). Going from display:none to block restarts a CSS animation
  // from scratch, so .pg-pane's fade-and-rise replays on every tab switch with no
  // JS and no keying -- the module's own state is untouched.
  const pane = (key) => ({ className: "pg-pane", style: { display: active === key ? "block" : "none" } });
  // Per-module scope props (`scopes`, moduleScopeProps): null = everything (admin tier,
  // exactly as before). Scoped modules are keyed by mode so a role change while the tab is
  // open remounts them cleanly instead of carrying the other mode's state over.
  const modeKey = (scope) => (scope ? "scoped" : "all");

  const username = session.user?.email?.split("@")[0] || "Account";

  return (
    <>
      {/* Behind everything, inert. The sign-in screen has its own, at full
          strength; this is the light form, which the shell's surfaces sit on. */}
      <AuroraBackdrop theme={theme} />
    <div className="pg-shell">
      {sheetShown && <div className={"pg-sidebar-backdrop" + (sheetExiting ? " pg-sidebar-backdrop--closing" : "")} onClick={() => setMobileNavOpen(false)} />}
      <aside className={"pg-sidebar" + (collapsed ? " pg-sidebar--collapsed" : "") + (sheetShown ? " pg-sidebar--mobile-open" : "") + (sheetExiting ? " pg-sidebar--mobile-closing" : "")}>
        <div className="pg-sidebar__brand">
          <img
            src={collapsed
              ? (theme === "dark" ? "/assets/pg-icon-reverse.svg" : "/assets/pg-icon-normal.svg")
              : (theme === "dark" ? "/assets/pg-lockup-reverse.svg" : "/assets/pg-lockup-normal.svg")}
            alt="Purple Giraffe"
            className="pg-sidebar__brand-logo"
          />
          <button
            className="pg-sidebar__icon-btn pg-sidebar__desktop-only"
            style={{ marginLeft: "auto" }}
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>
          <button
            className="pg-sidebar__mobile-toggle"
            onClick={() => setMobileNavOpen((o) => !o)}
            aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"}
          >
            {mobileNavOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
        <div className="pg-sidebar__scroll">
          <SidebarNav items={visibleModules} active={active} onGo={goTo} collapsed={collapsed} />

          <SidebarNav items={visibleSecondary} active={active} onGo={goTo} collapsed={collapsed} style={{ marginTop: "auto" }} />

          <div className="pg-sidebar__profile" title={collapsed ? username : undefined}>
            <div className="pg-sidebar__avatar">{username.slice(0, 1).toUpperCase()}</div>
            <div className="pg-sidebar__profile-text pg-sidebar__hide-collapsed">
              <div className="pg-sidebar__profile-name">{username}</div>
              <div className="pg-sidebar__profile-role">{ROLE_LABELS[profile.role] || profile.role}</div>
            </div>
          </div>

          <div className="pg-sidebar__footer-row">
            <button
              className="pg-sidebar__icon-btn"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-label="Toggle dark / light mode"
            >
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button
              className="pg-sidebar__icon-btn"
              onClick={logOut}
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>
      <main className="pg-shell__main">
        {/* All modules stay mounted at once — switching tabs used to unmount the
            inactive one and wipe its in-memory state (an uploaded CSV, filters,
            etc). Hiding with CSS instead of conditional rendering keeps that
            state alive across tab switches. Only modules this user can open are
            mounted at all — no point fetching data for a page they can't reach,
            on top of RLS already scoping what comes back. */}
        {canSee(access, "overview") && <div {...pane("overview")}><Overview key={modeKey(scopes.overview)} scope={scopes.overview} /></div>}
        {canSee(access, "invoicing") && (
          <div {...pane("invoicing")}>
            <PGReconciliation
              key={modeKey(scopes.invoicing)}
              scope={scopes.invoicing}
              directory={scopes.invoicing ? directory : null}
              onNavigateClients={canSee(access, "clients") ? () => setActive("clients") : undefined}
            />
          </div>
        )}
        {canSee(access, "capacity") && <div {...pane("capacity")}><CapacityDashboard onNavigateTeam={() => setActive("team")} /></div>}
        {canSee(access, "team") && <div {...pane("team")}><TeamDashboard /></div>}
        {canSee(access, "timesheet") && <div {...pane("timesheet")}><TimesheetSummary key={modeKey(scopes.timesheet)} own={scopes.timesheet} /></div>}
        {canSee(access, "bdm") && (
          <div {...pane("bdm")}>
            <PlaceholderPage title="BDM." subtitle="Business development tracking isn't built yet." icon={Handshake} empty="BDM module coming soon." />
          </div>
        )}
        {canSee(access, "performance") && <div {...pane("performance")}><PerformanceScorecard /></div>}
        {canSee(access, "adreporting") && <div {...pane("adreporting")}><AdReporting /></div>}
        {canSee(access, "goals") && <div {...pane("goals")}><ClientGoals /></div>}
        {canSee(access, "webanalytics") && <div {...pane("webanalytics")}><WebAnalytics /></div>}
        {canSee(access, "wip") && <div {...pane("wip")}><WipMeetings /></div>}
        {canSee(access, "accruals") && <div {...pane("accruals")}><ClientAccruals canWrite={access.isAdminTier} /></div>}
        {canSee(access, "clients") && <div {...pane("clients")}><Clients canWrite={access.isAdminTier} costCentres={costCentres} /></div>}
        {canSee(access, "wages") && <div {...pane("wages")}>
          {scopes.wages ? <WagesSelf personId={scopes.wages.personId} /> : <WagesReview />}
        </div>}
        {reachable.includes("settings") && (
          <div {...pane("settings")}><SettingsPage tabs={settingsTabs} ownRole={profile.role} ownUserId={profile.userId} /></div>
        )}
        {reachable.includes("help") && (
          <div {...pane("help")}>
            <PlaceholderPage title="Help." subtitle="Documentation and support aren't built yet." icon={HelpCircle} empty="Help module coming soon." />
          </div>
        )}
      </main>
      {/* Mobile only (see .pg-bottom-nav's media query) -- a persistent bottom
          tab bar instead of the sidebar's hamburger, matching how a native
          mobile app surfaces primary navigation. Only room for a handful of
          tabs, so this shows the four most-used modules plus a "More" tab
          that reuses the same full-screen sheet the (now desktop-only)
          hamburger opens, rather than building a second nav-list UI. */}
      <nav className="pg-bottom-nav">
        {visibleBottomNav.map((m) => (
          <button
            key={m.key}
            className={"pg-bottom-nav__link" + (active === m.key ? " pg-bottom-nav__link--active" : "")}
            onClick={() => goTo(m.key)}
          >
            <m.icon size={20} />
            <span>{m.label}</span>
          </button>
        ))}
        <button
          className={"pg-bottom-nav__link" + (mobileNavOpen ? " pg-bottom-nav__link--active" : "")}
          onClick={() => setMobileNavOpen((o) => !o)}
        >
          <MoreHorizontal size={20} />
          <span>More</span>
        </button>
      </nav>
    </div>
    </>
  );
}
