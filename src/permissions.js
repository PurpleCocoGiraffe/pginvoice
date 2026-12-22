// Purple Giraffe — per-user module access (pure; see permissions.test.js).
//
// `access` is what pginvoice_my_access() returns (supabase-migrations/20261016_user_permissions.sql):
//   { role, isAdminTier, personId, clickupUserName, modules: { key: scope }, clients: [...] }
// Scopes: none / own / assigned / all. Admin tier is always "all" and ignores overrides.
// Nav built from this is cosmetic -- RLS is the real gate.
import { ADMIN_TIER_ROLES, CLIENT_SCOPED_ROLES } from "./roles.js";

export const SCOPES = ["none", "own", "assigned", "all"];
export const SCOPE_LABELS = { none: "No access", own: "Own records", assigned: "Assigned clients", all: "Full access" };

// Sidebar, in the approved Design OS order. Labels are pinned by permissions.test.js.
export const NAV_MODULES = [
  { key: "overview", label: "Overview" },
  { key: "invoicing", label: "Client Accruals" },
  { key: "capacity", label: "Capacity Planning" },
  { key: "team", label: "Consultants" },
  { key: "clients", label: "Clients" },
  { key: "timesheet", label: "Timesheets" },
  { key: "accruals", label: "Client Accruals Management" },
  { key: "performance", label: "Reporting" },
  { key: "wages", label: "Billability Overview" },
  { key: "bdm", label: "BDM" },
  // Ad & Channel Reporting. Not in pginvoice_module_scopes yet, so it is admin tier
  // only for now (a non-admin resolves to "none"); making it grantable to consultants
  // for their own clients is a migration, then manage-users, then this file.
  { key: "adreporting", label: "Ad Reporting" },
  // Client Goals. Same position as Ad Reporting: not in pginvoice_module_scopes yet,
  // so admin tier only for now (a non-admin resolves to "none"). Granting it to a
  // consultant for their own clients is a migration, then manage-users, then here.
  { key: "goals", label: "Client Goals" },
  // Website Analytics. Same position again: not in pginvoice_module_scopes yet,
  // so admin tier only for now (a non-admin resolves to "none").
  { key: "webanalytics", label: "Website Analytics" },
  // WIP Meetings. Same position again: not in pginvoice_module_scopes yet, so
  // admin tier only for now (a non-admin resolves to "none").
  { key: "wip", label: "WIP Meetings" },
];
// Mobile bottom tab bar (plus "More"): short labels so five tabs fit a phone-width bar.
// BOTTOM_NAV_MODULES is the preferred set; spare slots fill from the user's other visible
// modules in NAV_MODULES order, using BOTTOM_NAV_SHORT_LABELS.
export const BOTTOM_NAV_SIZE = 4;
export const BOTTOM_NAV_SHORT_LABELS = {
  clients: "Clients", timesheet: "Timesheet", accruals: "Accruals Mgmt", performance: "Reporting", wages: "Billability", bdm: "BDM", adreporting: "Ads", goals: "Goals", webanalytics: "Web", wip: "WIP",
};
export const BOTTOM_NAV_MODULES = [
  { key: "overview", label: "Overview" },
  { key: "invoicing", label: "Accruals" },
  { key: "capacity", label: "Capacity" },
  { key: "team", label: "Team" },
];
// Sidebar groups: modules that sit together under one expanding parent row, instead of
// as siblings of everything else. A module belongs to at most one group. The parent is NOT a page -- it has no module key, is
// never in reachableKeys, and selecting it only opens the group -- so access is still
// decided per child, by the child's own module key. A group appears only where at least
// one of its children is visible, and carries only the visible ones, which means a
// consultant who is granted one of them later gets a group of one rather than a parent
// row that opens onto nothing.
export const NAV_GROUPS = [
  // A parent lands where the first of its visible children stood, so the parents sit in
  // NAV_MODULES' order without needing one of their own. The children, though, are listed
  // in the group's order, which is free to differ: Client Goals leads Client Reporting
  // because it is the page a consultant opens first, not because of where its module key
  // happens to sit in NAV_MODULES.
  { key: "operations", label: "Operations", children: ["capacity", "team", "clients", "accruals", "performance"] },
  { key: "clientreporting", label: "Client Reporting", children: ["goals", "adreporting", "webanalytics", "wip"] },
];

