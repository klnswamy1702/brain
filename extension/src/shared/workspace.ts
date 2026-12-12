import type {
  CapturedTab,
  CaptureEntry,
  ImportanceLevel,
  PendingTaskMeta,
  ResearchReminder,
  ResearchSource,
  Session,
  SessionTabGroup,
  TabGroup,
  TabInfo,
} from "./types";
import { ensureTabLogged } from "./capture";
import { getCleanDomain, mergeSourcesIntoSession } from "./session-generator";
import { storage } from "./storage";

export const EXPIRY_ALARM_NAME = "temporary-research-cleanup";

export const IMPORTANCE_LEVELS: ImportanceLevel[] = [5, 4, 3, 2, 1];

export const IMPORTANCE_META: Record<
  ImportanceLevel,
  { level: ImportanceLevel; label: string; shortLabel: string; badgeClass: string }
> = {
  5: {
    level: 5,
    label: "Critical",
    shortLabel: "5 - Critical",
    badgeClass: "badge-danger",
  },
  4: {
    level: 4,
    label: "High",
    shortLabel: "4 - High",
    badgeClass: "badge-warning",
  },
  3: {
    level: 3,
    label: "Medium",
    shortLabel: "3 - Medium",
    badgeClass: "badge-accent",
  },
  2: {
    level: 2,
    label: "Moderate",
    shortLabel: "2 - Moderate",
    badgeClass: "badge-neutral",
  },
  1: {
    level: 1,
    label: "Low",
    shortLabel: "1 - Low",
    badgeClass: "badge-neutral",
  },
};

export const TEMPORARY_PRESETS: Array<{
  id: string;
  label: string;
  durationMs: number;
}> = [
  { id: "30m", label: "30 mins", durationMs: 30 * 60_000 },
  { id: "1h", label: "1 hour", durationMs: 60 * 60_000 },
  { id: "4h", label: "4 hours", durationMs: 4 * 60 * 60_000 },
  { id: "24h", label: "24 hours", durationMs: 24 * 60 * 60_000 },
  { id: "3d", label: "3 days", durationMs: 3 * 24 * 60 * 60_000 },
  { id: "7d", label: "7 days", durationMs: 7 * 24 * 60 * 60_000 },
];

export type TabTarget =
  | { origin: "group"; groupId: string; url: string }
  | { origin: "session"; sessionId: string; url: string };

export interface ActiveBrowserTabInput {
  url: string;
  title: string;
  favIconUrl?: string;
  chromeTabId?: number;
  windowId?: number;
  groupId?: number;
}

export interface PendingTaskItem {
  key: string;
  target: TabTarget;
  containerTitle: string;
  title: string;
  url: string;
  favIconUrl?: string;
  pendingTask: PendingTaskMeta;
  importance?: ImportanceLevel;
  expiresAt?: number;
}

export interface ImportantTabItem {
  key: string;
  target: TabTarget;
  containerTitle: string;
  title: string;
  url: string;
  favIconUrl?: string;
  importance: ImportanceLevel;
  pendingTask?: PendingTaskMeta;
  expiresAt?: number;
  capturedAt: number;
}

export type TemporaryItemTarget =
  | { kind: "group"; groupId: string }
  | { kind: "group-tab"; groupId: string; url: string }
  | { kind: "session-group"; sessionId: string; sessionGroupId: string }
  | { kind: "session-source"; sessionId: string; url: string };

export interface TemporaryResearchItem {
  key: string;
  target: TemporaryItemTarget;
  label: string;
  subtitle: string;
  tabCount?: number;
  url?: string;
  expiresAt: number;
}

