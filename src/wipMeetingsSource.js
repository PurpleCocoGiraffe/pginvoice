// Where a WIP workspace comes from, and the only place that decides.
//
// Priority per client: a stored workspace (localStorage, so one browser) else
// the shipped placeholder -- and the placeholder is only ever offered for its
// own fictional client, never substituted for a real one. Same arrangement as
// webAnalyticsSource.js, for the same reason: there is no table yet.
//
// WHAT IS NOT WIRED, and must not be made to look as though it is:
//
//  * ClickUp. This app's ClickUp token is an Edge Function secret and
//    clickup-sync only READS time entries -- there is no write path from the
//    browser, so nothing here can create a task. An action item carries a
//    free-text ClickUp reference, exactly as a Client Goals activity does, and
//    the UI asks for the id of a task someone made in ClickUp themselves.
//  * Email. Nothing reads a mailbox. An email record is typed or pasted in.
//  * Transcripts. A file can be attached and its text kept with the record, but
//    nothing extracts decisions or actions from it. The reader shows what was
//    uploaded and that is all it claims to do.
//
// Moving the workspaces to a shared table changes loadWorkspaces /
// saveWorkspace below and nothing else.

import { WIP_MEETINGS_KEY } from "./storageKeys.js";
import { WIP_PLACEHOLDER, PLACEHOLDER_CLIENT } from "./wipMeetingsPlaceholder.js";

export const WIP_SOURCE_STORED = "stored";
export const WIP_SOURCE_PLACEHOLDER = "placeholder";

export const WIP_SOURCE_LABELS = {
  [WIP_SOURCE_STORED]: "Saved in this browser",
  [WIP_SOURCE_PLACEHOLDER]: "Placeholder data",
};

export const DEFAULT_WIP_CLIENT = PLACEHOLDER_CLIENT;

export const isPlaceholderClient = (client) => client === PLACEHOLDER_CLIENT;

export function loadWorkspaces() {
  try {
    const raw = localStorage.getItem(WIP_MEETINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    // A corrupt value is not "no workspaces" in any meaningful sense, but there
    // is nothing useful to do with it either, and throwing here would take the
    // whole module down. Fall back to empty and let the placeholder show.
    return {};
  }
}

export function saveWorkspace(client, workspace) {
  if (!client) return false;
  try {
    const all = loadWorkspaces();
    all[client] = { ...workspace, client, savedAt: new Date().toISOString() };
    localStorage.setItem(WIP_MEETINGS_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export function clearWorkspace(client) {
  try {
    const all = loadWorkspaces();
    if (!(client in all)) return false;
    delete all[client];
    localStorage.setItem(WIP_MEETINGS_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

// The one decision. Returns the workspace and where it came from, so the page
// can label it honestly rather than guessing.
export function loadWipWorkspace(client) {
  const stored = loadWorkspaces()[client];
  if (stored) return { workspace: stored, source: WIP_SOURCE_STORED };
  if (isPlaceholderClient(client)) {
    return { workspace: WIP_PLACEHOLDER, source: WIP_SOURCE_PLACEHOLDER };
  }
  // A real client with nothing on file: an empty workspace, not the sample.
  return { workspace: { client, actions: [], records: [], talkingPoints: [] }, source: null };
}

// Clients to offer in the picker: whatever has been saved, plus the fictional
// one the sample belongs to, plus the roster names the caller passes in.
export function wipClients(rosterClients = []) {
  const names = new Set([PLACEHOLDER_CLIENT, ...Object.keys(loadWorkspaces())]);
  for (const c of rosterClients) if (c) names.add(c);
  return [...names].sort((a, b) => a.localeCompare(b));
}
