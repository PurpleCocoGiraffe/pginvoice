import React, { useState, useEffect, useMemo, useRef, useCallback, useId } from "react";
import Papa from "papaparse";
import * as XLSX from "xlsx";
import {
  Upload, ChevronDown, ChevronLeft, ChevronRight, Download, Search,
  AlertTriangle, FileSpreadsheet, FileText, Printer, Users, Clock,
  RefreshCw, Wifi, WifiOff,
  Calendar, SlidersHorizontal,
} from "lucide-react";
import { idbGet, idbSet, PG_DATA_EVENT } from "./idbStore.js";
import { TYPE_LABELS_SHORT } from "./nameMatch.js";
import { fetchClickupFromSupabase, fetchSyncMeta, triggerManualSync, LIVE_SYNC_LABEL } from "./clickupSync.js";
import { fetchAccruedForReconciliation, ACCRUALS_LIVE_SYNC_LABEL } from "./accrualsSync.js";
import { SEED_CLIENTS as CAP_SEED_CLIENTS, SEED_PEOPLE, loadKey as loadCapKey } from "./capacityData.js";
import { loadMyRoster } from "./capacityStore.js";
import { folderClientPairsAllMonths } from "./folderAccess.js";
import { syncFolderClients, fetchClickupMonths } from "./folderAccessSync.js";
import { fetchClients as fetchPgClients, fetchClientEvents, applyDueClientEvents } from "./clientsSync.js";
import { ClientAvatar } from "./avatar.jsx";
import { useDismissable } from "./useDismissable.js";
import { fmt, esc, filenameSafe, timeAgo, isPackageLikeType } from "./format.js";
import { ExportItem } from "./ExportItem.jsx";
import { ClientRow } from "./ClientRow.jsx";
import { ClientDrawer } from "./ClientDrawer.jsx";
import { useExitTransition } from "./exitTransition.js";
import {
  parseTimeTextToMinutes, msToMinutes, parseHeaderToMonth, monthLabel, monthKey, prevMonthKeyStr,
  parseAccruedWorkbook, findHeader, SKIP_FOLDERS, parseStartTextMonth, dateKeyStr, parseClickupCsv,
} from "./parsers.js";
import { buildPrintHtml, printClientPdf, printLineItemPdf, printGroupSummaryPdf } from "./printTemplate.js";
import { buildClientPdfZip, planClientPdfs } from "./pdfZip.js";
import { CLICKUP_DB_KEY, ACCRUED_DB_KEY, CAP_CLIENTS_KEY, CAP_PEOPLE_KEY, PG_CLIENTS_KEY, PG_ACCRUALS_KEY, NAMEMAP_KEY, VIEWSTATE_KEY } from "./storageKeys.js";
import { filterClientList, searchMatchesInOtherTypes, hasWorkedHours, scopedCardLists } from "./clientListFilter.js";
import { sumCarry, lastMonthAccruedClients, isLifetimeBudgetType } from "./reconcile.js";
import {
  buildCapIndexes, buildPgIndexes, accruedNamesOf, buildFolderCanon, allRawFoldersOf, monthWorkedFn, buildWorkedByFolderMonth,
  buildInvoicingContext, buildClientsForMonth as buildClientsForMonthPure,
} from "./invoicingPipeline.js";
import { typeLabelShort } from "./clientTypeLabels.js";
import { buildSummaryText } from "./clientSummary.js";
import {
  fetchNameMatches, upsertNameMatch, deleteNameMatch, insertMissingNameMatches, isMissingTableError,
  parseLegacyNameMap, legacyMatchesToMigrate, applyNameMatch, withPendingMatches, CLEAR_MATCH,
} from "./nameMatchesSync.js";
import { runManualSync } from "./manualSync.js";
// A <label> wrapping a <select> only focuses it on click in most browsers -- opening
// the dropdown itself needs a second click directly on the control. Used as the
// onClick for every pill-style filter label so one click anywhere on the pill
// (icon, padding, chevron, not just the select's own text) opens the picker.
// showPicker() is the real native/system dropdown; falls back to a focus+click
// nudge on browsers that don't support it yet (still native, just one extra tick).
function openPillPicker(e) {
  const select = e.currentTarget.querySelector("select");
  if (!select || select.disabled || e.target === select) return;
  e.preventDefault();
  select.focus();
  if (typeof select.showPicker === "function") select.showPicker();
}

// ------------------------------ classification ------------------------------
// A row's type (ledger guess -> Clients module month type -> Capacity Planning demotion) is
// resolveClientType in reconcile.js.

const TYPE_LABELS = {
  all: "All Clients",
  package: "Clients on a Package",
  hourly: "Clients on Hourly rate",
  quoted: "Quoted Clients",
  map: "MAP Clients",
  digital: "Digital Package Clients",
  project: "Project Clients",
  strategy: "Strategy Clients",
  ad_hoc: "Ad hoc Clients",
  queensland: "Queensland Clients (prv)",
};

// isPackageLikeType now lives in ./format.js, shared with the print template.
// TYPE_LABELS_SHORT now lives in ./nameMatch.js, shared with ClientRow.jsx/ClientDrawer.jsx.

// computePrimaryNameByGroup (one "primary" row per Capacity Planning group, the rest nested
// under it) lives in clientListFilter.js next to the filter that depends on it.