// Fold NAV_GROUPS' children into their parent, in place of the first one that is visible,
// leaving everything else in order. Pure; pinned by permissions.test.js.
export function groupNav(modules) {
  const parentOf = new Map();
  for (const g of NAV_GROUPS) for (const key of g.children) parentOf.set(key, g);
  const out = [];
  for (const m of modules) {
    const g = parentOf.get(m.key);
    if (!g) { out.push(m); continue; }
    if (out.some((o) => o.key === g.key)) continue;   // its parent is already placed
    out.push({
      key: g.key,
      label: g.label,
      group: true,
      // g.children order, not the order they happen to appear in NAV_MODULES.
      children: g.children.map((key) => modules.find((x) => x.key === key)).filter(Boolean),
    });
  }
  return out;
}

// Bottom-of-sidebar items. Settings holds the Users & permissions (admin tier) and
// Integrations (Super Admin) tabs, which used to be separate "Users" / "Integrations" items.
export const SECONDARY_MODULES = [
  { key: "settings", label: "Settings" },
  { key: "help", label: "Help" },
];
export const SETTINGS_TABS = [
  { key: "users", label: "Users & permissions" },
  { key: "integrations", label: "Integrations" },
];

// The caller's scope for one module.
export function effectiveScope(access, moduleKey) {
  if (!access) return "none";
  if (access.isAdminTier) return "all";
  return access.modules?.[moduleKey] ?? "none";
}

export function canSee(access, moduleKey) {
  return effectiveScope(access, moduleKey) !== "none";
}

// Per-module scope props Shell hands each scoped module, one shape for all of them:
// null = everything (admin tier, or a module at "all" -- exactly as before), otherwise
// { personId, userNames, clients }. userNames null = pginvoice_my_access() predates
// clickupUserNames (modules say "not available yet" where they need it). Overview at
// anything short of "all" counts only the user's clients and their own hours, plus (for client
// counts only) `activityClients`: clients they logged time on this month.
export function moduleScopeProps(access) {
  const scoped = (key, scopes) => (scopes.includes(effectiveScope(access, key))
    ? { personId: access.personId || null, userNames: access.clickupUserNames ?? null, clients: access.clients || [] }
    : null);
  // Overview alone also counts clients they logged time on this month that aren't theirs
  // (pginvoice_my_access().activityClients: { client, status, type }, no figures).
  const overview = scoped("overview", ["own", "assigned"]);
  const invoicing = scoped("invoicing", ["assigned"]);
  return {
    overview: overview && { ...overview, activityClients: Array.isArray(access.activityClients) ? access.activityClients : [] },
    // Client Accruals also lists the clients these teammates logged time on (viewNames: their
    // exact ClickUp names, from pginvoice_my_access().viewablePeople -- 20261029_viewable_people.sql).
    invoicing: invoicing && { ...invoicing, viewNames: (Array.isArray(access.viewablePeople) ? access.viewablePeople : []).flatMap((v) => v.clickupUserNames || []) },
    timesheet: scoped("timesheet", ["own"]),
    wages: scoped("wages", ["own"]),
  };
}

// Settings tabs this user gets: Users & permissions for admin tier, Integrations for Super Admin.
export function settingsTabsFor(access) {
  if (!access?.isAdminTier) return [];
  return SETTINGS_TABS.filter((t) => t.key !== "integrations" || access.role === "super_admin");
}

// { modules, secondary }: the sidebar's main list and its bottom (secondary) list.
export function visibleNav(access) {
  const modules = NAV_MODULES.filter((m) => canSee(access, m.key));
  // Help is a placeholder and Settings is admin-tier only (both of its tabs are), so
  // non-admins get no secondary items -- as before.
  const secondary = access?.isAdminTier ? SECONDARY_MODULES : [];
  return { modules, secondary };
}

// Mobile bottom bar: up to four tabs -- the preferred ones this user can open, then their
// other visible modules in sidebar order. Admin tier sees every module, so it always gets
// exactly the preferred four (unchanged); a consultant on the default preset gets
// Overview / Invoicing / Timesheet / Wages.
export function bottomNavFor(access) {
  const tabs = BOTTOM_NAV_MODULES.filter((m) => canSee(access, m.key));
  for (const m of NAV_MODULES) {
    if (tabs.length >= BOTTOM_NAV_SIZE) break;
    if (tabs.some((t) => t.key === m.key) || !canSee(access, m.key)) continue;
    tabs.push({ key: m.key, label: BOTTOM_NAV_SHORT_LABELS[m.key] || m.label });
  }
  return tabs.slice(0, BOTTOM_NAV_SIZE);
}

// Every page key this user may land on (main + secondary).
export function reachableKeys(access) {
  const { modules, secondary } = visibleNav(access);
  return [...modules, ...secondary].map((m) => m.key);
}

