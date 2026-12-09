import type {
  CapturedTab,
  CaptureEntry,
  CaptureEntryKind,
  TabGroup,
} from "./types";
import { storage } from "./storage";

export interface EntryKindMeta {
  kind: CaptureEntryKind;
  label: string;
  shortLabel: string;
  badgeClass: string;
  placeholder: string;
}

export const ENTRY_KIND_META: Record<CaptureEntryKind, EntryKindMeta> = {
  decision: {
    kind: "decision",
    label: "Decision",
    shortLabel: "Decision",
    badgeClass: "badge-accent",
    placeholder: "Record a decision made from this research...",
  },
  note: {
    kind: "note",
    label: "Note",
    shortLabel: "Note",
    badgeClass: "badge-neutral",
    placeholder: "Add a research note...",
  },
  learning: {
    kind: "learning",
    label: "Key Learning",
    shortLabel: "Learning",
    badgeClass: "badge-success",
    placeholder: "Capture a key takeaway or finding...",
  },
  blocker: {
    kind: "blocker",
    label: "Blocker / Follow-up",
    shortLabel: "Blocker",
    badgeClass: "badge-warning",
    placeholder: "Note an open blocker or follow-up needed...",
  },
};

export const ENTRY_KINDS: CaptureEntryKind[] = [
  "decision",
  "note",
  "learning",
  "blocker",
];

/** Local calendar day key YYYY-MM-DD for rolling daily auto-capture groups. */
export function getLocalDateKey(ts: number = Date.now()): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function formatAutoCaptureGroupTitle(ts: number = Date.now()): string {
  const dateLabel = new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  return `Auto-Captured - ${dateLabel}`;
}

/** Normalize a domain/hostname string entered in exclusions settings. */
export function normalizeDomainPattern(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  try {
    const withProtocol = trimmed.includes("://") ? trimmed : `https://${trimmed}`;
    return new URL(withProtocol).hostname.replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^www\./, "").split("/")[0] || "";
  }
}

/** Check whether a URL is eligible for continuous auto-capture. */
export function isAutoCapturableUrl(
  url: string,
  excludedDomains: string[] = [],
): boolean {
  if (!url) return false;
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return false;
  }

  let hostname = "";
  try {
    hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }

  for (const rawPattern of excludedDomains) {
    const pattern = normalizeDomainPattern(rawPattern);
    if (!pattern) continue;
    if (hostname === pattern || hostname.endsWith(`.${pattern}`)) {
      return false;
    }
  }

  return true;
}

export function createCaptureEntry(
  kind: CaptureEntryKind,
  text: string,
): CaptureEntry {
  return {
    id: crypto.randomUUID(),
    kind,
    text: text.trim(),
    createdAt: Date.now(),
    resolved: kind === "blocker" ? false : undefined,
  };
}

export function countEntriesByKind(
  entries: CaptureEntry[] = [],
): Record<CaptureEntryKind, number> {
  const counts: Record<CaptureEntryKind, number> = {
    decision: 0,
    note: 0,
    learning: 0,
    blocker: 0,
  };
  for (const entry of entries) {
    if (counts[entry.kind] !== undefined) {
      counts[entry.kind] += 1;
    }
  }
  return counts;
}

/** Find today's rolling auto-capture group if present. */
export function findTodayAutoCaptureGroup(
  groups: TabGroup[],
  ts: number = Date.now(),
): TabGroup | undefined {
  const today = getLocalDateKey(ts);
  return groups.find((g) => g.isAutoCaptured && g.autoCaptureDate === today);
}