export function requestExpiryAlarmSync(): void {
  if (
    typeof chrome !== "undefined" &&
    typeof chrome.runtime !== "undefined" &&
    typeof chrome.runtime.sendMessage === "function"
  ) {
    try {
      chrome.runtime.sendMessage({ action: "SYNC_EXPIRY_ALARMS" }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // ignore outside extension context
    }
  }
}

export function formatExpiryRemaining(
  expiresAt: number,
  now: number = Date.now(),
): string {
  const diff = expiresAt - now;
  if (diff <= 0) return "Expired";
  const mins = Math.ceil(diff / 60_000);
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(diff / 3_600_000);
  if (hours < 24) {
    const remMins = Math.floor((diff % 3_600_000) / 60_000);
    return remMins > 0 && hours < 6 ? `${hours}h ${remMins}m left` : `${hours}h left`;
  }
  const days = Math.floor(diff / 86_400_000);
  const remHours = Math.floor((diff % 86_400_000) / 3_600_000);
  return remHours > 0 && days < 4 ? `${days}d ${remHours}h left` : `${days}d left`;
}

export function formatExpiryDateTime(expiresAt: number): string {
  return new Date(expiresAt).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function getSessionSources(session: Session): ResearchSource[] {
  if (session.sources && session.sources.length > 0) {
    return session.sources;
  }
  return (
    session.tabs?.map((t) => ({
      title: t.title,
      url: t.url,
      domain: getCleanDomain(t.url),
      capturedAt: session.createdAt,
    })) ?? []
  );
}

/** Update fields on a single tab inside a TabGroup or Session cleanly. */
async function updateTabFields(
  target: TabTarget,
  updater: (
    tab: CapturedTab | ResearchSource,
  ) => Partial<Pick<CapturedTab, "pendingTask" | "importance" | "expiresAt">>,
): Promise<void> {
  if (target.origin === "group") {
    const groups = await storage.get("tabGroups");
    const updated = groups.map((g) => {
      if (g.id !== target.groupId) return g;
      return {
        ...g,
        tabs: g.tabs.map((t) =>
          t.url === target.url ? { ...t, ...updater(t) } : t,
        ),
      };
    });
    await storage.set("tabGroups", updated);
    return;
  }

  const sessions = await storage.get("sessions");
  const updated = sessions.map((s) => {
    if (s.id !== target.sessionId) return s;
    const sources = getSessionSources(s).map((src) =>
      src.url === target.url ? { ...src, ...updater(src) } : src,
    );
    return {
      ...s,
      sources,
      tabCount: sources.length,
    };
  });
  await storage.set("sessions", updated);
}

export async function togglePendingTask(
  target: TabTarget,
  note?: string,
): Promise<boolean> {
  let added = false;
  await updateTabFields(target, (tab) => {
    if (tab.pendingTask) {
      added = false;
      return { pendingTask: undefined };
    }
    added = true;
    return {
      pendingTask: {
        addedAt: Date.now(),
        done: false,
        note: note?.trim() || undefined,
      },
    };
  });
  return added;
}

export async function setPendingTaskDone(
  target: TabTarget,
  done: boolean,
): Promise<void> {
  await updateTabFields(target, (tab) => ({
    pendingTask: {
      ...(tab.pendingTask ?? { addedAt: Date.now() }),
      done,
      doneAt: done ? Date.now() : undefined,
    },
  }));
}

export async function updatePendingTaskNote(
  target: TabTarget,
  note: string,
): Promise<void> {
  const trimmed = note.trim();
  await updateTabFields(target, (tab) => ({
    pendingTask: {
      ...(tab.pendingTask ?? { addedAt: Date.now(), done: false }),
      note: trimmed || undefined,
    },
  }));
}

export async function removePendingTask(target: TabTarget): Promise<void> {
  await updateTabFields(target, () => ({ pendingTask: undefined }));
}

export async function setTabImportance(
  target: TabTarget,
  importance?: ImportanceLevel,
): Promise<void> {
  await updateTabFields(target, () => ({ importance }));
}

export async function setTabExpiry(
  target: TabTarget,
  expiresAt?: number,
): Promise<void> {
  await updateTabFields(target, () => ({ expiresAt }));
  requestExpiryAlarmSync();
}

export async function setGroupExpiry(
  groupId: string,
  expiresAt?: number,
): Promise<void> {
  const groups = await storage.get("tabGroups");
  const updated = groups.map((g) =>
    g.id === groupId ? { ...g, expiresAt } : g,
  );
  await storage.set("tabGroups", updated);
  requestExpiryAlarmSync();
}

export async function setSessionGroupExpiry(
  sessionId: string,
  sessionGroupId: string,
  expiresAt?: number,
): Promise<void> {
  const sessions = await storage.get("sessions");
  const updated = sessions.map((s) => {
    if (s.id !== sessionId) return s;
    return {
      ...s,
      sourceGroups: (s.sourceGroups ?? []).map((sg) =>
        sg.id === sessionGroupId ? { ...sg, expiresAt } : sg,
      ),
    };
  });
  await storage.set("sessions", updated);
  requestExpiryAlarmSync();
}

export async function togglePendingTaskOnActiveTab(
  activeTab: ActiveBrowserTabInput,
  note?: string,
): Promise<{ groupId: string; added: boolean }> {
  const { groupId } = await ensureTabLogged(activeTab);
  const added = await togglePendingTask(
    { origin: "group", groupId, url: activeTab.url },
    note,
  );
  return { groupId, added };
}

export async function setImportanceOnActiveTab(
  activeTab: ActiveBrowserTabInput,
  importance?: ImportanceLevel,
): Promise<{ groupId: string }> {
  const { groupId } = await ensureTabLogged(activeTab);
  await setTabImportance(
    { origin: "group", groupId, url: activeTab.url },
    importance,
  );
  return { groupId };
}

export async function setExpiryOnActiveTab(
  activeTab: ActiveBrowserTabInput,
  expiresAt?: number,
): Promise<{ groupId: string }> {
  const { groupId } = await ensureTabLogged(activeTab);
  await setTabExpiry(
    { origin: "group", groupId, url: activeTab.url },
    expiresAt,
  );
  return { groupId };
}

export async function deleteTemporaryItemNow(
  target: TemporaryItemTarget,
): Promise<void> {
  if (target.kind === "group") {
    const groups = await storage.get("tabGroups");
    await storage.set(
      "tabGroups",
      groups.filter((g) => g.id !== target.groupId),
    );
    requestExpiryAlarmSync();
    return;
  }

  if (target.kind === "group-tab") {
    const groups = await storage.get("tabGroups");
    const updated = groups
      .map((g) =>
        g.id === target.groupId
          ? { ...g, tabs: g.tabs.filter((t) => t.url !== target.url) }
          : g,
      )
      .filter((g) => g.tabs.length > 0);
    await storage.set("tabGroups", updated);
    requestExpiryAlarmSync();
    return;
  }

  const sessions = await storage.get("sessions");
  const updated = sessions.map((s) => {
    if (s.id !== target.sessionId) return s;
    const sources = getSessionSources(s);
    if (target.kind === "session-group") {
      const nextSources = sources.filter(
        (src) => src.sessionGroupId !== target.sessionGroupId,
      );
      return {
        ...s,
        sourceGroups: (s.sourceGroups ?? []).filter(
          (sg) => sg.id !== target.sessionGroupId,
        ),
        sources: nextSources,
        tabCount: nextSources.length,
      };
    }
    const nextSources = sources.filter((src) => src.url !== target.url);
    return {
      ...s,
      sources: nextSources,
      tabCount: nextSources.length,
    };
  });
  await storage.set("sessions", updated);
  requestExpiryAlarmSync();
}

// ── Manual Session Regrouping Pure Helpers ────────────────────────────────────

export function createSessionGroup(
  session: Session,
  title: string,
  expiresAt?: number,
): Session {
  const trimmed = title.trim();
  if (!trimmed) return session;
  const newGroup: SessionTabGroup = {
    id: crypto.randomUUID(),
    title: trimmed,
    createdAt: Date.now(),
    expiresAt,
  };
  return {
    ...session,
    sources: getSessionSources(session),
    sourceGroups: [...(session.sourceGroups ?? []), newGroup],
  };
}

export function renameSessionGroup(
  session: Session,
  groupId: string,
  title: string,
): Session {
  const trimmed = title.trim();
  if (!trimmed) return session;
  return {
    ...session,
    sourceGroups: (session.sourceGroups ?? []).map((sg) =>
      sg.id === groupId ? { ...sg, title: trimmed } : sg,
    ),
  };
}

export function deleteSessionGroup(
  session: Session,
  groupId: string,
  deleteTabsAlso: boolean = false,
): Session {
  const sources = getSessionSources(session);
  const nextSources = deleteTabsAlso
    ? sources.filter((s) => s.sessionGroupId !== groupId)
    : sources.map((s) =>
        s.sessionGroupId === groupId ? { ...s, sessionGroupId: undefined } : s,
      );
  return {
    ...session,
    sourceGroups: (session.sourceGroups ?? []).filter((sg) => sg.id !== groupId),
    sources: nextSources,
    tabCount: nextSources.length,
  };
}

export function assignSourceToSessionGroup(
  session: Session,
  sourceUrl: string,
  targetGroupId?: string,
  insertBeforeUrl?: string,
): Session {
  const existing = getSessionSources(session);
  const movedItem = existing.find((s) => s.url === sourceUrl);
  if (!movedItem) return session;

  const updatedItem: ResearchSource = {
    ...movedItem,
    sessionGroupId: targetGroupId,
  };
  const remaining = existing.filter((s) => s.url !== sourceUrl);

  if (insertBeforeUrl && insertBeforeUrl !== sourceUrl) {
    const targetIdx = remaining.findIndex((s) => s.url === insertBeforeUrl);
    if (targetIdx >= 0) {
      remaining.splice(targetIdx, 0, updatedItem);
      return { ...session, sources: remaining, tabCount: remaining.length };
    }
  }

  remaining.push(updatedItem);
  return { ...session, sources: remaining, tabCount: remaining.length };
}

export function addOrAssignTabsToSessionGroup(
  session: Session,
  incoming: (CapturedTab | ResearchSource | TabInfo)[],
  extraEntries: CaptureEntry[] = [],
  targetGroupId?: string,
): { session: Session; addedCount: number } {
  const tagged = incoming.map((t) => ({
    ...t,
    sessionGroupId: targetGroupId,
  }));
  const merged = mergeSourcesIntoSession(session, tagged, extraEntries);
  if (!targetGroupId) return merged;

  const incomingUrls = new Set(incoming.map((t) => t.url));
  const nextSources = getSessionSources(merged.session).map((s) =>
    incomingUrls.has(s.url) ? { ...s, sessionGroupId: targetGroupId } : s,
  );
  return {
    addedCount: merged.addedCount,
    session: {
      ...merged.session,
      sources: nextSources,
      tabCount: nextSources.length,
    },
  };
}

// ── Aggregators ───────────────────────────────────────────────────────────────

export function collectPendingTaskItems(
  tabGroups: TabGroup[],
  sessions: Session[],
): PendingTaskItem[] {
  const items: PendingTaskItem[] = [];

  for (const group of tabGroups) {
    for (const tab of group.tabs) {
      if (!tab.pendingTask) continue;
      items.push({
        key: `group::${group.id}::${tab.url}`,
        target: { origin: "group", groupId: group.id, url: tab.url },
        containerTitle: group.title,
        title: tab.title,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
        pendingTask: tab.pendingTask,
        importance: tab.importance,
        expiresAt: tab.expiresAt ?? group.expiresAt,
      });
    }
  }

  for (const session of sessions) {
    const groupMap = new Map<string, SessionTabGroup>(
      (session.sourceGroups ?? []).map((sg) => [sg.id, sg]),
    );
    for (const src of getSessionSources(session)) {
      if (!src.pendingTask) continue;
      const sg = src.sessionGroupId ? groupMap.get(src.sessionGroupId) : undefined;
      items.push({
        key: `session::${session.id}::${src.url}`,
        target: { origin: "session", sessionId: session.id, url: src.url },
        containerTitle: sg ? `${session.title} / ${sg.title}` : session.title,
        title: src.title,
        url: src.url,
        favIconUrl: src.favIconUrl,
        pendingTask: src.pendingTask,
        importance: src.importance,
        expiresAt: src.expiresAt ?? sg?.expiresAt,
      });
    }
  }

  return items.sort((a, b) => {
    const aDone = a.pendingTask.done ? 1 : 0;
    const bDone = b.pendingTask.done ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    return b.pendingTask.addedAt - a.pendingTask.addedAt;
  });
}

export function collectImportantTabItems(
  tabGroups: TabGroup[],
  sessions: Session[],
): ImportantTabItem[] {
  const items: ImportantTabItem[] = [];

  for (const group of tabGroups) {
    for (const tab of group.tabs) {
      if (!tab.importance) continue;
      items.push({
        key: `group::${group.id}::${tab.url}`,
        target: { origin: "group", groupId: group.id, url: tab.url },
        containerTitle: group.title,
        title: tab.title,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
        importance: tab.importance,
        pendingTask: tab.pendingTask,
        expiresAt: tab.expiresAt ?? group.expiresAt,
        capturedAt: tab.capturedAt,
      });
    }
  }

  for (const session of sessions) {
    const groupMap = new Map<string, SessionTabGroup>(
      (session.sourceGroups ?? []).map((sg) => [sg.id, sg]),
    );
    for (const src of getSessionSources(session)) {
      if (!src.importance) continue;
      const sg = src.sessionGroupId ? groupMap.get(src.sessionGroupId) : undefined;
      items.push({
        key: `session::${session.id}::${src.url}`,
        target: { origin: "session", sessionId: session.id, url: src.url },
        containerTitle: sg ? `${session.title} / ${sg.title}` : session.title,
        title: src.title,
        url: src.url,
        favIconUrl: src.favIconUrl,
        importance: src.importance,
        pendingTask: src.pendingTask,
        expiresAt: src.expiresAt ?? sg?.expiresAt,
        capturedAt: src.capturedAt ?? session.createdAt,
      });
    }
  }

  return items.sort((a, b) => {
    if (b.importance !== a.importance) return b.importance - a.importance;
    return b.capturedAt - a.capturedAt;
  });
}

export function collectTemporaryResearchItems(
  tabGroups: TabGroup[],
  sessions: Session[],
): TemporaryResearchItem[] {
  const items: TemporaryResearchItem[] = [];

  for (const group of tabGroups) {
    if (group.expiresAt) {
      items.push({
        key: `group::${group.id}`,
        target: { kind: "group", groupId: group.id },
        label: group.title,
        subtitle: `Tab Group (${group.tabs.length} tabs)`,
        tabCount: group.tabs.length,
        expiresAt: group.expiresAt,
      });
    }
    for (const tab of group.tabs) {
      if (!tab.expiresAt) continue;
      items.push({
        key: `group-tab::${group.id}::${tab.url}`,
        target: { kind: "group-tab", groupId: group.id, url: tab.url },
        label: tab.title,
        subtitle: `Tab in "${group.title}"`,
        url: tab.url,
        expiresAt: tab.expiresAt,
      });
    }
  }

  for (const session of sessions) {
    const sources = getSessionSources(session);
    for (const sg of session.sourceGroups ?? []) {
      if (!sg.expiresAt) continue;
      const count = sources.filter((s) => s.sessionGroupId === sg.id).length;
      items.push({
        key: `session-group::${session.id}::${sg.id}`,
        target: {
          kind: "session-group",
          sessionId: session.id,
          sessionGroupId: sg.id,
        },
        label: sg.title,
        subtitle: `Group in "${session.title}" (${count} tabs)`,
        tabCount: count,
        expiresAt: sg.expiresAt,
      });
    }
    for (const src of sources) {
      if (!src.expiresAt) continue;
      items.push({
        key: `session-source::${session.id}::${src.url}`,
        target: {
          kind: "session-source",
          sessionId: session.id,
          url: src.url,
        },
        label: src.title,
        subtitle: `Source in "${session.title}"`,
        url: src.url,
        expiresAt: src.expiresAt,
      });
    }
  }

  return items.sort((a, b) => a.expiresAt - b.expiresAt);
}

// ── Temporary Research Automatic Expiration ───────────────────────────────────

export interface ExpiryPurgeResult {
  tabGroups: TabGroup[];
  sessions: Session[];
  reminders: ResearchReminder[];
  groupsChanged: boolean;
  sessionsChanged: boolean;
  remindersChanged: boolean;
  purgedCount: number;
}

/** Pure function removing expired temporary tabs and groups when their timeline hits. */
export function filterExpiredData(
  tabGroups: TabGroup[],
  sessions: Session[],
  reminders: ResearchReminder[],
  now: number = Date.now(),
): ExpiryPurgeResult {
  let purgedCount = 0;
  let groupsChanged = false;
  let sessionsChanged = false;

  const expiredGroupIds = new Set<string>();
  const nextTabGroups: TabGroup[] = [];

  for (const group of tabGroups) {
    if (group.expiresAt && group.expiresAt <= now) {
      groupsChanged = true;
      expiredGroupIds.add(group.id);
      purgedCount += 1 + group.tabs.length;
      continue;
    }

    const hadTabs = group.tabs.length > 0;
    const survivingTabs = group.tabs.filter((tab) => {
      if (tab.expiresAt && tab.expiresAt <= now) {
        groupsChanged = true;
        purgedCount += 1;
        return false;
      }
      return true;
    });

    if (hadTabs && survivingTabs.length === 0) {
      groupsChanged = true;
      expiredGroupIds.add(group.id);
      continue;
    }

    nextTabGroups.push(
      survivingTabs.length === group.tabs.length
        ? group
        : { ...group, tabs: survivingTabs },
    );
  }

  const nextSessions: Session[] = sessions.map((session) => {
    const sourceGroups = session.sourceGroups ?? [];
    const expiredSessionGroupIds = new Set<string>();
    const survivingSourceGroups = sourceGroups.filter((sg) => {
      if (sg.expiresAt && sg.expiresAt <= now) {
        expiredSessionGroupIds.add(sg.id);
        purgedCount += 1;
        return false;
      }
      return true;
    });

    const sources = getSessionSources(session);
    const survivingSources = sources.filter((src) => {
      const groupExpired =
        Boolean(src.sessionGroupId) &&
        expiredSessionGroupIds.has(src.sessionGroupId!);
      const tabExpired = Boolean(src.expiresAt && src.expiresAt <= now);
      if (groupExpired || tabExpired) {
        purgedCount += 1;
        return false;
      }
      return true;
    });

    const sourceGroupsModified =
      survivingSourceGroups.length !== sourceGroups.length;
    const sourcesModified = survivingSources.length !== sources.length;

    if (!sourceGroupsModified && !sourcesModified) {
      return session;
    }

    sessionsChanged = true;
    return {
      ...session,
      sourceGroups:
        survivingSourceGroups.length > 0 ? survivingSourceGroups : undefined,
      sources: survivingSources,
      tabCount: survivingSources.length,
      tabs: undefined,
    };
  });

  let remindersChanged = false;
  let nextReminders = reminders;

  if (groupsChanged || sessionsChanged) {
    const survivingUrls = new Set<string>();
    for (const g of nextTabGroups) {
      for (const t of g.tabs) survivingUrls.add(t.url);
    }
    for (const s of nextSessions) {
      for (const src of getSessionSources(s)) survivingUrls.add(src.url);
    }

    nextReminders = reminders.filter((r) => {
      if (r.status !== "scheduled") return true;
      if (r.targetType === "group" && r.groupId && expiredGroupIds.has(r.groupId)) {
        remindersChanged = true;
        return false;
      }
      if (r.targetType === "tab" && r.tabUrl && !survivingUrls.has(r.tabUrl)) {
        remindersChanged = true;
        return false;
      }
      return true;
    });
  }

  return {
    tabGroups: nextTabGroups,
    sessions: nextSessions,
    reminders: nextReminders,
    groupsChanged,
    sessionsChanged,
    remindersChanged,
    purgedCount,
  };
}

export function collectNextExpiryTimestamp(
  tabGroups: TabGroup[],
  sessions: Session[],
): number | null {
  let earliest: number | null = null;
  const consider = (ts?: number) => {
    if (typeof ts !== "number" || !Number.isFinite(ts)) return;
    if (earliest === null || ts < earliest) earliest = ts;
  };

  for (const g of tabGroups) {
    consider(g.expiresAt);
    for (const t of g.tabs) consider(t.expiresAt);
  }
  for (const s of sessions) {
    for (const sg of s.sourceGroups ?? []) consider(sg.expiresAt);
    for (const src of getSessionSources(s)) consider(src.expiresAt);
  }
  return earliest;
}

export async function purgeExpiredResearch(now: number = Date.now()): Promise<{
  changed: boolean;
  purgedCount: number;
  tabGroups: TabGroup[];
  sessions: Session[];
}> {
  const [tabGroups, sessions, reminders] = await Promise.all([
    storage.get("tabGroups"),
    storage.get("sessions"),
    storage.get("reminders"),
  ]);

  const result = filterExpiredData(tabGroups, sessions, reminders, now);

  if (result.groupsChanged) {
    await storage.set("tabGroups", result.tabGroups);
  }
  if (result.sessionsChanged) {
    await storage.set("sessions", result.sessions);
  }
  if (result.remindersChanged) {
    await storage.set("reminders", result.reminders);
  }

  const changed =
    result.groupsChanged || result.sessionsChanged || result.remindersChanged;

  if (changed) {
    requestExpiryAlarmSync();
  }

  return {
    changed,
    purgedCount: result.purgedCount,
    tabGroups: result.tabGroups,
    sessions: result.sessions,
  };
}