// The module scope a non-admin resolves to from their role preset and own overrides.
// Mirrors pg_module_scope() (SQL) and scopeFor in manage-users: override ?? preset ?? "none". Used by Settings to show a
// user's effective access and whether each module is "Role default" or "Custom".
export function resolveModuleScope({ role, overrides, presets }, moduleKey) {
  if (ADMIN_TIER_ROLES.has(role)) return { scope: "all", source: "admin" };
  const override = overrides?.[moduleKey];
  if (override != null) return { scope: override, source: "override" };
  return { scope: presets?.[role]?.[moduleKey] ?? "none", source: "preset" };
}

// TEMPORARY (remove once 20261016_user_permissions is applied everywhere): the access the
// pre-permissions code implied from role alone -- client-scoped roles got these four
// modules. Used when pginvoice_my_access() isn't deployed, and to keep an admin in when it
// fails. Admin tier needs no modules map: effectiveScope is "all" for them regardless.
export const LEGACY_CLIENT_SCOPED_MODULES = ["overview", "clients", "accruals", "performance"];
export function accessFromRole(role, clients = []) {
  const isAdminTier = ADMIN_TIER_ROLES.has(role);
  const modules = {};
  if (!isAdminTier && CLIENT_SCOPED_ROLES.has(role)) for (const k of LEGACY_CLIENT_SCOPED_MODULES) modules[k] = "assigned";
  return { role, isAdminTier, personId: null, clickupUserName: null, modules, clients: isAdminTier ? [] : clients, legacy: true };
}

// Shell's effective access for a freshly fetched profile, given the pginvoice_my_access()
// result ({ access } or { error }) and the previous profile state:
// - RPC not deployed yet: derive from role, exactly the pre-permissions behaviour.
// - Any other RPC failure: admin tier still derives from role (Lynda/Kelly must never be
//   locked out); everyone else keeps their previous access (a refocus blip mustn't change
//   the nav) or, on first load, null -> a reload screen. Non-admins fail closed.
// - Success: the RPC's answer; a profile with no access row (race with a delete) gets nothing.
export function resolveAccess(profile, result, prev) {
  if (result.error) {
    if (isMissingRpcError(result.error) || ADMIN_TIER_ROLES.has(profile.role)) return accessFromRole(profile.role, profile.clients);
    return prev && prev.userId === profile.userId ? prev.access ?? null : null;
  }
  return result.access ?? { role: profile.role, isAdminTier: false, modules: {}, clients: [] };
}

// True when an RPC error means "this function isn't deployed yet" rather than a real
// failure: PostgREST's schema-cache miss (PGRST202), or Postgres undefined_function
// (42883), which is what a stale schema cache passes through when the function is gone.
export function isMissingRpcError(error) {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883") return true;
  return /could not find the function|function .* does not exist/i.test(error.message || "");
}

// { module_key: scope | null } for the modules whose override differs between two override
// maps (null = cleared, back to the role default) -- the set_access `moduleChanges` payload.
export function overrideChanges(before = {}, after = {}) {
  const changes = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if ((before[k] ?? null) !== (after[k] ?? null)) changes[k] = after[k] ?? null;
  }
  return changes;
}

// True once manage-users' `list` has returned the grantable modules. An older function
// (deployed before the permissions migration) returns none: the UI then hides the module
// editor and roster-person picker rather than collect input it would silently drop.
export function hasAccessConfig(moduleScopes) {
  return !!moduleScopes && Object.keys(moduleScopes).length > 0;
}

// One-line summary for a user row, e.g. "Overview · Clients (12 clients) · Reporting".
// Without access config (older manage-users) it shows the role default.
export function accessSummary({ role, overrides, presets, moduleScopes, clientCount = 0 }) {
  if (ADMIN_TIER_ROLES.has(role)) return "Full access";
  const known = hasAccessConfig(moduleScopes);
  const legacy = accessFromRole(role).modules;
  const parts = [];
  for (const m of NAV_MODULES) {
    if (known ? !moduleScopes[m.key] : !legacy[m.key]) continue;
    const scope = known ? resolveModuleScope({ role, overrides, presets }, m.key).scope : legacy[m.key];
    if (scope === "none") continue;
    if (scope === "assigned") parts.push(`${m.label} (${clientCount} client${clientCount === 1 ? "" : "s"})`);
    else if (scope === "own") parts.push(`${m.label} (own)`);
    else parts.push(m.label);
  }
  return parts.length ? parts.join(" · ") : "No modules";
}