/** Pure helper: append a tab into today's rolling auto-capture group, or update its title if already logged. */
export function upsertAutoCapturedTabInGroups(
  groups: TabGroup[],
  tab: Omit<CapturedTab, "capturedAt"> & { capturedAt?: number },
): { groups: TabGroup[]; groupId: string; added: boolean; updatedTitle: boolean } {
  const now = tab.capturedAt ?? Date.now();
  const today = getLocalDateKey(now);
  const existingGroup = groups.find(
    (g) => g.isAutoCaptured && g.autoCaptureDate === today,
  );

  if (existingGroup) {
    const existingTabIndex = existingGroup.tabs.findIndex(
      (t) => t.url === tab.url,
    );
    if (existingTabIndex >= 0) {
      const existingTab = existingGroup.tabs[existingTabIndex];
      const nextTitle = tab.title?.trim();
      if (
        nextTitle &&
        nextTitle !== existingTab.title &&
        nextTitle !== tab.url
      ) {
        const updatedTabs = existingGroup.tabs.map((t, i) =>
          i === existingTabIndex
            ? {
                ...t,
                title: nextTitle,
                favIconUrl: tab.favIconUrl ?? t.favIconUrl,
              }
            : t,
        );
        const nextGroups = groups.map((g) =>
          g.id === existingGroup.id ? { ...g, tabs: updatedTabs } : g,
        );
        return {
          groups: nextGroups,
          groupId: existingGroup.id,
          added: false,
          updatedTitle: true,
        };
      }
      return {
        groups,
        groupId: existingGroup.id,
        added: false,
        updatedTitle: false,
      };
    }

    const newTab: CapturedTab = {
      chromeTabId: tab.chromeTabId,
      url: tab.url,
      title: tab.title || tab.url,
      favIconUrl: tab.favIconUrl,
      windowId: tab.windowId,
      groupId: tab.groupId,
      capturedAt: now,
      entries: tab.entries,
    };

    const nextGroups = groups.map((g) =>
      g.id === existingGroup.id ? { ...g, tabs: [...g.tabs, newTab] } : g,
    );
    return {
      groups: nextGroups,
      groupId: existingGroup.id,
      added: true,
      updatedTitle: false,
    };
  }

  const newGroup: TabGroup = {
    id: crypto.randomUUID(),
    title: formatAutoCaptureGroupTitle(now),
    capturedAt: now,
    tabs: [
      {
        chromeTabId: tab.chromeTabId,
        url: tab.url,
        title: tab.title || tab.url,
        favIconUrl: tab.favIconUrl,
        windowId: tab.windowId,
        groupId: tab.groupId,
        capturedAt: now,
        entries: tab.entries,
      },
    ],
    closedOnCapture: false,
    isAutoCaptured: true,
    autoCaptureDate: today,
    entries: [],
  };

  return {
    groups: [newGroup, ...groups],
    groupId: newGroup.id,
    added: true,
    updatedTitle: false,
  };
}

/** Find all saved group occurrences of a URL (prioritizing today's auto-capture group, then newest). */
export function findTabLocation(
  groups: TabGroup[],
  url: string,
): { group: TabGroup; tab: CapturedTab } | null {
  const todayGroup = findTodayAutoCaptureGroup(groups);
  if (todayGroup) {
    const match = todayGroup.tabs.find((t) => t.url === url);
    if (match) return { group: todayGroup, tab: match };
  }
  for (const group of groups) {
    const match = group.tabs.find((t) => t.url === url);
    if (match) return { group, tab: match };
  }
  return null;
}

/** Ensure a browser tab is logged in storage (in an existing group or today's auto-capture group). */
export async function ensureTabLogged(tab: {
  url: string;
  title: string;
  favIconUrl?: string;
  chromeTabId?: number;
  windowId?: number;
  groupId?: number;
}): Promise<{ groups: TabGroup[]; groupId: string }> {
  const groups = await storage.get("tabGroups");
  const existing = findTabLocation(groups, tab.url);
  if (existing) {
    return { groups, groupId: existing.group.id };
  }
  const result = upsertAutoCapturedTabInGroups(groups, {
    chromeTabId: tab.chromeTabId ?? -1,
    url: tab.url,
    title: tab.title || tab.url,
    favIconUrl: tab.favIconUrl,
    windowId: tab.windowId ?? -1,
    groupId: tab.groupId ?? -1,
  });
  await storage.set("tabGroups", result.groups);
  return { groups: result.groups, groupId: result.groupId };
}