// ================================ COMPONENT =================================
// `scope`: null for the admin tier (everything, exactly as before). For Invoicing scope
// "assigned" (permissions.js moduleScopeProps, memoized by Shell): { userNames } -- the
// user's exact ClickUp spellings; `directory` is Shell's parsed client directory. A scoped
// user's inputs come from pginvoice_client_directory() + the live ClickUp sync (never a
// manual upload or the shared IndexedDB cache), the reconciliation runs unchanged over them,
// and only then are the cards filtered to their own clients (scopeClientList) -- "compute
// over full inputs, filter at display". Writes, uploads, sync, name-match edits, the
// excluded-internal list and all-client exports are admin only.
export default function PGReconciliation({ onNavigateClients, scope = null, directory = null }) {
  const scoped = !!scope;
  // Cards are kept for clients the user logged time on, or (scope.viewNames, set per user in
  // Settings) one of the teammates whose client hours they may see -- figures still withheld.
  const scopeUserNames = useMemo(() => [...(scope?.userNames || []), ...(scope?.viewNames || [])], [scope]);
  const [clickup, setClickup] = useState(null);
  const [accrued, setAccrued] = useState(null);
  const [invoiceMonth, setInvoiceMonth] = useState("");
  const [dataMonthKey, setDataMonthKey] = useState("");
  const [priorMonthKey, setPriorMonthKey] = useState("");
  const [billableOnly, setBillableOnly] = useState(true);
  const [workedOnly, setWorkedOnly] = useState(false);
  const [nameMap, setNameMap] = useState({});
  const [search, setSearch] = useState("");
  const [drawerClientName, setDrawerClientName] = useState(null);
  const [copied, setCopied] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [pdfZipProgress, setPdfZipProgress] = useState(null); // null, or { done, total }
  const [clickupErr, setClickupErr] = useState(null);
  const [accruedErr, setAccruedErr] = useState(null);
  const [clientTypeFilter, setClientTypeFilter] = useState("package");
  const [consultantFilter, setConsultantFilter] = useState("");
  const [sortMode, setSortMode] = useState("risk");
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const clickupInput = useRef(null);
  const accruedInput = useRef(null);
  const saveTimer = useRef(null);
  const viewSaveTimer = useRef(null);
  const invoiceMonthAutoRef = useRef("");
  const justHydratedClickupRef = useRef(undefined);
  const justHydratedAccruedRef = useRef(undefined);
  const [hydrated, setHydrated] = useState(false);
  const [syncMeta, setSyncMeta] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [clickupSource, setClickupSource] = useState(null); // "supabase" | "manual"
  const manualOverrideRef = useRef(false);
  const [accruedSource, setAccruedSource] = useState(null); // "supabase" | "manual"
  const accruedManualOverrideRef = useRef(false);

  // Name-match overrides ("Match to accrued client…") are shared in pginvoice_name_matches
  // (nameMatchesSync.js) and feed the pipeline as `nameMap` for admins and scoped users alike.
  // Admin path loaded here (a scoped user's load joins the directory effect below, so their
  // cards never render before the overrides that shape them). confirmedNameMap = what the
  // table last confirmed, for rolling back a failed optimistic edit. nameMatchMode "legacy" =
  // the table doesn't exist yet (frontend ahead of the migration): keep today's per-browser
  // localStorage behaviour until it does.
  const confirmedNameMap = useRef({});
  const latestMatch = useRef(new Map()); // folder -> queued, unwritten value (accrued name or CLEAR_MATCH)
  const [nameMatchMode, setNameMatchMode] = useState("table");
  const [nameMatchErr, setNameMatchErr] = useState(null);
  useEffect(() => {
    if (scoped) return;
    let cancelled = false;
    (async () => {
      let db;
      try {
        db = await fetchNameMatches();
      } catch (e) {
        if (cancelled) return;
        if (isMissingTableError(e)) {
          setNameMatchMode("legacy");
          try { setNameMap(parseLegacyNameMap(window.localStorage.getItem(NAMEMAP_KEY))); } catch (e2) {}
        } else {
          console.error("Couldn't load name-match overrides:", e);
          setNameMatchErr(`Couldn't load the shared name matches: ${e?.message || e}. Matching uses automatic rules only until a reload.`);
        }
        return;
      }
      if (cancelled) return;
      confirmedNameMap.current = db;
      setNameMap(withPendingMatches(db, latestMatch.current));
      // One-time move of a legacy per-browser map into the table: only folders the table has
      // no row for (never overriding a shared row); the local key is cleared once that worked.
      let raw = null;
      try { raw = window.localStorage.getItem(NAMEMAP_KEY); } catch (e) {}
      if (raw == null) return;
      const rows = legacyMatchesToMigrate(parseLegacyNameMap(raw), db);
      try {
        await insertMissingNameMatches(rows);
        try { window.localStorage.removeItem(NAMEMAP_KEY); } catch (e) {}
        if (!rows.length || cancelled) return;
        const merged = await fetchNameMatches();
        if (cancelled) return;
        confirmedNameMap.current = merged;
        setNameMap(withPendingMatches(merged, latestMatch.current));
      } catch (e) {
        console.error("Couldn't move this browser's name matches into the shared table:", e);
      }
    })();
    return () => { cancelled = true; };
  }, [scoped]);

  // Capacity Planning's client list (Supabase-backed), read-only here — used only to
  // cross-reference a client's current "basis" (Package/Project/Quoted/MAP/Strategy/
  // Hourly/Ad hoc) so a client on a Marketing Action Plan shows up as its own "MAP"
  // type below instead of whatever Client Invoicing's own package/hourly heuristic
  // would otherwise guess. Reactive to the same PG_DATA_EVENT Capacity Planning
  // broadcasts on every edit, so a basis change there is reflected here live.
  const [capClients, setCapClients] = useState(CAP_SEED_CLIENTS);
  useEffect(() => {
    // Scoped: Capacity data is admin-only -- these rows come with the client directory (below).
    if (scoped) return;
    let cancelled = false;
    const load = () => loadCapKey(CAP_CLIENTS_KEY, CAP_SEED_CLIENTS).then((v) => { if (!cancelled) setCapClients(v || CAP_SEED_CLIENTS); });
    load();
    const onUpdate = (e) => { if (!e.detail || e.detail.key === CAP_CLIENTS_KEY) load(); };
    window.addEventListener(PG_DATA_EVENT, onUpdate);
    return () => { cancelled = true; window.removeEventListener(PG_DATA_EVENT, onUpdate); };
  }, [scoped]);

  // The Consultants module's roster (Supabase-backed), read-only here — used only to look
  // up a consultant's photo by their ClickUp username, so an avatar uploaded once in
  // Consultants shows up in the Consultant contributions list below without duplicating it.
  const [capPeople, setCapPeople] = useState(SEED_PEOPLE);
  useEffect(() => {
    let cancelled = false;
    // Scoped: only the user's own record (pginvoice_my_roster) -- other avatars show initials.
    if (scoped) {
      loadMyRoster().then(({ people }) => { if (!cancelled) setCapPeople(people); }, (e) => console.error("Couldn't load your roster record:", e));
      return () => { cancelled = true; };
    }
    const load = () => loadCapKey(CAP_PEOPLE_KEY, SEED_PEOPLE).then((v) => { if (!cancelled) setCapPeople(v || SEED_PEOPLE); });
    load();
    const onUpdate = (e) => { if (!e.detail || e.detail.key === CAP_PEOPLE_KEY) load(); };
    window.addEventListener(PG_DATA_EVENT, onUpdate);
    return () => { cancelled = true; window.removeEventListener(PG_DATA_EVENT, onUpdate); };
  }, [scoped]);
  // Group-level Capacity Planning lookups (dominant type, offboarded groups, group names,
  // exact folder -> row) -- see buildCapIndexes in invoicingPipeline.js.
  const capIndexes = useMemo(() => buildCapIndexes(capClients), [capClients]);

  // The Clients module's roster + scheduled type-change events (Supabase-backed) — the
  // authoritative source for "what type was this client actually on in a given month,"
  // including temporary transitions like a package client billing hourly for a couple of
  // months before reverting (e.g. GPEx, June-July 2026). Client Accruals already replays
  // this history correctly (see accrualsSync.js's recomputeAccruals); Client Invoicing's
  // own ledger guess (resolveClientType) only ever guessed from whatever accrued workbook happened
  // to be uploaded, with no month- or history-awareness, so a scheduled transition never
  // showed up here. Cross-referenced by ClickUp folder name below so each client card's
  // type reflects whatever was actually in effect for the month currently in view.
  const [pgClients, setPgClients] = useState([]);
  const [pgClientEvents, setPgClientEvents] = useState([]);
  useEffect(() => {
    if (scoped) return; // a scoped user's clients/events come from the directory (below)
    let cancelled = false;
    const load = async () => {
      try { await applyDueClientEvents(); } catch (e) { /* best-effort */ }
      const [profiles, events] = await Promise.all([fetchPgClients(), fetchClientEvents()]);
      if (!cancelled) { setPgClients(profiles); setPgClientEvents(events); }
    };
    load();
    const onUpdate = (e) => { if (!e.detail || e.detail.key === PG_CLIENTS_KEY) load(); };
    window.addEventListener(PG_DATA_EVENT, onUpdate);
    return () => { cancelled = true; window.removeEventListener(PG_DATA_EVENT, onUpdate); };
  }, [scoped]);

  // Scoped view: every input from pginvoice_client_directory() (all clients, applied events,
  // cost centres and ledger rows -- the user's own RLS reads would cover only their clients,
  // which changes folder matching) plus the live ClickUp sync. Shell.jsx owns the directory
  // fetch and the nameMatch.js cost-centre singleton, and hands the parsed directory down as
  // `directory` ({ status, inputs, message }) only AFTER applying its cost centres -- so the
  // task-prefix split that runs when the entries are fetched below already sees them.
  // "unavailable" = the RPC isn't deployed yet (frontend ahead of the migration): say so
  // rather than show a reconciliation over partial inputs.
  const [scopedLoad, setScopedLoad] = useState(scoped ? { status: "loading" } : null);
  const scopedDir = useMemo(() => {
    if (!scoped) return null;
    const inputs = directory?.status === "ready" ? directory.inputs : null;
    return { assignedClients: inputs?.assignedClients || new Set(), redactedClients: inputs?.redactedClients || new Set() };
  }, [scoped, directory]);
  useEffect(() => {
    if (!scoped) return;
    if (!directory || directory.status !== "ready") {
      setScopedLoad(directory?.status === "unavailable" ? { status: "unavailable" }
        : directory?.status === "error" ? { status: "error", message: directory.message }
        : { status: "loading" });
      return;
    }
    let cancelled = false;
    const dir = directory.inputs;
    setPgClients(dir.pgClients);
    setPgClientEvents(dir.pgClientEvents);
    setAccrued(dir.accrued);
    setAccruedSource("supabase");
    // Capacity rows ride along with the directory (20261022_capacity_admin_only.sql). An older
    // directory without them: the table is still readable then, so read it as before.
    if (dir.capClients) setCapClients(dir.capClients);
    else loadCapKey(CAP_CLIENTS_KEY, CAP_SEED_CLIENTS).then((v) => { if (!cancelled) setCapClients(v || CAP_SEED_CLIENTS); }, (e) => console.error("Couldn't load Capacity clients:", e));
    fetchSyncMeta().then((m) => { if (!cancelled) setSyncMeta(m); }).catch(() => {});
    // The shared name-match overrides are pipeline inputs too (same rows the admin uses).
    // The months the sync covers ride along: this user's rows are only their own and their
    // clients' folders, so "a month with rows" isn't the same as "a month with data".
    Promise.all([fetchNameMatches(), fetchClickupFromSupabase(), fetchClickupMonths()]).then(([matches, live, coveredMonths]) => {
      if (cancelled) return;
      setNameMap(matches);
      setClickup(live && coveredMonths ? { ...live, coveredMonths } : live);
      setClickupSource("supabase");
      setScopedLoad({ status: "ready" });
    }, (e) => {
      if (cancelled) return;
      console.error("Client Invoicing scoped load failed:", e);
      setScopedLoad(isMissingTableError(e) ? { status: "unavailable" } : { status: "error", message: e?.message || String(e) });
    });
    return () => { cancelled = true; };
  }, [scoped, directory]);
  // Name list, exact ClickUp-folder -> profile and name -> profile lookups (see buildPgIndexes).
  const pgIndexes = useMemo(() => buildPgIndexes(pgClients), [pgClients]);

  // Restore the uploaded data and filters from a previous session. The parsed CSV can run
  // several MB as JSON, too close to localStorage's shared per-origin quota to risk — so the
  // two large datasets live in IndexedDB, and just the small filter/view settings use
  // localStorage. Both setClickup/setAccrued and the filter setters land in the same commit,
  // so the auto-select effects below (which only override an *invalid* selection) see the
  // restored values already in place and leave them alone.
  useEffect(() => {
    (async () => {
      // Scoped: never the shared IndexedDB cache (it may hold an upload) -- only view state.
      const [savedClickup, savedAccrued] = scoped ? [null, null] : await Promise.all([idbGet(CLICKUP_DB_KEY), idbGet(ACCRUED_DB_KEY)]);
      if (savedClickup) {
        setClickup(savedClickup);
        justHydratedClickupRef.current = savedClickup;
        // IndexedDB caches whatever's in `clickup` state regardless of its origin --
        // both a manual upload AND a successful live sync end up here (see the
        // idbSet(CLICKUP_DB_KEY, clickup) effect below). The cache is ONLY ever a fast
        // first-paint placeholder while the real live fetch below resolves -- it must
        // never set manualOverrideRef itself, or it silently breaks the exact promise
        // the sync-status tooltip makes ("overrides live sync until the next reload"):
        // setting the ref here from a merely-stale cached fileName meant that once ANY
        // manual file was ever uploaded (even in some previous session ages ago) and
        // its data got cached, EVERY future reload kept re-marking it manual and
        // PERMANENTLY blocking live sync from ever running again for that browser --
        // not "until the next reload" at all. manualOverrideRef is now only ever set by
        // an actual upload action taken THIS session (see handleClickup below); the
        // label shown here is purely informational about what's on screen right now
        // while the live fetch is in flight.
        setClickupSource(savedClickup.fileName !== LIVE_SYNC_LABEL ? "manual" : "supabase");
      }
      if (savedAccrued) {
        setAccrued(savedAccrued);
        justHydratedAccruedRef.current = savedAccrued;
        // Same fix as the ClickUp cache above -- see that comment for the full story.
        // This exact bug is what left Client Invoicing showing a client's package
        // hours from a long-stale manually uploaded accrued sheet indefinitely, with
        // every direct database correction (and every later live sync) silently
        // ignored on every reload, no matter how many times the page was refreshed.
        setAccruedSource(savedAccrued.fileName !== ACCRUALS_LIVE_SYNC_LABEL ? "manual" : "supabase");
      }
      try {
        const raw = window.localStorage.getItem(VIEWSTATE_KEY);
        if (raw) {
          const v = JSON.parse(raw);
          if (v.invoiceMonth != null) { setInvoiceMonth(v.invoiceMonth); invoiceMonthAutoRef.current = v.invoiceMonth; }
          if (v.dataMonthKey != null) setDataMonthKey(v.dataMonthKey);
          if (v.priorMonthKey != null) setPriorMonthKey(v.priorMonthKey);
          if (v.billableOnly != null) setBillableOnly(v.billableOnly);
          if (v.workedOnly != null) setWorkedOnly(v.workedOnly);
          if (v.clientTypeFilter != null) setClientTypeFilter(v.clientTypeFilter);
          if (v.consultantFilter != null) setConsultantFilter(v.consultantFilter);
          if (v.sortMode != null) setSortMode(v.sortMode);
          if (v.search != null) setSearch(v.search);
        }
      } catch (e) { /* ignore */ }
      setHydrated(true);
      if (scoped) return; // the directory effect above loads a scoped user's data

      // Live ClickUp data, kept fresh by a Supabase-scheduled sync (see
      // clickupSync.js) — this is what makes the app auto-populate on every
      // reload, without waiting for a manual upload. A manual upload later in
      // this same session still wins until the next reload (see handleClickup
      // and handleManualSync below), guarded by manualOverrideRef so a slow
      // network response can't clobber a file the user just chose.
      fetchSyncMeta().then(setSyncMeta).catch(() => {});
      fetchClickupFromSupabase().then((live) => {
        if (!live || manualOverrideRef.current) return;
        setClickup(live);
        setClickupSource("supabase");
      }).catch((e) => console.error("Supabase ClickUp fetch failed:", e));

      // Accrual balances kept current in pginvoice_accruals by the Client Accruals
      // module's recomputeAccruals() -- fetching them here means a new device/browser
      // has real accrual data immediately, no manual sheet upload required. A manual
      // upload later in this session still wins (accruedManualOverrideRef), same
      // pattern as ClickUp's live sync above.
      refetchAccrued();
    })();
  }, []);

  // Client Accruals stays mounted for the whole session too (see Shell.jsx), so a
  // recompute it runs -- including one fixing figures that were wrong because of a
  // sync outage -- never reached this module's own one-time mount fetch above, no
  // matter how long the tab stayed open or how many times this page was revisited.
  // pgClients/capClients already listen for this same event for exactly this reason;
  // accrued data was the one live Supabase source in this file that didn't.
  const refetchAccrued = useCallback(() => {
    fetchAccruedForReconciliation().then((live) => {
      if (!live || accruedManualOverrideRef.current) return;
      setAccrued(live);
      setAccruedSource("supabase");
    }).catch((e) => console.error("Supabase accruals fetch failed:", e));
  }, []);
  useEffect(() => {
    // Scoped: the RLS-scoped ledger read would replace the directory's full one.
    if (scoped) return;
    const onUpdate = (e) => { if (!e.detail || e.detail.key === PG_ACCRUALS_KEY) refetchAccrued(); };
    window.addEventListener(PG_DATA_EVENT, onUpdate);
    return () => window.removeEventListener(PG_DATA_EVENT, onUpdate);
  }, [refetchAccrued, scoped]);

  const handleManualSync = async () => {
    setSyncing(true);
    manualOverrideRef.current = false; // an explicit "Sync now" click means: give me live data
    try {
      // Reloads even when one month's sync failed (the other may have changed the data).
      const { live, meta, error } = await runManualSync({ trigger: triggerManualSync, fetchLive: fetchClickupFromSupabase, fetchMeta: fetchSyncMeta });
      if (live) { setClickup(live); setClickupSource("supabase"); }
      if (meta) setSyncMeta(meta);
      setClickupErr(error ? "Sync failed: " + (error.message ? error.message : String(error)) : null);
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    // Scoped: never written to the shared cache other modules read (e.g. Reporting).
    if (!hydrated || scoped) return;
    // skip the one redundant write-back right after hydration set this to the exact object
    // we just read out of IndexedDB — no need to round-trip several MB back in immediately
    if (clickup === justHydratedClickupRef.current) { justHydratedClickupRef.current = undefined; return; }
    idbSet(CLICKUP_DB_KEY, clickup);
  }, [clickup, hydrated, scoped]);
  useEffect(() => {
    if (!hydrated || scoped) return;
    if (accrued === justHydratedAccruedRef.current) { justHydratedAccruedRef.current = undefined; return; }
    idbSet(ACCRUED_DB_KEY, accrued);
  }, [accrued, hydrated, scoped]);
  // Drop pending debounced saves on unmount: Shell unmounts every module before wiping a
  // previous user's cache (cacheOwner.js), and a late write would put their data back.
  useEffect(() => () => { clearTimeout(viewSaveTimer.current); clearTimeout(saveTimer.current); }, []);
  useEffect(() => {
    if (!hydrated) return;
    if (viewSaveTimer.current) clearTimeout(viewSaveTimer.current);
    const snapshot = { invoiceMonth, dataMonthKey, priorMonthKey, billableOnly, workedOnly, clientTypeFilter, consultantFilter, sortMode, search };
    viewSaveTimer.current = setTimeout(() => {
      try { window.localStorage.setItem(VIEWSTATE_KEY, JSON.stringify(snapshot)); } catch (e) {}
    }, 400);
  }, [hydrated, invoiceMonth, dataMonthKey, priorMonthKey, billableOnly, workedOnly, clientTypeFilter, consultantFilter, sortMode, search]);

  useEffect(() => {
    if (!accrued) return;
    if (priorMonthKey && accrued.balanceCols.find((c) => monthKey(c.year, c.month) === priorMonthKey)) return;
    const last = accrued.balanceCols[accrued.balanceCols.length - 1];
    if (last) setPriorMonthKey(monthKey(last.year, last.month));
  }, [accrued]); // eslint-disable-line

  // when a new ClickUp export loads, default the reporting period to the most recent month
  // it contains (or "" — no filter — for older exports with no Start Text column to detect
  // months from at all) — but leave a still-valid selection alone, since that's exactly what
  // lets a restored session (see hydration effect above) keep its previously-chosen period.
  useEffect(() => {
    if (!clickup) { setDataMonthKey(""); return; }
    if (dataMonthKey && availableMonths.some((m) => m.key === dataMonthKey)) return;
    setDataMonthKey(availableMonths.length ? availableMonths[availableMonths.length - 1].key : "");
  }, [clickup]); // eslint-disable-line

  // Whenever the reporting period changes, chain "prior balance from" to the month
  // right before it — this is what makes reconciling an older month in a multi-month
  // export line up with the right historical balance instead of always the latest.
  // Chains there even when the accrued sheet doesn't have that column yet (rather than
  // silently falling back to whatever the last available column happens to be, which
  // would understate the real carry-in by a month or more); buildClientsForMonth
  // estimates the missing balance from ClickUp hours in that case, and the dropdown
  // below shows it as an "(estimated)" option so it's never mistaken for sheet data.
  useEffect(() => {
    if (!accrued || !dataMonthKey) return;
    setPriorMonthKey(prevMonthKeyStr(dataMonthKey));
  }, [dataMonthKey, accrued]); // eslint-disable-line

  // pre-fill the (still freely editable) invoice-month label from the detected period,
  // without clobbering anything the user typed themselves
  useEffect(() => {
    if (!dataMonthKey) return;
    const label = availableMonths.find((m) => m.key === dataMonthKey)?.label;
    if (!label) return;
    if (!invoiceMonth || invoiceMonth === invoiceMonthAutoRef.current) {
      setInvoiceMonth(label);
      invoiceMonthAutoRef.current = label;
    }
  }, [dataMonthKey]); // eslint-disable-line

  // Admin edit (scoped users get no matcher). Optimistic: the map changes at once; the write
  // is debounced per folder (400 ms, so flicking through the select writes only the final
  // choice) and a failure rolls that folder back to what the table last confirmed.
  const matchTimers = useRef(new Map());
  const writeMatch = useCallback(async (folder) => {
    matchTimers.current.delete(folder);
    const value = latestMatch.current.get(folder);
    latestMatch.current.delete(folder);
    try {
      if (value === CLEAR_MATCH) await deleteNameMatch(folder);
      else await upsertNameMatch(folder, value);
      confirmedNameMap.current = applyNameMatch(confirmedNameMap.current, folder, value);
      setNameMatchErr(null);
    } catch (e) {
      console.error("Couldn't save the name match:", e);
      // Roll back unless a newer edit for this folder is already queued.
      if (!latestMatch.current.has(folder)) {
        setNameMap((prev) => applyNameMatch(prev, folder, confirmedNameMap.current[folder] ?? CLEAR_MATCH));
      }
      setNameMatchErr(`Couldn't save the match for "${folder}": ${e?.message || e}. It has been undone.`);
    }
  }, []);
  // Leaving the page (sign-out / role change) writes anything still queued rather than drop it.
  useEffect(() => () => {
    for (const [folder, t] of matchTimers.current) { clearTimeout(t); writeMatch(folder); }
  }, [writeMatch]);

  const setManualMatch = (clickupName, accruedName) => {
    const value = accruedName === CLEAR_MATCH ? CLEAR_MATCH : accruedName;
    setNameMap((prev) => applyNameMatch(prev, clickupName, value));
    if (nameMatchMode === "legacy") {
      // Table not deployed yet: today's per-browser behaviour.
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        setNameMap((cur) => { try { window.localStorage.setItem(NAMEMAP_KEY, JSON.stringify(cur)); } catch (e) {} return cur; });
      }, 400);
      return;
    }
    latestMatch.current.set(clickupName, value);
    clearTimeout(matchTimers.current.get(clickupName));
    matchTimers.current.set(clickupName, setTimeout(() => writeMatch(clickupName), 400));
  };

  const handleClickup = (file) => {
    if (!file) return;
    setClickupErr(null);
    setDataMonthKey(""); // force fresh period auto-detection for this new file, rather than
                          // keeping whatever was selected for the previous one
    manualOverrideRef.current = true; // wins over live sync until the next reload
    setClickupSource("manual");
    parseClickupCsv(file,
      (r) => setClickup({ ...r, fileName: file.name, uploadedAt: Date.now() }),
      (msg) => { setClickupErr(msg); setClickup(null); });
  };
  const handleAccrued = (file) => {
    if (!file) return;
    setAccruedErr(null);
    accruedManualOverrideRef.current = true; // wins over live-synced accruals until the next reload
    const isXlsx = /\.xls[mx]?$/i.test(file.name);
    if (isXlsx) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try { setAccrued({ ...parseAccruedWorkbook(e.target.result), fileName: file.name }); setAccruedSource("manual"); }
        catch (err) { setAccruedErr("Couldn't read the accrued file: " + err.message); }
      };
      reader.onerror = () => setAccruedErr("Couldn't read the file.");
      reader.readAsArrayBuffer(file);
    } else {
      Papa.parse(file, {
        header: false, skipEmptyLines: "greedy",
        complete: (result) => {
          try {
            const ws = XLSX.utils.aoa_to_sheet(result.data);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "Accrued Hours");
            const out = XLSX.write(wb, { type: "array", bookType: "xlsx" });
            setAccrued({ ...parseAccruedWorkbook(out), fileName: file.name });
            setAccruedSource("manual");
          } catch (err) { setAccruedErr("Couldn't read the accrued CSV: " + err.message); }
        },
        error: (e) => setAccruedErr("Couldn't read the file: " + e.message),
      });
    }
  };

  const accruedNames = useMemo(() => accruedNamesOf(accrued), [accrued]);

  // The folder canonicaliser, raw folder list, prior-month billable minutes and billable
  // minutes per folder per month -- see invoicingPipeline.js.
  const folderCanon = useMemo(() => buildFolderCanon(clickup, pgClients), [clickup, pgClients]);
  const allRawFolders = useMemo(() => allRawFoldersOf(clickup), [clickup]);
  const computeMonthWorked = useMemo(() => monthWorkedFn(clickup), [clickup]);
  const workedByFolderMonth = useMemo(() => buildWorkedByFolderMonth(clickup), [clickup]);

  // Full per-client reconciliation for (monthKey, priorKey) -- the pure pipeline in
  // invoicingPipeline.js, so the KPI trend row (previous month) and the last-month export
  // run the exact same logic. WITHOUT consultant filter (base data).
  // The context goes through buildInvoicingContext -- the same assembly invoicingScope.test.js
  // uses -- with App's separately memoized pieces passed in as `prebuilt`.
  const invoicingCtx = useMemo(() => buildInvoicingContext(
    { clickup, accrued, nameMap, billableOnly, pgClients, pgClientEvents, capClients },
    { accruedNames, folderCanon, allRawFolders, computeMonthWorked, workedByFolderMonth, capIndexes, pgIndexes },
  ), [clickup, accrued, nameMap, billableOnly, pgClients, pgClientEvents, capClients, accruedNames, folderCanon, allRawFolders, computeMonthWorked, workedByFolderMonth, capIndexes, pgIndexes]);
  const buildClientsForMonth = useCallback((monthKey, priorKey) => buildClientsForMonthPure(invoicingCtx, monthKey, priorKey), [invoicingCtx]);

  // Keeps pginvoice_folder_clients -- which folders' time each client's people may read --
  // in step with how this pipeline attributes folders (folderAccess.js), from an admin's
  // live load only (never a CSV upload). Walks every month once per data load, a moment
  // after it settles; the billable toggle doesn't change the pairs, so it reads the latest
  // context from a ref instead of re-running. Best-effort: a failure only logs.
  const invoicingCtxRef = useRef(invoicingCtx);
  invoicingCtxRef.current = invoicingCtx;
  const folderMapSig = useRef("");
  useEffect(() => {
    if (scoped || clickupSource !== "supabase" || !clickup || !pgClients.length) return undefined;
    const t = setTimeout(() => {
      let pairs;
      try { pairs = folderClientPairsAllMonths(invoicingCtxRef.current); } catch (e) { console.error("Couldn't build the folder access map:", e); return; }
      const sig = pairs.map((p) => `${p.folderKey}|${p.client}`).sort().join("\n");
      if (sig === folderMapSig.current) return;
      folderMapSig.current = sig;
      syncFolderClients(pairs).catch((e) => { folderMapSig.current = ""; console.error("Couldn't update the folder access map:", e); });
    }, 3000);
    return () => clearTimeout(t);
  }, [scoped, clickupSource, clickup, pgClients, pgClientEvents, accrued, nameMap, capClients]);

  // allClients: every card, exactly as an admin computes it. shownClients: the same, with
  // the figures withheld on any card built from a client a scoped user isn't assigned (see
  // withholdRedactedFigures) -- nested rows are read from this. clients: what's in view,
  // i.e. the scoped user's own cards (scopeClientList). For the admin tier all three are
  // the same list.
  const allClients = useMemo(() => buildClientsForMonth(dataMonthKey, priorMonthKey), [buildClientsForMonth, dataMonthKey, priorMonthKey]);
  // scopedCardLists (clientListFilter.js) is the one composition production and the parity
  // test share; scopedDir is null for the admin tier.
  const { shown: shownClients, inScope: clients, primary: primaryNameByGroup } = useMemo(
    () => scopedCardLists(allClients, scopedDir, scopeUserNames), [allClients, scopedDir, scopeUserNames]);

  // Same reconciliation, one month earlier — real, fully-computed numbers (not a
  // fabricated estimate), used only to power the "vs last month" KPI comparisons.
  // Shifts both the reporting month and the balance-lookup month back by one, mirroring
  // what the "prior balance from" auto-chain effect does when you step the month picker.
  const prevMonthDataKey = dataMonthKey ? prevMonthKeyStr(dataMonthKey) : "";
  // Data-driven, not tied to any specific month: the "Remaining Reset" column only appears
  // for a viewed month where at least one client carries a balance reset (the Aug 2026
  // macro-sheet re-baseline, or a write-off such as Coonawarra Oct 2026 -- see reset_note).
  const showResetCol = useMemo(() => clients.some((c) => c.resetValue != null), [clients]);
  // A scoped user's "vs last month" covers the same cards as this month (keepNames), not
  // whichever cards happened to carry their minutes last month.
  const prevAllClients = useMemo(
    () => (dataMonthKey ? buildClientsForMonth(prevMonthDataKey, prevMonthKeyStr(priorMonthKey || prevMonthDataKey)) : []),
    [buildClientsForMonth, dataMonthKey, prevMonthDataKey, priorMonthKey]
  );
  const keptNames = useMemo(() => (scopedDir ? new Set(clients.map((c) => c.name)) : null), [scopedDir, clients]);
  const { inScope: prevClients, primary: prevPrimaryNameByGroup } = useMemo(
    () => scopedCardLists(prevAllClients, scopedDir, scopeUserNames, { keepNames: keptNames }), [prevAllClients, scopedDir, scopeUserNames, keptNames]);

  // counts by type — "map" also counts c.isMap (Capacity Planning's overlay tag) on a client
  // that keeps its own type, matching the MAP filter in filterClientList; a month typed
  // "map" in the Clients module is counted once, by its type.
  const typeCounts = useMemo(() => {
    const counts = { all: clients.length, package: 0, hourly: 0, queensland: 0, quoted: 0, map: 0, digital: 0, project: 0, strategy: 0, ad_hoc: 0 };
    for (const c of clients) {
      counts[c.type] = (counts[c.type] || 0) + 1;
      if (c.isMap && c.type !== "map") counts.map++;
    }
    return counts;
  }, [clients]);

  // consultant list from clickup rows (across all clients, all types — same scope as `clients`)
  const consultants = useMemo(() => {
    if (!clickup) return [];
    // Scoped: everyone who logged time on the cards in view.
    if (scoped) return [...new Set(clients.flatMap((c) => [...c.userMinutes.keys()]).filter(Boolean))].sort();
    const set = new Set();
    for (const r of clickup.rows) {
      if (r.isInternal) continue;
      if (dataMonthKey && r.monthKey && r.monthKey !== dataMonthKey) continue;
      if (r.user) set.add(r.user);
    }
    return [...set].sort();
  }, [clickup, dataMonthKey, scoped, clients]);

  // distinct months detected in the export (from Start Text), for the data-period picker
  const availableMonths = useMemo(() => {
    if (!clickup) return [];
    const map = new Map();
    for (const r of clickup.rows) {
      if (!r.monthKey) continue;
      map.set(r.monthKey, r.monthLabel);
    }
    return [...map.entries()].map(([key, label]) => ({ key, label })).sort((a, b) => a.key.localeCompare(b.key));
  }, [clickup]);

  // folders excluded as internal/non-client (onboarding, WIP, etc. — NOT Purple Giraffe, which is
  // DMA's real consultant hours) — surfaced for transparency rather than silently dropped, since the
  // keyword rule can misfire on a client-named onboarding folder (see the billable-hours guide, §3.1).
  const excludedInternal = useMemo(() => {
    if (!clickup) return { total: 0, folders: [] };
    const byFolder = new Map();
    for (const r of clickup.rows) {
      if (!r.isInternal || r.nonClientSpace) continue; // Purple Giraffe's own spaces aren't listed at all
      if (clickup.hasBillable && billableOnly && !r.billable) continue;
      if (dataMonthKey && r.monthKey && r.monthKey !== dataMonthKey) continue;
      byFolder.set(r.folder, (byFolder.get(r.folder) || 0) + r.minutes);
    }
    const folders = [...byFolder.entries()].map(([folder, min]) => ({ folder, hours: min / 60 })).sort((a, b) => b.hours - a.hours);
    return { total: folders.reduce((a, f) => a + f.hours, 0), folders };
  }, [clickup, billableOnly, dataMonthKey]);

  // A client with more than one real ClickUp folder under the same Capacity Planning
  // group (e.g. Warrina Homes: the main Package folder plus a one-off Quoted sub-project
  // folder) previously showed as two unrelated-looking top-level cards, both titled the
  // same thing -- easy to mistake for a duplicate/broken entry. Pick one member per group
  // as the "primary" (the Package one, since that's the ongoing relationship; otherwise
  // whichever logged the most hours) so the other(s) can nest underneath it instead.
  // (primaryNameByGroup is computed over every card, above -- grouping must not depend on
  // which cards a scoped user can see.)
  // primary's folder name -> its sibling sub-project(s), computed against the FULL client
  // list (not the type-filtered one below) -- a sub-project's own type would otherwise make
  // it invisible whenever the view is scoped to its parent's type, which is exactly the
  // "where did the other Warrina Homes card go" confusion this is meant to fix.
  const siblingsByPrimaryName = useMemo(() => {
    const byGroup = new Map();
    shownClients.forEach((c) => { if (!c.capGroup) return; if (!byGroup.has(c.capGroup)) byGroup.set(c.capGroup, []); byGroup.get(c.capGroup).push(c); });
    const result = new Map();
    byGroup.forEach((members, group) => {
      const primaryName = primaryNameByGroup.get(group);
      if (!primaryName) return;
      result.set(primaryName, members.filter((m) => m.name !== primaryName));
    });
    return result;
  }, [shownClients, primaryNameByGroup]);
  // A second, independent source of sub-projects: folders nameMatch.js's
  // MULTI_FOLDER_CLIENTS rules explicitly exclude from a cost-centre client's accrual
  // (billed separately -- BAMSS Childcare, Apex Comms Website, ...), tagged directly onto
  // the row during the merge in buildClientsForMonth (costCentreParentAccName). Deliberately
  // NOT routed through capGroup/siblingsByPrimaryName above -- that grouping comes from
  // Capacity Planning's own, unrelated data and two client names this different from each
  // other (e.g. "BAMSS Childcare Security Services" vs "Brisbane Alarm Monitoring Security
  // Services") have no reason to already be grouped there.
  const costCentreSubProjectsByParentName = useMemo(() => {
    const m = new Map();
    shownClients.forEach((c) => {
      if (!c.costCentreParentAccName) return;
      if (!m.has(c.costCentreParentAccName)) m.set(c.costCentreParentAccName, []);
      m.get(c.costCentreParentAccName).push(c);
    });
    return m;
  }, [shownClients]);
  // Every "extra row nested under this one" a primary might have, from either source
  // (capGroup-based siblings and nameMatch.js-tagged sub-projects) -- one lookup so the
  // six places below that need "what's nested under this client" don't each have to
  // remember to check both maps and merge/dedupe them by hand.
  // Every nested row under `name`, whatever its hours this month.
  const allSiblingsUnfiltered = (name) => {
    const a = siblingsByPrimaryName.get(name) || [];
    const b = costCentreSubProjectsByParentName.get(name) || [];
    const seen = new Set(a.map((s) => s.name));
    return [...a, ...b.filter((s) => !seen.has(s.name))];
  };
  const allSiblingsFor = (name) => {
    const all = allSiblingsUnfiltered(name);
    // "Worked only" hides nested rows with no hours too, not just top-level ones.
    return workedOnly ? all.filter((s) => hasWorkedHours(s, consultantFilter)) : all;
  };

  function withConsultantFilter(c, consultant) {
    const tasksFiltered = consultant ? (c.tasksByUser.get(consultant) || new Map()) : c.tasksAll;
    const workedFiltered = consultant ? ((c.userMinutes.get(consultant) || 0) / 60) : c.worked;
    // narrow each task's contributor breakdown to the selected consultant too, when filtering
    const taskUsersFiltered = consultant
      ? new Map([...tasksFiltered.keys()].map((task) => [task, new Map([[consultant, tasksFiltered.get(task)]])]))
      : c.taskUsers;
    return { ...c, tasksFiltered, workedFiltered, taskUsersFiltered };
  }

  // filtered + sorted + consultant-scoped clients for display -- the non-primary
  // member of a multi-folder group is only ever shown nested under its primary
  // (see siblingsByPrimaryName above), never again as its own top-level card.
  const visible = useMemo(() => {
    let list = filterClientList(clients, { clientTypeFilter, consultantFilter, search, primaryNameByGroup, workedOnly });
    list = list.map((c) => withConsultantFilter(c, consultantFilter));
    // sort
    if (sortMode === "alpha") {
      list.sort((a, b) => (a.displayName || a.name).localeCompare(b.displayName || b.name));
    } else {
      // risk: package by |kpiPct| desc, others by worked desc
      list.sort((a, b) => {
        if (isPackageLikeType(clientTypeFilter)) return Math.abs(b.kpiPct ?? 0) - Math.abs(a.kpiPct ?? 0);
        return (b.workedFiltered ?? b.worked) - (a.workedFiltered ?? a.worked);
      });
    }
    return list;
  }, [clients, clientTypeFilter, consultantFilter, search, sortMode, primaryNameByGroup, workedOnly]);
  // Search matches hidden only by the type filter (see searchMatchesInOtherTypes).
  const otherTypeMatches = useMemo(
    () => searchMatchesInOtherTypes(clients, { clientTypeFilter, consultantFilter, search, primaryNameByGroup, workedOnly }),
    [clients, clientTypeFilter, consultantFilter, search, primaryNameByGroup, workedOnly]
  );

  // Same filter pipeline as `visible` above, applied to prevClients — real,
  // fully-computed prior-month numbers (not an estimate) so the KPI cards can show a
  // genuine "vs last month" comparison on an apples-to-apples basis with what's on
  // screen right now (same type/consultant/search filters).

  const prevMonthShortLabel = useMemo(() => {
    if (!prevMonthDataKey) return "";
    const [y, m] = prevMonthDataKey.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleString(undefined, { month: "short", year: "numeric" });
  }, [prevMonthDataKey]);

  // Flat lookup (visible clients + their nested sub-project siblings) so the drawer
  // can resolve whichever client name was clicked, regardless of nesting.
  const allDisplayable = useMemo(() => {
    const map = new Map();
    visible.forEach((c) => map.set(c.name, c));
    visible.forEach((c) => {
      const siblings = allSiblingsFor(c.name);
      if (siblings) siblings.forEach((s) => map.set(s.name, withConsultantFilter(s, consultantFilter)));
    });
    return map;
  }, [visible, siblingsByPrimaryName, costCentreSubProjectsByParentName, consultantFilter]);
  const drawerClient = drawerClientName ? allDisplayable.get(drawerClientName) : null;
  // Keeps the drawer in the DOM for its slide-out after it's closed (exitTransition.js).
  // Only the drawer itself and the list's dim use the held value -- everything the list
  // computes stays on the live drawerClient, so closing takes effect immediately.
  const [shownDrawerClient, drawerExiting] = useExitTransition(drawerClient);

  // The set of ClickUp folder names the KPI row/sparkline currently represent -- a
  // single client (plus its sub-project siblings) while its drawer is open, so the
  // header snapshot reads as "this client's numbers" instead of staying pinned to
  // the whole filtered list; otherwise every folder behind the currently filtered/
  // searched client list, so the snapshot tracks search/type/consultant filtering
  // the same way the row list below it already does.
  const kpiScopeFolders = useMemo(() => {
    if (drawerClient) {
      const names = new Set([drawerClient.name]);
      allSiblingsFor(drawerClient.name).forEach((s) => names.add(s.name));
      return names;
    }
    const names = new Set();
    visible.forEach((c) => {
      names.add(c.name);
      allSiblingsFor(c.name).forEach((s) => names.add(s.name));
    });
    return names;
  }, [drawerClient, visible, siblingsByPrimaryName, costCentreSubProjectsByParentName]);

  // KPI row scope: the selected client (+ siblings) while its drawer is open,
  // otherwise every currently filtered/searched client -- same idea as
  // kpiScopeFolders above, just as client objects rather than folder names.
  const statsScope = useMemo(() => {
    if (drawerClient) {
      const sibs = allSiblingsFor(drawerClient.name);
      return [drawerClient, ...sibs.map((s) => withConsultantFilter(s, consultantFilter))];
    }
    return visible;
  }, [drawerClient, visible, siblingsByPrimaryName, costCentreSubProjectsByParentName, consultantFilter]);

  const stats = useMemo(() => {
    const hrs = statsScope.reduce((a, c) => a + (c.workedFiltered ?? c.worked), 0);
    const over = statsScope.filter((c) => c.status === "over").length;
    const under = statsScope.filter((c) => c.status === "under").length;
    // "Carry-over / Accrued" KPI — total absolute prior-month balance across every
    // package-like client currently in view, whichever direction (credit carried in or
    // over-used), since both represent a balance still being carried forward. A row that
    // isn't package-like this month carries nothing (see sumCarry).
    const carry = sumCarry(statsScope);
    return { hrs, count: statsScope.length, over, under, carry };
  }, [statsScope]);

  const prevStats = useMemo(() => {
    let list;
    if (drawerClient) {
      // Siblings are judged by last month's hours here, not this month's (allSiblingsFor
      // would drop a sub-project worked last month but idle now), matching the
      // drawer-closed path, where filterClientList sees prevClients' own hours.
      const sibNames = new Set(allSiblingsUnfiltered(drawerClient.name).map((s) => s.name));
      list = prevClients.filter((c) => c.name === drawerClient.name
        || (sibNames.has(c.name) && (!workedOnly || hasWorkedHours(c, consultantFilter))));
    } else {
      list = filterClientList(prevClients, { clientTypeFilter, consultantFilter, search, primaryNameByGroup: prevPrimaryNameByGroup, workedOnly });
    }
    list = list.map((c) => withConsultantFilter(c, consultantFilter));
    const hrs = list.reduce((a, c) => a + (c.workedFiltered ?? c.worked), 0);
    const over = list.filter((c) => c.status === "over").length;
    const carry = sumCarry(list);
    // Only meaningful once the export actually has rows for that month — otherwise
    // "0 vs last month" would misleadingly read as a 100% drop rather than "no data".
    const available = !!(clickup && prevMonthDataKey && clickup.rows.some((r) => r.monthKey === prevMonthDataKey));
    return { hrs, count: list.length, over, carry, available };
  }, [drawerClient, prevClients, clientTypeFilter, consultantFilter, search, prevPrimaryNameByGroup, workedOnly, siblingsByPrimaryName, costCentreSubProjectsByParentName, clickup, prevMonthDataKey]);

  // Trailing up-to-6-month hours trend for the "Total billable hours" sparkline —
  // scoped to kpiScopeFolders above, so it tracks the same client(s) the KPI cards
  // currently represent (search/type/consultant filters, or a single selected client).
  const hoursTrend = useMemo(() => {
    if (!clickup) return [];
    const byMonth = new Map();
    for (const r of clickup.rows) {
      if (clickup.hasBillable && billableOnly && !r.billable) continue;
      if (r.isInternal) continue;
      if (consultantFilter && r.user !== consultantFilter) continue;
      if (!kpiScopeFolders.has(folderCanon.canon(r.folder))) continue;
      if (!r.monthKey) continue;
      byMonth.set(r.monthKey, (byMonth.get(r.monthKey) || 0) + r.minutes);
    }
    const keys = [...byMonth.keys()].sort();
    const upto = dataMonthKey ? keys.filter((k) => k <= dataMonthKey) : keys;
    return upto.slice(-6).map((k) => byMonth.get(k) / 60);
  }, [clickup, billableOnly, consultantFilter, dataMonthKey, kpiScopeFolders, folderCanon]);
  // Seeded zero-hour rows don't "take" a ledger name -- otherwise the real folder for that
  // client could never be matched to it by hand (see seedBlockedBy in reconcile.js).
  const usedAccruedNames = useMemo(() => new Set(clients.filter((x) => x.matched && !x.seeded).map((x) => x.accruedClient.name)), [clients]);

  // Only meaningful when the reporting period IS the current real-world month — a mid-month
  // check on a still-open month, e.g. "accrued sheet stops at June, it's July 17th, how's the
  // team tracking against package so far this month". A closed historical month has no "pace".
  const monthProgress = useMemo(() => {
    if (!dataMonthKey) return null;
    const [y, m] = dataMonthKey.split("-").map(Number); // m is 1-12
    const now = new Date();
    if (now.getFullYear() !== y || now.getMonth() + 1 !== m) return null;
    const totalDays = new Date(y, m, 0).getDate();
    const dayOfMonth = now.getDate();
    return { dayOfMonth, totalDays, pct: (dayOfMonth / totalDays) * 100 };
  }, [dataMonthKey]);

  // ------------------------------- exports ----------------------------------
  const priorMonthPretty = useMemo(() => {
    if (!priorMonthKey || !accrued) return "";
    const bc = accrued.balanceCols.find((c) => monthKey(c.year, c.month) === priorMonthKey);
    if (bc) return bc.label;
    // Not in the sheet yet — still show a readable month name rather than blank
    // (the value itself is the ClickUp-estimated fallback, flagged separately).
    const [py, pm] = priorMonthKey.split("-").map(Number);
    return monthLabel(py, pm - 1);
  }, [priorMonthKey, accrued]);
  const fileMonthTag = (invoiceMonth || new Date().toLocaleString(undefined, { month: "short", year: "numeric" }))
    .replace(/[^a-z0-9]+/gi, "-").toLowerCase();

  const download = (blob, filename) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 200);
  };
  const buildSummaryRows = () => {
    // For a client whose month carries a macro-sheet reset, the export's Remaining / New
    // balance ARE the reset (the agreed official figure); our own computed Remaining is kept
    // alongside in "System computed remaining (h)" -- a column that only exists for a month
    // that actually has resets.
    return clients.map((c) => {
      // Carry only exists for a package-like row (an hourly row has no package balance).
      // (A wrap-up month of an offboarded client also carries its owed balance.)
      const prior = isPackageLikeType(c.type) || c.status === "wrap_up" ? c.priorBalance : null;
      return {
        "Client (ClickUp)": c.name,
        "Client type": typeLabelShort(c.type),
        "Matched to (Accrued)": c.accruedClient?.name ?? "",
        "Match confidence": c.matchInfo ? `${Math.round(c.matchInfo.confidence * 100)}% (${c.matchInfo.method})` : "unmatched",
        "Package (h/month)": c.pkg ?? "",
        "Prior balance (signed)": prior ?? "",
        "Carried in (h)": prior != null && prior < 0 ? Math.abs(prior) : "",
        "Over used prior (h)": prior != null && prior > 0 ? prior : "",
        "Worked this month (h)": Math.round(c.worked * 100) / 100,
        // What the balance figures are computed from -- always billable, whatever the toggle.
        "Billable worked (h)": Math.round(c.billableWorked * 100) / 100,
        "Remaining (h)": c.remainingShown != null ? Math.round(c.remainingShown * 100) / 100 : "",
        ...(showResetCol ? {
          "Balance reset": c.resetValue != null ? (c.resetNote || "Yes") : "",
          "System computed remaining (h)": c.resetValue != null && c.remaining != null ? Math.round(c.remaining * 100) / 100 : "",
        } : {}),
        // Package -> hourly settlement (settleHourly): the package balance settled on this
        // hourly invoice, and the hours to bill after it.
        "Package balance settled (h)": c.hourlySettlement ? c.hourlySettlement.applied : "",
        "Hours to invoice (h)": c.hourlySettlement ? c.hourlySettlement.hoursToInvoice : "",
        // Carry hold (holdHourly): the package balance waiting for a later settle month.
        "Package balance held (h)": c.hourlySettlement?.held ? c.hourlySettlement.prior : "",
        "New balance (signed)": c.balanceForward != null ? Math.round(c.balanceForward * 100) / 100 : "",
        "KPI variance (%)": c.kpiPct != null ? Math.round(c.kpiPct * 10) / 10 : "",
        "Status": { over: "OVER (+10%)", under: "UNDER (−10%)", ok: "on track", on_hold: "on hold (accrual paused)", "no-pkg": "no package", fixed_price: "fixed price", wrap_up: "wrap-up (owed hours drawn down)" }[c.status],
        // Quoted/MAP have no monthly package/remaining figure (the columns above stay blank
        // for them) -- their own fixed-budget-vs-lifetime-worked figures get their own
        // columns instead of being squeezed into fields that mean something different.
        // A MAP's budget lands in these same columns ("Client type" says which).
        "Quoted amount (h)": isLifetimeBudgetType(c.type) ? (c.quotedAmount ?? "") : "",
        "Total worked on this quote (h)": isLifetimeBudgetType(c.type) ? Math.round((c.lifetimeWorked ?? 0) * 100) / 100 : "",
        "Quoted remaining (h)": isLifetimeBudgetType(c.type) && c.quotedRemaining != null ? Math.round(c.quotedRemaining * 100) / 100 : "",
        "Fixed fee (AUD)": c.fixedFee ? c.fixedFee.fee : "",
        "Effective rate (AUD/h)": c.fixedFee?.effectiveRate != null ? Math.round(c.fixedFee.effectiveRate * 100) / 100 : "",
        "Consultants": [...c.userMinutes.entries()].map(([u, m]) => `${u || "Unknown"} (${fmt(m / 60)}h)`).join("; "),
      };
    });
  };
  const buildPendingRows = () =>
    clients
      .filter((c) => isPackageLikeType(c.type) && (c.status === "over" || c.status === "under"))
      .sort((a, b) => Math.abs(b.newBalance) - Math.abs(a.newBalance))
      .map((c) => ({
        "Client": c.accruedClient?.name ?? c.name,
        "Package (h/month)": c.pkg,
        "Prior month balance": Math.round((c.priorBalance ?? 0) * 100) / 100,
        "Worked this month (h)": Math.round(c.billableWorked * 100) / 100,
        "New balance (h)": Math.round(c.balanceForward * 100) / 100,
        "Direction": c.balanceForward > 0 ? "OVER-SERVED (owe next month)" : "UNDER-SERVED (client credit)",
        // Next month starts from the carry-out, i.e. this month's macro-sheet reset if it has one.
        "Available next month (h)": Math.round((c.pkg - c.balanceForward) * 100) / 100,
        "KPI variance (%)": Math.round(c.kpiPct * 10) / 10,
      }));
  // Ready-to-merge accrued-hours export for the real last calendar month (not
  // whatever reporting period happens to be selected) — e.g. if it's August
  // right now, this always exports July's closing balances. Uses the same
  // buildClientsForMonth pipeline as everything else, so a client whose July
  // balance the sheet doesn't have yet gets the same ClickUp-estimated
  // fallback the rest of the app uses, clearly labelled as such.
  const buildLastMonthAccruedRows = () => {
    const now = new Date();
    const thisRealMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const lastMonthKey = prevMonthKeyStr(thisRealMonthKey);
    const priorToLast = prevMonthKeyStr(lastMonthKey);
    const [ly, lm] = lastMonthKey.split("-").map(Number);
    const colLabel = monthLabel(ly, lm - 1);
    const list = lastMonthAccruedClients(buildClientsForMonth(lastMonthKey, priorToLast));
    return {
      rows: list.map((c) => ({
        "Client": c.displayName,
        "Agreed h.p.m": c.pkg,
        // The carry-out (macro-sheet reset when the month has one), not our computed
        // balance -- merging the computed figure back into the master sheet would undo
        // the reset.
        [colLabel]: c.balanceForward != null ? Math.round(c.balanceForward * 100) / 100 : "",
        "Estimated (no sheet data for this month yet)": c.priorBalanceEstimated ? "Yes" : "",
        "Balance reset": c.resetValue != null ? (c.resetNote || "Yes") : "",
      })),
      lastMonthKey, colLabel,
    };
  };
  const exportLastMonthAccrued = () => {
    setExportOpen(false);
    const { rows, lastMonthKey, colLabel } = buildLastMonthAccruedRows();
    exportXlsx(rows, `PG-accrued-${lastMonthKey}.xlsx`, colLabel);
  };

  const exportCsv = (rows, filename) => {
    if (rows.length === 0) { download(new Blob(["No records"], { type: "text/csv" }), filename); return; }
    download(new Blob([Papa.unparse(rows)], { type: "text/csv;charset=utf-8" }), filename);
  };
  const exportXlsx = (rows, filename, sheetName) => {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
  };
  const doExport = (kind, format) => {
    setExportOpen(false);
    const rows = kind === "pending" ? buildPendingRows() : buildSummaryRows();
    const stem = kind === "pending" ? `PG-pending-hours-${fileMonthTag}` : `PG-monthly-summary-${fileMonthTag}`;
    if (format === "csv") exportCsv(rows, `${stem}.csv`);
    else exportXlsx(rows, `${stem}.xlsx`, kind === "pending" ? "Pending" : "Summary");
  };

  // -------------------- per-client copy summary & PDF -----------------------
  // Copy summary and PDF always use the whole client's (consultant-unfiltered) tasks and
  // hours -- see unfilteredForExport in reconcile.js.
  const summaryText = (c) => buildSummaryText(c, { invoiceMonth, priorMonthPretty });
  const copySummary = async (c) => {
    try { await navigator.clipboard.writeText(summaryText(c)); setCopied(c.name); setTimeout(() => setCopied(null), 1500); }
    catch (e) {}
  };
  const downloadPdf = (c) => {
    const monthText = invoiceMonth || new Date().toLocaleString(undefined, { month: "long", year: "numeric" });
    printClientPdf(c, monthText, priorMonthPretty);
  };
  // Export menu "Generate PDF": every client's own PDF for the month, zipped. (It used to
  // print only the open drawer's client, but an open drawer covers the Export menu, so the
  // item was permanently disabled.)
  const downloadAllPdfsZip = async () => {
    setExportOpen(false);
    if (pdfZipProgress || clients.length === 0) return;
    const monthText = invoiceMonth || new Date().toLocaleString(undefined, { month: "long", year: "numeric" });
    // Every top-level row (whatever the list's filters), each nested row in a folder under it.
    const tops = filterClientList(clients, { clientTypeFilter: "all", consultantFilter: "", search: "", primaryNameByGroup, workedOnly: false });
    const entries = planClientPdfs(tops, allSiblingsUnfiltered, monthText);
    setPdfZipProgress({ done: 0, total: entries.length });
    try {
      const { blob, failed } = await buildClientPdfZip(entries, {
        monthText, priorMonthText: priorMonthPretty,
        onProgress: (done, total) => setPdfZipProgress({ done, total }),
      });
      download(blob, `PG-client-pdfs-${fileMonthTag}.zip`);
      if (failed.length) window.alert(`The ZIP was downloaded, but these PDFs could not be generated:\n${failed.join("\n")}`);
    } catch (e) {
      console.error(e);
      window.alert(`Could not generate the PDFs: ${e?.message || e}`);
    } finally {
      setPdfZipProgress(null);
    }
  };
  // Summary-only PDF for a client with sub-projects and/or a cost-centre roll-up: the
  // parent's (with its cost-centre hours, e.g. Majestic Plumbing + Commercial Leak Tech) and
  // each nested sub-project's own figures, no task line items. Quoted sub-projects are left
  // out (Kelly, Nov 2026: e.g. Majestic Plumbing's Quoted Web Project is billed separately
  // and doesn't belong in this summary). Uses every other nested row, not just the "worked
  // only" ones.
  const summarySubProjects = (c) => allSiblingsUnfiltered(c.name).filter((s) => s.type !== "quoted");
  const hasGroup = (c) => !!c && (!!c.costCentre || summarySubProjects(c).length > 0);
  const exportGroupSummary = (c) => {
    const monthText = invoiceMonth || new Date().toLocaleString(undefined, { month: "long", year: "numeric" });
    printGroupSummaryPdf(c, summarySubProjects(c), monthText, priorMonthPretty);
  };
  const downloadLineItemPdf = (c, lineItem) => {
    const monthText = invoiceMonth || new Date().toLocaleString(undefined, { month: "long", year: "numeric" });
    printLineItemPdf(c, lineItem, monthText, consultantFilter);
  };

  // ------------------------------- render -----------------------------------
  const ready = clickup && accrued;

  return (
    <div className={"pg-app pg-app--invoicing" + (shownDrawerClient ? " pg-app--drawer-open" : "") + (drawerExiting ? " pg-app--drawer-closing" : "")}>
      <div className={"pg-container" + (drawerClient ? " pg-container--dimmed" : "")}>
        {/* header + command row combined — title on the left, search centered in
            the remaining space, actions pinned right, all on the same top line. */}
        <div className="pg-app-header">
          <div style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
            <div className="pg-app-header__icon"><FileText size={18} /></div>
            <div>
              <span className="pg-eyebrow">Purple Giraffe · Internal</span>
              <h1 className="pg-app-header__title">Client Accruals</h1>
              <p className="pg-app-header__sub">
                Reconcile monthly hours, review client servicing and generate invoice-ready summaries.
              </p>
            </div>
          </div>

          <div className="pg-cmdrow">
            <CommandSearch clients={clients} onSelect={(name) => setDrawerClientName(name)} />
          </div>

          <div className="pg-cmdrow__actions" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {!scoped && (
              <button className="pg-btn-ghost" onClick={handleManualSync} disabled={syncing} title={syncing ? "Syncing…" : "Sync now"}>
                <RefreshCw size={12} style={syncing ? { animation: "pg-spin 1s linear infinite" } : undefined} /> <span className="pg-btn-label">{syncing ? "Syncing…" : "Sync now"}</span>
              </button>
            )}
            {/* All-client exports: admin only (a client's own PDF/summary is in its drawer). */}
            {ready && !scoped && (
              <div style={{ position: "relative" }}>
                <button onClick={() => setExportOpen((x) => !x)} className="pg-btn-ghost" title="Export">
                  <Download size={12} /> <span className="pg-btn-label">{pdfZipProgress ? `PDFs ${pdfZipProgress.done}/${pdfZipProgress.total}…` : "Export"}</span> <ChevronDown size={12} />
                </button>
                {exportOpen && (
                  <div className="pg-menu">
                    <ExportItem icon={<Printer size={14} />} label="Generate PDFs — all clients (ZIP)" onClick={downloadAllPdfsZip} disabled={!!pdfZipProgress || clients.length === 0} title="One PDF per client for this month, bundled into a single ZIP" />
                    <div className="pg-menu-sep" />
                    <ExportItem icon={<FileText size={14} />} label="Pending hours (CSV)" onClick={() => doExport("pending", "csv")} />
                    <ExportItem icon={<FileSpreadsheet size={14} />} label="Pending hours (Excel)" onClick={() => doExport("pending", "xlsx")} />
                    <div className="pg-menu-sep" />
                    <ExportItem icon={<FileText size={14} />} label="Full monthly summary (CSV)" onClick={() => doExport("summary", "csv")} />
                    <ExportItem icon={<FileSpreadsheet size={14} />} label="Full monthly summary (Excel)" onClick={() => doExport("summary", "xlsx")} />
                    <div className="pg-menu-sep" />
                    <ExportItem
                      icon={<FileSpreadsheet size={14} />} label="Accrued hours — last month (Excel)"
                      onClick={exportLastMonthAccrued}
                      title="Closing balances for last calendar month, ready to merge into the master accrued sheet"
                    />
                  </div>
                )}
              </div>
            )}
            <SyncStatusIcon clickupSource={clickupSource} clickup={clickup} syncMeta={syncMeta} />
            <WarningIcon title="ClickUp export" warnings={clickup?.warnings} />
            <WarningIcon title="Accrued sheet" warnings={accrued?.warnings} />
            {accruedSource === "manual" && (
              <span
                className="pg-status-pill" style={{ color: "var(--status-warn)", background: "var(--status-warn-soft)" }}
                title={accrued?.fileName ? `Showing a manually uploaded accrued file (${accrued.fileName}) for this view -- upload the sheet again (or reload once live sync has run) to go back to live figures.` : "Showing a manually uploaded accrued file for this view."}
              >
                Accrued: manual file
              </span>
            )}
            {clickupSource !== "manual" && syncMeta?.last_synced_at && syncMeta?.last_sync_status !== "error" && (
              <span className="pg-status-pill" style={{ color: "var(--status-ok)", background: "var(--status-ok-soft)" }}>Synced</span>
            )}
            {!scoped && (
              <>
                <ImportButton
                  clickup={clickup} accrued={accrued} clickupErr={clickupErr} accruedErr={accruedErr}
                  onPickClickup={() => clickupInput.current?.click()}
                  onPickAccrued={() => accruedInput.current?.click()}
                />
                <input ref={clickupInput} type="file" accept=".csv,text/csv" style={{ display: "none" }} onChange={(e) => handleClickup(e.target.files?.[0])} />
                <input ref={accruedInput} type="file" accept=".xlsx,.xlsm,.csv" style={{ display: "none" }} onChange={(e) => handleAccrued(e.target.files?.[0])} />
              </>
            )}
          </div>
        </div>

        {nameMatchErr && <div className="pg-banner-warn">{nameMatchErr}</div>}
        {scoped && scopedLoad?.status === "loading" && <div className="pg-empty">Loading your clients…</div>}
        {scoped && scopedLoad?.status === "unavailable" && (
          <div className="pg-banner-warn">
            Client Accruals for your account isn't available yet: it needs a database update that hasn't been applied. Nothing is shown rather than figures that might not match. Ask an Admin.
          </div>
        )}
        {scoped && scopedLoad?.status === "error" && (
          <div className="pg-banner-warn">Couldn't load Client Accruals: {scopedLoad.message}. Reload to try again.</div>
        )}
        {scoped && ready && clients.length === 0 && (
          <div className="pg-empty">No clients are assigned to you, and you haven't logged time on a client this month.</div>
        )}

        {/* KPI summary — the page's headline numbers, before any raw data. Deltas are
            real prior-month figures (see prevStats above), not estimates — they're
            simply hidden when the export doesn't cover the prior month at all. */}
        {ready && (
          <div className="pg-kpi-row">
            {(() => {
              // Computed once and passed to both the delta chip and the sparkline,
              // so they always agree on which direction this month's change is
              // (the sparkline colors itself from this exact same object).
              const hoursDelta = prevStats.available && prevStats.hrs > 0
                ? { pct: ((stats.hrs - prevStats.hrs) / prevStats.hrs) * 100, label: prevMonthShortLabel }
                : null;
              return (
                <KpiCard
                  label="Total billable hours" value={`${fmt(stats.hrs)} h`}
                  delta={hoursDelta}
                  spark={hoursTrend.length > 1 ? <Sparkline values={hoursTrend} delta={hoursDelta} /> : null}
                />
              );
            })()}
            <KpiCard
              label="Clients in view" value={stats.count} icon={<Users size={15} />}
              delta={prevStats.available ? { count: stats.count - prevStats.count, label: prevMonthShortLabel } : null}
            />
            <KpiCard
              label="Over-serviced clients" value={stats.over} tone={stats.over > 0 ? "var(--status-over)" : undefined} icon={<AlertTriangle size={15} />}
              delta={prevStats.available ? { count: stats.over - prevStats.over, label: prevMonthShortLabel, invert: true } : null}
            />
            <KpiCard
              label="Carry-over / Accrued" value={`${fmt(stats.carry)} h`} icon={<Clock size={15} />}
              sub={prevStats.available ? undefined : "from prior months"}
              delta={prevStats.available ? { hours: stats.carry - prevStats.carry, label: prevMonthShortLabel } : null}
            />
          </div>
        )}


        {/* config + filter row, combined into one panel (previously two stacked
            panels) so there's one less thing to scroll past before reaching the
            client list — a divider keeps the two groups visually distinct. */}
        {ready && (
          <div className="pg-panel" style={{ flexDirection: "column", alignItems: "stretch", gap: 12 }}>
          <div className="pg-pillbar">
            {availableMonths.length > 1 && (() => {
              const idx = availableMonths.findIndex((m) => m.key === dataMonthKey);
              const label = idx >= 0 ? availableMonths[idx].label : dataMonthKey;
              return (
                <div className="pg-pill pg-pill--stepper" title="Reporting period">
                  <button
                    type="button" className="pg-pill__step" aria-label="Previous month"
                    disabled={idx <= 0}
                    onClick={() => idx > 0 && setDataMonthKey(availableMonths[idx - 1].key)}
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="pg-pill__step-label"><Calendar size={13} className="pg-pill__icon" /> {label}</span>
                  <button
                    type="button" className="pg-pill__step" aria-label="Next month"
                    disabled={idx < 0 || idx >= availableMonths.length - 1}
                    onClick={() => idx >= 0 && idx < availableMonths.length - 1 && setDataMonthKey(availableMonths[idx + 1].key)}
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              );
            })()}
            <label className="pg-pill pg-pill--select" title="Client type" onClick={openPillPicker}>
              <select value={clientTypeFilter} onChange={(e) => setClientTypeFilter(e.target.value)}>
                <option value="all">All Clients ({typeCounts.all})</option>
                <option value="package">Clients on a Package ({typeCounts.package})</option>
                <option value="strategy">Strategy Clients ({typeCounts.strategy})</option>
                <option value="hourly">Clients on Hourly rate ({typeCounts.hourly})</option>
                <option value="ad_hoc">Ad hoc Clients ({typeCounts.ad_hoc})</option>
                <option value="quoted">Quoted Clients ({typeCounts.quoted})</option>
                <option value="project" disabled>Project Clients ({typeCounts.project}), coming later</option>
                <option value="map">MAP Clients ({typeCounts.map})</option>
                <option value="digital">{TYPE_LABELS.digital} ({typeCounts.digital})</option>
                <option value="queensland">Queensland Clients (prv) ({typeCounts.queensland})</option>
              </select>
              <ChevronDown size={13} className="pg-pill__chevron" />
            </label>
            <label className="pg-pill pg-pill--select" title="Consultant" onClick={openPillPicker}>
              <select value={consultantFilter} onChange={(e) => setConsultantFilter(e.target.value)}
                disabled={!clickup?.hasUser}>
                <option value="">All Consultants</option>
                {consultants.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
              <ChevronDown size={13} className="pg-pill__chevron" />
            </label>
            <label className="pg-pill pg-pill--select" title="Sort" onClick={openPillPicker}>
              <select value={sortMode} onChange={(e) => setSortMode(e.target.value)}>
                <option value="risk">Sort: Risk</option>
                <option value="alpha">Sort: Alphabetical</option>
              </select>
              <ChevronDown size={13} className="pg-pill__chevron" />
            </label>
            {clickup.hasBillable && (
              <label className="pg-pill pg-pill--checkbox">
                <input type="checkbox" checked={billableOnly} onChange={(e) => setBillableOnly(e.target.checked)} />
                Billable only
              </label>
            )}
            <label className="pg-pill pg-pill--checkbox" title="Hide clients with no hours logged this month">
              <input type="checkbox" checked={workedOnly} onChange={(e) => setWorkedOnly(e.target.checked)} />
              Worked only
            </label>
            <label className="pg-pill pg-pill--search">
              <Search size={13} className="pg-pill__icon" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter clients…" title="Filters the currently visible, already-filtered client list below. To jump straight to any client regardless of filters, use the search bar in the header (⌘K)." />
            </label>
            <button type="button"
              className={`pg-pill pg-pill--iconbtn${advancedFiltersOpen ? " is-active" : ""}`}
              onClick={() => setAdvancedFiltersOpen((v) => !v)}
              title="More filters: invoice month, prior balance">
              <SlidersHorizontal size={15} />
            </button>
          </div>

          {advancedFiltersOpen && (
            <>
              <div style={{ borderTop: "1px solid var(--border-subtle)" }} />
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 14 }}>
                <label className="pg-field">
                  <span className="pg-field__label">Invoice month</span>
                  <input value={invoiceMonth} onChange={(e) => setInvoiceMonth(e.target.value)} placeholder="e.g. July 2026"
                    className="pg-input" style={{ width: 160 }} />
                </label>
                <label className="pg-field">
                  <span className="pg-field__label">Prior balance from</span>
                  <select value={priorMonthKey} onChange={(e) => setPriorMonthKey(e.target.value)}
                    className="pg-select" style={{ minWidth: 180 }}>
                    {accrued.balanceCols.map((bc) => (
                      <option key={monthKey(bc.year, bc.month)} value={monthKey(bc.year, bc.month)}>{bc.label}</option>
                    ))}
                    {/* The desired prior month isn't in the sheet yet — shown as its own
                        clearly-labelled option so the select never silently shows a stale
                        column instead. Selecting it just keeps the estimated fallback. */}
                    {priorMonthKey && !accrued.balanceCols.some((bc) => monthKey(bc.year, bc.month) === priorMonthKey) && (
                      <option value={priorMonthKey}>{priorMonthPretty} (estimated — not in sheet yet)</option>
                    )}
                  </select>
                </label>
              </div>
            </>
          )}
          </div>
        )}

        {/* mid-month pace banner — only shown when the reporting period is the current, still-open month */}
        {ready && monthProgress && (
          <div className="pg-banner-warn" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
            Mid-month check: day {monthProgress.dayOfMonth} of {monthProgress.totalDays} ({fmt(monthProgress.pct, 0)}% of the month elapsed). Package figures below are hours worked so far this month, not a final total.
          </div>
        )}

        {/* excluded internal / non-client folders — transparency, not a warning */}
        {ready && !scoped && excludedInternal.folders.length > 0 && (
          <div className="pg-panel" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <span className="pg-tag pg-tag--muted pg-tag--pill">excluded as internal / non-client</span>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--fg-tertiary)" }}>
                {fmt(excludedInternal.total)} h across {excludedInternal.folders.length} folder{excludedInternal.folders.length === 1 ? "" : "s"}
              </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 18px" }}>
              {excludedInternal.folders.map((f) => (
                <span key={f.folder} style={{ fontFamily: "var(--font-body)", fontSize: 12, color: "var(--fg-secondary)" }}>
                  {f.folder} <span style={{ color: "var(--fg-tertiary)" }}>({fmt(f.hours)} h)</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* client list — numbered rows, click one to open its full detail in the drawer */}
        {ready && (
          <div className="pg-rowlist">
            <div className={"pg-rowlist__head pg-row-grid-cols" + (showResetCol ? " pg-row-grid-cols--reset" : "")} aria-hidden="true">
              <span />
              <span />
              <span>Client</span>
              <span>Type</span>
              <span>Carry</span>
              <span>Package</span>
              <span>Worked</span>
              <span>Remaining</span>
              {showResetCol && <span title="An agreed closing balance (macro-sheet re-baseline or a write-off) -- carried into next month in place of our computed balance; hover a row for its note">Remaining Reset</span>}
              <span>Status</span>
              <span />
            </div>
            {visible.map((c, i) => {
              const siblings = allSiblingsFor(c.name);
              // A client with sub-projects (siblings, e.g. a quoted one-off billed
              // separately) and/or a cost-centre breakdown renders inside one shared
              // .pg-tile card instead of each row getting its own floating card --
              // ClientRow's `tileRow`/`hasMoreBelow` props drop each row's own
              // border/shadow/radius in favor of the tile's, with divider lines
              // between rows instead of gaps between separate cards.
              if (!c.costCentre && siblings.length === 0) {
                return <ClientRow key={c.name} index={i + 1} client={c} showReset={showResetCol} active={drawerClientName === c.name} onOpen={() => setDrawerClientName(c.name)} onCopy={copySummary} onPdf={downloadPdf} />;
              }
              return (
                <div className="pg-tile" key={c.name}>
                  <ClientRow index={i + 1} client={c} showReset={showResetCol} tileRow hasMoreBelow={siblings.length > 0} active={drawerClientName === c.name} onOpen={() => setDrawerClientName(c.name)} onCopy={copySummary} onPdf={downloadPdf} onExportSummary={hasGroup(c) ? exportGroupSummary : undefined} />
                  {siblings.map((s, idx) => {
                    const sc = withConsultantFilter(s, consultantFilter);
                    return (
                      <ClientRow
                        key={sc.name} client={sc} showReset={showResetCol} nested tileRow hasMoreBelow={idx < siblings.length - 1}
                        subIndex={`${i + 1}s${idx === 0 ? "" : idx + 1}`}
                        avatarOf={{ name: c.displayName, logo: c.logoUrl }}
                        parentName={c.displayName} active={drawerClientName === sc.name}
                        onOpen={() => setDrawerClientName(sc.name)} onCopy={copySummary} onPdf={downloadPdf}
                      />
                    );
                  })}
                </div>
              );
            })}
            {visible.length === 0 && (
              <div className="pg-empty">
                {clientTypeFilter === "project"
                  ? `${TYPE_LABELS[clientTypeFilter]} aren't tracked here yet, this bucket is a placeholder.`
                  : consultantFilter
                    ? `${consultantFilter} didn't work on any ${TYPE_LABELS[clientTypeFilter].toLowerCase()} this month.`
                    : workedOnly
                      ? `No ${TYPE_LABELS[clientTypeFilter].toLowerCase()} with hours logged this month. Untick "Worked only" to see them all.`
                      : `No ${TYPE_LABELS[clientTypeFilter].toLowerCase()} in this view.`}
              </div>
            )}
            {otherTypeMatches.length > 0 && (
              // Search hits the type filter is hiding -- say so instead of an unexplained
              // empty/short list (the default view is "Clients on a Package").
              <div className="pg-manual-note" style={{ marginTop: 8 }}>
                <span>
                  {otherTypeMatches.length} match{otherTypeMatches.length === 1 ? "" : "es"} in other types —{" "}
                  {otherTypeMatches.slice(0, 5).map((c) => `${c.displayName} (${typeLabelShort(c.type)})`).join(", ")}
                  {otherTypeMatches.length > 5 ? `, +${otherTypeMatches.length - 5} more` : ""}.
                </span>
                <button onClick={() => setClientTypeFilter("all")}>Show all types</button>
              </div>
            )}
          </div>
        )}

        {ready && (
          <p className="pg-footnote">
            <b>Maths:</b> new balance = worked − package + prior · remaining = package − prior − worked · total accrued = worked + prior (signed).{" "}
            <b>Signs:</b> negative prior = client credit carried in; positive prior = over-used prior month.{" "}
            <b>Types:</b> matched to accrued sheet → Package; unmatched with (Qld) in name → Queensland; unmatched otherwise → Hourly rate.{" "}
            {scoped
              ? <><b>Your view:</b> your clients, clients you logged time on this month, and their sub-projects. Every figure includes the whole team's hours.</>
              : <><b>Name matches</b> you set here are saved between sessions.</>}
          </p>
        )}
      </div>

      {shownDrawerClient && (
        <ClientDrawer
          client={shownDrawerClient}
          exiting={drawerExiting}
          invoiceMonth={invoiceMonth}
          priorMonthPretty={priorMonthPretty}
          monthProgress={monthProgress}
          hasUser={clickup.hasUser}
          consultantFilter={consultantFilter}
          accruedNames={accruedNames}
          usedAccruedNames={usedAccruedNames}
          syncMeta={syncMeta}
          capPeople={capPeople}
          onClose={() => setDrawerClientName(null)}
          onSetMatch={scoped ? null : (v) => setManualMatch(shownDrawerClient.name, v)}
          onCopy={() => copySummary(shownDrawerClient)}
          onPdf={() => downloadPdf(shownDrawerClient)}
          onExportSummary={hasGroup(shownDrawerClient) ? () => exportGroupSummary(shownDrawerClient) : undefined}
          onPdfLineItem={(lineItem) => downloadLineItemPdf(shownDrawerClient, lineItem)}
          onViewProfile={onNavigateClients}
          copied={copied === shownDrawerClient.name}
        />
      )}
    </div>
  );
}

// ================================ subcomponents =============================
// delta shapes: { pct, label } | { count, label, invert? } | { hours, label }
// invert=true means a smaller number is the improvement (e.g. over-serviced clients).
// Shared by DeltaChip and Sparkline so a card's trend line and its delta
// arrow always agree on which direction counts as "good" — `invert` flips
// which direction is favorable (e.g. over-serviced clients: fewer is better).
function deltaRaw(delta) {
  if (!delta) return undefined;
  if (delta.pct !== undefined) return delta.pct;
  if (delta.count !== undefined) return delta.count;
  return delta.hours;
}
function deltaTone(delta) {
  const raw = deltaRaw(delta);
  if (raw === undefined) return null;
  if (raw === 0) return "var(--fg-tertiary)";
  const improving = delta.invert ? raw <= 0 : raw >= 0;
  return improving ? "var(--status-ok)" : "var(--status-over)";
}

function DeltaChip({ delta }) {
  if (!delta) return null;
  let raw, text;
  if (delta.pct !== undefined) { raw = delta.pct; text = `${raw >= 0 ? "↑" : "↓"}${fmt(Math.abs(raw), 0)}% vs ${delta.label}`; }
  else if (delta.count !== undefined) { raw = delta.count; text = raw === 0 ? `No change vs ${delta.label}` : `${raw > 0 ? "↑" : "↓"}${Math.abs(raw)} vs ${delta.label}`; }
  else { raw = delta.hours; text = raw === 0 ? `No change vs ${delta.label}` : `${raw > 0 ? "↑" : "↓"}${fmt(Math.abs(raw))} h vs ${delta.label}`; }
  return <div className="pg-kpi-card__delta" style={{ color: deltaTone(delta) }}>{text}</div>;
}

// Smoothed trend line (Catmull-Rom points converted to cubic Bézier segments)
// with a gradient area fill underneath — replaces the old straight-segment
// polyline, which read as jagged/rough at this size. Kept as a small inline
// SVG component in the app's own convention (see LineChart.jsx/Sparkline.jsx)
// rather than a separate reusable component + CSS file: this card's the only
// caller today, and its color/sizing already need to follow this card's own
// design tokens (var(--accent), the KPI card's icon-slot proportions), not a
// generic hardcoded palette.
function Sparkline({ values, delta, color }) {
  // useId() must run unconditionally on every render (Rules of Hooks) --
  // called before the early return below, even though its result only
  // matters once we know there's actually something to render.
  const gradientId = `pg-spark-grad-${useId().replace(/:/g, "")}`;
  // Same red/green logic as this card's own delta arrow (deltaTone), so the
  // trend line and the chip below it never disagree about which way is good.
  // Falls back to the neutral accent purple when there's no prior-period
  // comparison to judge direction from yet (e.g. first month of data).
  const resolvedColor = color || deltaTone(delta) || "var(--accent)";
  const w = 72, h = 28, pad = 3;
  if (!values || values.length < 2) return null;
  const max = Math.max(...values, 0.0001);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const points = values.map((v, i) => ({
    x: pad + (i / (values.length - 1)) * (w - pad * 2),
    y: pad + (1 - (v - min) / range) * (h - pad * 2),
  }));

  const linePath = points.reduce((path, p, i) => {
    if (i === 0) return `M ${p.x} ${p.y}`;
    const prev = points[i - 1];
    const prevPrev = points[i - 2] ?? prev;
    const next = points[i + 1] ?? p;
    const c1x = prev.x + (p.x - prevPrev.x) / 6;
    const c1y = prev.y + (p.y - prevPrev.y) / 6;
    const c2x = p.x - (next.x - prev.x) / 6;
    const c2y = p.y - (next.y - prev.y) / 6;
    return `${path} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p.x} ${p.y}`;
  }, "");
  const baseline = h - pad;
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${baseline} L ${points[0].x} ${baseline} Z`;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pg-kpi-card__spark" role="img" aria-label="Trend over recent months">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={resolvedColor} stopOpacity="0.22" />
          <stop offset="100%" stopColor={resolvedColor} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradientId})`} stroke="none" />
      <path d={linePath} fill="none" stroke={resolvedColor} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function KpiCard({ label, value, sub, tone, icon, delta, spark }) {
  return (
    <div className="pg-kpi-card">
      <div className="pg-kpi-card__top">
        <span className="pg-kpi-card__label">{label}</span>
        {spark || (icon && <span className="pg-kpi-card__icon" style={tone ? { color: tone, background: "transparent" } : undefined}>{icon}</span>)}
      </div>
      <div className="pg-kpi-card__value" style={tone ? { color: tone } : undefined}>{value}</div>
      {sub && <div className="pg-kpi-card__sub">{sub}</div>}
      <DeltaChip delta={delta} />
    </div>
  );
}
// Compact icon trigger — replaces the old full-width banner. The full warning
// text still lives behind a click, just in a small balloon instead of taking
// over a whole row.
// Compact replacement for the old always-visible "live-sync status" bar — same
// 4 states (manual override / sync error / synced / never synced), but as a
// single icon+balloon next to Import, matching how ClickUp/Accrued warnings
// already work, instead of a full-width row that was mostly empty space when
// everything was fine.
function SyncStatusIcon({ clickupSource, clickup, syncMeta }) {
  const [open, setOpen] = useState(false);
  const ref = useDismissable(() => setOpen(false));

  let status, Icon, color, message;
  if (clickupSource === "manual") {
    status = "manual"; Icon = WifiOff; color = "var(--status-warn)";
    message = clickup?.uploadedAt
      ? `Showing a manually uploaded file (${clickup.fileName || "no name"}), uploaded ${timeAgo(new Date(clickup.uploadedAt).toISOString())} — not the live sync. Overrides live sync until the next reload.`
      : "Showing a manually uploaded file from a previous session — not the live sync. Overrides live sync until the next reload.";
  } else if (syncMeta?.last_sync_status === "error") {
    status = "error"; Icon = WifiOff; color = "var(--status-warn)";
    message = `Live sync not set up yet (${syncMeta.last_sync_message}). Upload a CSV in the meantime.`;
  } else if (syncMeta?.last_synced_at) {
    status = "ok"; Icon = Wifi; color = "var(--status-ok)";
    message = `Live sync from ClickUp · last synced ${timeAgo(syncMeta.last_synced_at)} · ${syncMeta.rows_synced ?? "—"} entries.`;
  } else {
    status = "never"; Icon = WifiOff; color = "var(--fg-tertiary)";
    message = "Live sync hasn't run yet.";
  }
  const needsAttention = status !== "ok";

  return (
    <div className="pg-warn-icon-wrap" ref={ref}>
      <button
        className="pg-warn-icon" onClick={() => setOpen((o) => !o)}
        style={{ color }}
        title={message}
        aria-label={`ClickUp sync status: ${status}`}
      >
        <Icon size={14} />
        {needsAttention && <span className="pg-warn-icon__count">!</span>}
      </button>
      {open && (
        <div className="pg-warn-balloon">
          <div className="pg-warn-balloon__title">ClickUp sync</div>
          <div className="pg-warn-balloon__item">{message}</div>
        </div>
      )}
    </div>
  );
}

function WarningIcon({ title, warnings }) {
  const [open, setOpen] = useState(false);
  const ref = useDismissable(() => setOpen(false));
  if (!warnings || warnings.length === 0) return null;
  return (
    <div className="pg-warn-icon-wrap" ref={ref}>
      <button
        className="pg-warn-icon" onClick={() => setOpen((o) => !o)}
        title={`${title}: ${warnings.length} warning${warnings.length === 1 ? "" : "s"}`}
        aria-label={`Show ${title} warnings`}
      >
        <AlertTriangle size={14} />
        {warnings.length > 1 && <span className="pg-warn-icon__count">{warnings.length}</span>}
      </button>
      {open && (
        <div className="pg-warn-balloon">
          <div className="pg-warn-balloon__title">{title}</div>
          {warnings.map((w, i) => <div key={i} className="pg-warn-balloon__item">{w}</div>)}
        </div>
      )}
    </div>
  );
}
// Global client search — real, not decorative: filters the full client list (not
// just the currently-visible/type-filtered rows) and opens the drawer on selection.
// Cmd/Ctrl+K focuses it from anywhere on the page, matching the mockup's convention.
function CommandSearch({ clients, onSelect }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const wrapRef = useDismissable(() => setOpen(false));

  const q = query.trim().toLowerCase();
  const matches = q
    ? clients.filter((c) => c.displayName.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)).slice(0, 8)
    : [];

  return (
    <div className="pg-cmdsearch" ref={wrapRef}>
      <Search size={14} className="pg-cmdsearch__icon" />
      <input
        ref={inputRef}
        className="pg-cmdsearch__input"
        placeholder="Jump to a client…"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
      />
      <span className="pg-cmdsearch__kbd">⌘K</span>
      {open && q && (
        <div className="pg-menu" style={{ left: 0, right: "auto", top: "calc(100% + 6px)", minWidth: "100%" }}>
          {matches.length === 0 && <div className="pg-menu-item" style={{ cursor: "default", color: "var(--fg-tertiary)" }}>No clients match "{query}"</div>}
          {matches.map((c) => (
            <ExportItem
              key={c.name}
              icon={<Users size={14} />}
              label={c.displayName}
              onClick={() => { onSelect(c.name); setQuery(""); setOpen(false); }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Overall connection status across both required files — three-state, since
// "one of two connected" is a meaningfully different state from either extreme.
function importTone(clickup, accrued) {
  if (clickup && accrued) return "var(--status-ok)";
  if (clickup || accrued) return "var(--status-warn)";
  return "var(--status-over)";
}
function StatusDot({ tone, size = 8 }) {
  return <span style={{ display: "inline-block", width: size, height: size, borderRadius: "50%", background: tone, flex: "none" }} />;
}

// Replaces the old always-visible upload cards — same two file inputs, now
// triggered from a dropdown so the page opens straight into real content
// instead of leading with upload prompts once files are already connected.
function ImportButton({ clickup, accrued, clickupErr, accruedErr, onPickClickup, onPickAccrued }) {
  const [open, setOpen] = useState(false);
  const ref = useDismissable(() => setOpen(false));
  return (
    <div style={{ position: "relative" }} ref={ref}>
      <button className="pg-btn-ghost" onClick={() => setOpen((o) => !o)} title="Import">
        <StatusDot tone={importTone(clickup, accrued)} /> <span className="pg-btn-label">Import</span> <ChevronDown size={12} />
      </button>
      {open && (
        <div className="pg-menu" style={{ minWidth: 280 }}>
          <button className="pg-menu-item" onClick={() => { onPickClickup(); setOpen(false); }} style={{ justifyContent: "space-between" }}>
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Upload size={14} />
              <span>
                ClickUp time export
                {clickup?.fileName && <div style={{ fontSize: 11, color: "var(--fg-tertiary)", fontWeight: 400 }}>{clickup.fileName}</div>}
                {clickupErr && <div style={{ fontSize: 11, color: "var(--status-over)", fontWeight: 400 }}>{clickupErr}</div>}
              </span>
            </span>
            <StatusDot tone={clickup ? "var(--status-ok)" : "var(--status-warn)"} />
          </button>
          <button className="pg-menu-item" onClick={() => { onPickAccrued(); setOpen(false); }} style={{ justifyContent: "space-between" }}>
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Upload size={14} />
              <span>
                Accrued Hours report
                {accrued?.fileName && <div style={{ fontSize: 11, color: "var(--fg-tertiary)", fontWeight: 400 }}>{accrued.fileName}</div>}
                {accruedErr && <div style={{ fontSize: 11, color: "var(--status-over)", fontWeight: 400 }}>{accruedErr}</div>}
              </span>
            </span>
            <StatusDot tone={accrued ? "var(--status-ok)" : "var(--status-warn)"} />
          </button>
        </div>
      )}
    </div>
  );
}