/** Add a CaptureEntry to a TabGroup. */
export async function addEntryToGroup(
  groupId: string,
  kind: CaptureEntryKind,
  text: string,
): Promise<TabGroup[]> {
  const trimmed = text.trim();
  if (!trimmed) return storage.get("tabGroups");

  const entry = createCaptureEntry(kind, trimmed);
  const groups = await storage.get("tabGroups");
  const updated = groups.map((g) =>
    g.id === groupId ? { ...g, entries: [entry, ...(g.entries ?? [])] } : g,
  );
  await storage.set("tabGroups", updated);
  return updated;
}

/** Toggle resolved state of a group-level blocker/follow-up entry. */
export async function toggleGroupEntryResolved(
  groupId: string,
  entryId: string,
): Promise<TabGroup[]> {
  const groups = await storage.get("tabGroups");
  const updated = groups.map((g) => {
    if (g.id !== groupId) return g;
    return {
      ...g,
      entries: (g.entries ?? []).map((e) =>
        e.id === entryId
          ? { ...e, resolved: !e.resolved, updatedAt: Date.now() }
          : e,
      ),
    };
  });
  await storage.set("tabGroups", updated);
  return updated;
}

/** Delete a group-level CaptureEntry. */
export async function deleteGroupEntry(
  groupId: string,
  entryId: string,
): Promise<TabGroup[]> {
  const groups = await storage.get("tabGroups");
  const updated = groups.map((g) => {
    if (g.id !== groupId) return g;
    return {
      ...g,
      entries: (g.entries ?? []).filter((e) => e.id !== entryId),
    };
  });
  await storage.set("tabGroups", updated);
  return updated;
}

/** Add a CaptureEntry to a specific tab within a TabGroup. */
export async function addEntryToTab(
  groupId: string,
  tabUrl: string,
  kind: CaptureEntryKind,
  text: string,
): Promise<TabGroup[]> {
  const trimmed = text.trim();
  if (!trimmed) return storage.get("tabGroups");

  const entry = createCaptureEntry(kind, trimmed);
  const groups = await storage.get("tabGroups");
  const updated = groups.map((g) => {
    if (g.id !== groupId) return g;
    return {
      ...g,
      tabs: g.tabs.map((t) =>
        t.url === tabUrl
          ? { ...t, entries: [entry, ...(t.entries ?? [])] }
          : t,
      ),
    };
  });
  await storage.set("tabGroups", updated);
  return updated;
}

/** Toggle resolved state of a tab-level blocker/follow-up entry. */
export async function toggleTabEntryResolved(
  groupId: string,
  tabUrl: string,
  entryId: string,
): Promise<TabGroup[]> {
  const groups = await storage.get("tabGroups");
  const updated = groups.map((g) => {
    if (g.id !== groupId) return g;
    return {
      ...g,
      tabs: g.tabs.map((t) => {
        if (t.url !== tabUrl) return t;
        return {
          ...t,
          entries: (t.entries ?? []).map((e) =>
            e.id === entryId
              ? { ...e, resolved: !e.resolved, updatedAt: Date.now() }
              : e,
          ),
        };
      }),
    };
  });
  await storage.set("tabGroups", updated);
  return updated;
}

/** Delete a tab-level CaptureEntry. */
export async function deleteTabEntry(
  groupId: string,
  tabUrl: string,
  entryId: string,
): Promise<TabGroup[]> {
  const groups = await storage.get("tabGroups");
  const updated = groups.map((g) => {
    if (g.id !== groupId) return g;
    return {
      ...g,
      tabs: g.tabs.map((t) => {
        if (t.url !== tabUrl) return t;
        return {
          ...t,
          entries: (t.entries ?? []).filter((e) => e.id !== entryId),
        };
      }),
    };
  });
  await storage.set("tabGroups", updated);
  return updated;
}

/** Add a CaptureEntry directly for the currently active browser tab (logs tab if not saved yet). */
export async function addEntryToActiveTab(
  tab: {
    url: string;
    title: string;
    favIconUrl?: string;
    chromeTabId?: number;
    windowId?: number;
    groupId?: number;
  },
  kind: CaptureEntryKind,
  text: string,
): Promise<{ groups: TabGroup[]; groupId: string }> {
  const { groupId } = await ensureTabLogged(tab);
  const groups = await addEntryToTab(groupId, tab.url, kind, text);
  return { groups, groupId };
}
