import { useState, useEffect, useCallback } from "react";
import type {
  AiProvider,
  CaptureEntryKind,
  ImportanceLevel,
  ResearchReminder,
  Session,
  TabGroup,
} from "../shared/types";
import { storage, subscribeStorageChanges } from "../shared/storage";
import {
  addEntryToActiveTab,
  addEntryToGroup,
  addEntryToTab,
  deleteGroupEntry,
  deleteTabEntry,
  ensureTabLogged,
  findTabLocation,
  findTodayAutoCaptureGroup,
  isAutoCapturableUrl,
  toggleGroupEntryResolved,
  toggleTabEntryResolved,
} from "../shared/capture";
import {
  IMPORTANCE_LEVELS,
  IMPORTANCE_META,
  collectImportantTabItems,
  collectPendingTaskItems,
  formatExpiryRemaining,
  purgeExpiredResearch,
  setImportanceOnActiveTab,
  togglePendingTaskOnActiveTab,
} from "../shared/workspace";
import { openAppPage } from "../shared/navigation";
import { resumeReminder, snoozeReminder, updateReminderStatus } from "../shared/reminders";
import { CaptureEntriesPanel } from "../components/CaptureEntriesPanel";
import { IntelligencePanel } from "../components/IntelligencePanel";
import { RemindersPanel } from "../components/RemindersPanel";
import { ReminderModal, type ReminderTarget } from "../components/ReminderModal";
import { TemporaryModal, type TemporaryModalTarget } from "../components/TemporaryModal";
import {
  ImportantTabsHub,
  PendingTasksHub,
} from "../components/WorkspaceHubPanels";
import { SettingsModal } from "../components/SettingsModal";
import type { IntelligenceCitation } from "../shared/intelligence";

type SidePanelTab = "capture" | "tasks" | "important" | "ask" | "reminders";
type CaptureTargetScope = "tab" | "group";

interface ActiveTabSnapshot {
  chromeTabId?: number;
  windowId?: number;
  groupId?: number;
  url: string;
  title: string;
  favIconUrl?: string;
}

export function SidePanel() {
  const [activeNav, setActiveNav] = useState<SidePanelTab>("capture");
  const [targetScope, setTargetScope] = useState<CaptureTargetScope>("tab");
  const [tabGroups, setTabGroups] = useState<TabGroup[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(false);
  const [excludedDomains, setExcludedDomains] = useState<string[]>([]);
  const [aiProvider, setAiProvider] = useState<AiProvider>("openrouter");
  const [openRouterApiKey, setOpenRouterApiKey] = useState<string | null>(null);
  const [openRouterModel, setOpenRouterModel] = useState("openai/gpt-4o");
  const [geminiApiKey, setGeminiApiKey] = useState<string | null>(null);
  const [geminiModel, setGeminiModel] = useState("gemini-3.5-flash-lite");
  const [reminders, setReminders] = useState<ResearchReminder[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTabSnapshot | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [reminderTarget, setReminderTarget] = useState<ReminderTarget | null>(null);
  const [reminderDefaultNote, setReminderDefaultNote] = useState("");
  const [tempTarget, setTempTarget] = useState<TemporaryModalTarget | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const loadStorageData = useCallback(async () => {
    await purgeExpiredResearch();
    const all = await storage.getAll();
    setTabGroups(all.tabGroups);
    setSessions(all.sessions);
    setAutoCaptureEnabled(all.autoCaptureEnabled);
    setExcludedDomains(all.excludedDomains);
    setAiProvider(all.aiProvider);
    setOpenRouterApiKey(all.openRouterApiKey);
    setOpenRouterModel(all.openRouterModel);
    setGeminiApiKey(all.geminiApiKey);
    setGeminiModel(all.geminiModel);
    setReminders(all.reminders);

    setSelectedGroupId((prev) => {
      if (prev && all.tabGroups.some((g) => g.id === prev)) return prev;
      const todayGroup = findTodayAutoCaptureGroup(all.tabGroups);
      return todayGroup?.id ?? all.tabGroups[0]?.id ?? "";
    });
  }, []);

  const refreshActiveTab = useCallback(async () => {
    if (typeof chrome !== "undefined" && chrome.tabs?.query) {
      try {
        const [tab] = await chrome.tabs.query({
          active: true,
          lastFocusedWindow: true,
        });
        if (tab?.url) {
          setActiveTab({
            chromeTabId: tab.id,
            windowId: tab.windowId,
            groupId: tab.groupId,
            url: tab.url,
            title: tab.title || tab.url,
            favIconUrl: tab.favIconUrl,
          });
          return;
        }
      } catch {
        // ignore
      }
    }
    setActiveTab({
      url: "https://react.dev/reference/react",
      title: "React Reference Overview - React",
    });
  }, []);

  useEffect(() => {
    loadStorageData();
    refreshActiveTab();

    const unsubStorage = subscribeStorageChanges(() => {
      void loadStorageData();
    });

    if (typeof chrome !== "undefined" && chrome.tabs) {
      const onActivated = () => void refreshActiveTab();
      const onUpdated = (
        _tabId: number,
        changeInfo: chrome.tabs.OnUpdatedInfo,
        tab: chrome.tabs.Tab,
      ) => {
        if (tab.active && (changeInfo.status === "complete" || changeInfo.title || changeInfo.url)) {
          void refreshActiveTab();
        }
      };
      chrome.tabs.onActivated.addListener(onActivated);
      chrome.tabs.onUpdated.addListener(onUpdated);
      return () => {
        unsubStorage();
        chrome.tabs.onActivated.removeListener(onActivated);
        chrome.tabs.onUpdated.removeListener(onUpdated);
      };
    }

    return unsubStorage;
  }, [loadStorageData, refreshActiveTab]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  const handleToggleAutoCapture = async (enabled: boolean) => {
    setAutoCaptureEnabled(enabled);
    await storage.set("autoCaptureEnabled", enabled);
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        { action: "SET_AUTO_CAPTURE", payload: { enabled } },
        () => {
          void chrome.runtime.lastError;
          void loadStorageData();
        },
      );
    }
  };

  const handleLogCurrentTab = async () => {
    if (!activeTab || !isAutoCapturableUrl(activeTab.url, [])) {
      showToast("Current tab URL cannot be logged.");
      return;
    }
    await ensureTabLogged(activeTab);
    await loadStorageData();
    showToast("Tab logged to today's Auto-Captured group.");
  };

  const activeTabLocation = activeTab
    ? findTabLocation(tabGroups, activeTab.url)
    : null;
  const selectedGroup =
    tabGroups.find((g) => g.id === selectedGroupId) ?? tabGroups[0] ?? null;
  const todayAutoGroup = findTodayAutoCaptureGroup(tabGroups);
  const dueReminders = reminders.filter((r) => r.status === "due");
  const activeReminderCount = reminders.filter(
    (r) => r.status === "due" || r.status === "scheduled",
  ).length;
  const activePendingTasksCount = collectPendingTaskItems(
    tabGroups,
    sessions,
  ).filter((i) => !i.pendingTask.done).length;
  const importantTabsCount = collectImportantTabItems(
    tabGroups,
    sessions,
  ).length;

  const isCurrentTabCapturable = Boolean(
    activeTab && isAutoCapturableUrl(activeTab.url, []),
  );

  const handleAddTabEntry = async (kind: CaptureEntryKind, text: string) => {
    if (!activeTab || !isCurrentTabCapturable) {
      showToast("Open an http/https webpage to attach tab notes or switch to Tab Group.");
      return;
    }
    if (activeTabLocation) {
      await addEntryToTab(activeTabLocation.group.id, activeTab.url, kind, text);
    } else {
      await addEntryToActiveTab(activeTab, kind, text);
    }
    await loadStorageData();
  };

  const handleAddGroupEntry = async (kind: CaptureEntryKind, text: string) => {
    if (!selectedGroup) return;
    await addEntryToGroup(selectedGroup.id, kind, text);
    await loadStorageData();
  };

  const openTabReminderModal = async () => {
    if (!activeTab || !isCurrentTabCapturable) {
      showToast("Open an http/https webpage to schedule a tab reminder.");
      return;
    }
    let groupId = activeTabLocation?.group.id;
    if (!groupId) {
      const ensured = await ensureTabLogged(activeTab);
      groupId = ensured.groupId;
      await loadStorageData();
    }
    setReminderDefaultNote("");
    setReminderTarget({
      targetType: "tab",
      targetId: groupId,
      groupId,
      tabUrl: activeTab.url,
      title: activeTab.title,
    });
  };

  const openGroupReminderModal = () => {
    if (!selectedGroup) {
      showToast("Capture or select a tab group first.");
      return;
    }
    setReminderDefaultNote("");
    setReminderTarget({
      targetType: "group",
      targetId: selectedGroup.id,
      groupId: selectedGroup.id,
      title: selectedGroup.title,
    });
  };

  const handleScheduleFromCitation = (
    citation: IntelligenceCitation,
    defaultNote: string,
  ) => {
    setReminderDefaultNote(defaultNote);
    if (citation.url) {
      setReminderTarget({
        targetType: "tab",
        targetId: citation.groupId || citation.sessionId || citation.url,
        groupId: citation.groupId,
        sessionId: citation.sessionId,
        tabUrl: citation.url,
        title: citation.title,
      });
    } else if (citation.groupId) {
      setReminderTarget({
        targetType: "group",
        targetId: citation.groupId,
        groupId: citation.groupId,
        title: citation.title,
      });
    } else if (citation.sessionId) {
      setReminderTarget({
        targetType: "session",
        targetId: citation.sessionId,
        sessionId: citation.sessionId,
        title: citation.title,
      });
    }
  };

  return (
    <div
      style={{
        minHeight: "100%",
        padding: 14,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      {/* Top Bar */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h1 style={{ fontSize: 16, fontWeight: 700 }}>Research Brain</h1>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => setIsSettingsOpen(true)}
            title="Settings"
          >
            Settings
          </button>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => openAppPage()}
          >
            Full App
          </button>
        </div>
      </header>

      {/* Auto-Capture Toggle Strip */}
      <div
        style={{
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: "8px 12px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div>
          <div style={{ fontSize: 12, fontWeight: 600 }}>Auto-Capture</div>
          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
            {autoCaptureEnabled
              ? `Logging browsed tabs (${todayAutoGroup?.tabs.length ?? 0} today)`
              : "Paused - toggle on to log tabs automatically"}
          </div>
        </div>
        <button
          type="button"
          className={`toggle-pill ${autoCaptureEnabled ? "active" : ""}`}
          onClick={() => handleToggleAutoCapture(!autoCaptureEnabled)}
          style={{ padding: "4px 10px" }}
        >
          <span className={`status-dot ${autoCaptureEnabled ? "active" : ""}`} />
          {autoCaptureEnabled ? "ON" : "OFF"}
        </button>
      </div>

      {/* Due Reminder Banner */}
      {dueReminders.length > 0 && (
        <div
          style={{
            background: "var(--warning-subtle)",
            border: "1px solid var(--warning-border)",
            borderRadius: "var(--radius)",
            padding: "10px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="badge badge-warning">Reminder Due</span>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>
              {dueReminders[0].title}
            </span>
          </div>
          {dueReminders[0].note && (
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {dueReminders[0].note}
            </div>
          )}
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="btn-primary btn-xs"
              onClick={async () => {
                const res = await resumeReminder(dueReminders[0]);
                await loadStorageData();
                showToast(res.message);
              }}
            >
              Resume
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={async () => {
                await snoozeReminder(dueReminders[0].id, 15);
                await loadStorageData();
              }}
            >
              Snooze 15m
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={async () => {
                await updateReminderStatus(dueReminders[0].id, "dismissed");
                await loadStorageData();
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Feedback */}
      {feedback && (
        <div
          style={{
            padding: "8px 12px",
            borderRadius: "var(--radius)",
            background: "var(--success-subtle)",
            border: "1px solid var(--success-border)",
            color: "var(--success)",
            fontSize: 12,
          }}
        >
          {feedback}
        </div>
      )}

      {/* Navigation Tabs */}
      <nav
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
          gap: 4,
          background: "var(--bg-secondary)",
          padding: 4,
          borderRadius: "var(--radius)",
          border: "1px solid var(--border)",
        }}
      >
        {(
          [
            { id: "capture", label: "Capture" },
            {
              id: "tasks",
              label:
                activePendingTasksCount > 0
                  ? `Tasks (${activePendingTasksCount})`
                  : "Tasks",
            },
            {
              id: "important",
              label:
                importantTabsCount > 0
                  ? `Imp (${importantTabsCount})`
                  : "Imp",
            },
            { id: "ask", label: "Ask" },
            {
              id: "reminders",
              label:
                activeReminderCount > 0
                  ? `Remind (${activeReminderCount})`
                  : "Remind",
            },
          ] as const
        ).map((tab) => {
          const isActive = activeNav === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveNav(tab.id)}
              style={{
                padding: "6px 4px",
                fontSize: 11,
                fontWeight: 600,
                borderRadius: "var(--radius-sm)",
                background: isActive ? "var(--bg-tertiary)" : "transparent",
                color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* CAPTURE TAB */}
      {activeNav === "capture" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Scope Selector */}
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              onClick={() => setTargetScope("tab")}
              style={{
                flex: 1,
                padding: "6px 10px",
                fontSize: 12,
                fontWeight: 600,
                border: targetScope === "tab"
                  ? "1px solid var(--accent)"
                  : "1px solid var(--border)",
                background: targetScope === "tab"
                  ? "var(--accent-subtle)"
                  : "var(--bg-secondary)",
                color: targetScope === "tab"
                  ? "var(--accent-hover)"
                  : "var(--text-secondary)",
              }}
            >
              Current Tab
            </button>
            <button
              type="button"
              onClick={() => setTargetScope("group")}
              style={{
                flex: 1,
                padding: "6px 10px",
                fontSize: 12,
                fontWeight: 600,
                border: targetScope === "group"
                  ? "1px solid var(--accent)"
                  : "1px solid var(--border)",
                background: targetScope === "group"
                  ? "var(--accent-subtle)"
                  : "var(--bg-secondary)",
                color: targetScope === "group"
                  ? "var(--accent-hover)"
                  : "var(--text-secondary)",
              }}
            >
              Tab Group
            </button>
          </div>

          {targetScope === "tab" ? (
            <>
              {/* Current Active Tab Summary */}
              <div
                style={{
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.5px",
                      color: "var(--text-secondary)",
                    }}
                  >
                    Active Browser Tab
                  </span>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                    {activeTabLocation ? (
                      <span className="badge badge-success">Logged</span>
                    ) : (
                      <span className="badge badge-neutral">Not Logged</span>
                    )}
                    {activeTabLocation?.tab.importance && (
                      <span
                        className={`badge ${IMPORTANCE_META[activeTabLocation.tab.importance].badgeClass}`}
                      >
                        {IMPORTANCE_META[activeTabLocation.tab.importance].shortLabel}
                      </span>
                    )}
                    {activeTabLocation?.tab.pendingTask && (
                      <span className="badge badge-accent">Pending</span>
                    )}
                    {activeTabLocation?.tab.expiresAt && (
                      <span className="badge badge-warning">
                        {formatExpiryRemaining(activeTabLocation.tab.expiresAt)}
                      </span>
                    )}
                  </div>
                </div>

                {activeTab ? (
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                    {activeTab.favIconUrl && (
                      <img
                        src={activeTab.favIconUrl}
                        alt=""
                        style={{
                          width: 16,
                          height: 16,
                          borderRadius: 2,
                          marginTop: 2,
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: "var(--text-primary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={activeTab.title}
                      >
                        {activeTab.title}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--text-muted)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={activeTab.url}
                      >
                        {activeTab.url}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Detecting active tab...
                  </div>
                )}

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  {!activeTabLocation && isCurrentTabCapturable && (
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={handleLogCurrentTab}
                    >
                      Log Tab Now
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    disabled={!isCurrentTabCapturable}
                    onClick={async () => {
                      if (!activeTab) return;
                      const res = await togglePendingTaskOnActiveTab(activeTab);
                      await loadStorageData();
                      showToast(
                        res.added
                          ? "Added tab to Pending Tasks."
                          : "Removed tab from Pending Tasks.",
                      );
                    }}
                    style={{
                      borderColor: activeTabLocation?.tab.pendingTask
                        ? "var(--accent)"
                        : undefined,
                      color: activeTabLocation?.tab.pendingTask
                        ? "var(--accent-hover)"
                        : undefined,
                    }}
                  >
                    {activeTabLocation?.tab.pendingTask ? "Pending" : "+ Task"}
                  </button>
                  <select
                    aria-label="Tab importance level"
                    disabled={!isCurrentTabCapturable}
                    value={
                      activeTabLocation?.tab.importance
                        ? String(activeTabLocation.tab.importance)
                        : ""
                    }
                    onChange={async (e) => {
                      if (!activeTab) return;
                      const val = e.target.value;
                      await setImportanceOnActiveTab(
                        activeTab,
                        val ? (Number(val) as ImportanceLevel) : undefined,
                      );
                      await loadStorageData();
                      showToast(val ? `Marked importance ${val}/5.` : "Cleared importance.");
                    }}
                    style={{
                      width: "auto",
                      padding: "2px 6px",
                      fontSize: 11,
                      borderRadius: "var(--radius)",
                    }}
                  >
                    <option value="">Imp: -</option>
                    {IMPORTANCE_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {IMPORTANCE_META[lvl].shortLabel}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    disabled={!isCurrentTabCapturable}
                    onClick={() => {
                      if (!activeTab) return;
                      setTempTarget({
                        kind: "active-tab",
                        activeTab,
                        title: activeTab.title,
                        currentExpiresAt: activeTabLocation?.tab.expiresAt,
                      });
                    }}
                    style={{
                      borderColor: activeTabLocation?.tab.expiresAt
                        ? "var(--warning-border)"
                        : undefined,
                      color: activeTabLocation?.tab.expiresAt
                        ? "var(--warning)"
                        : undefined,
                    }}
                  >
                    Temp
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={openTabReminderModal}
                    disabled={!isCurrentTabCapturable}
                  >
                    Remind
                  </button>
                </div>
              </div>

              {/* Per-Tab Decision / Note / Learning / Blocker Capture */}
              <div
                style={{
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  padding: 12,
                }}
              >
                <CaptureEntriesPanel
                  compact
                  title="Tab Decisions, Notes & Blockers"
                  entries={activeTabLocation?.tab.entries ?? []}
                  onAdd={handleAddTabEntry}
                  onToggleResolved={
                    activeTabLocation && activeTab
                      ? async (entryId) => {
                          await toggleTabEntryResolved(
                            activeTabLocation.group.id,
                            activeTab.url,
                            entryId,
                          );
                          await loadStorageData();
                        }
                      : undefined
                  }
                  onDelete={
                    activeTabLocation && activeTab
                      ? async (entryId) => {
                          await deleteTabEntry(
                            activeTabLocation.group.id,
                            activeTab.url,
                            entryId,
                          );
                          await loadStorageData();
                        }
                      : undefined
                  }
                  emptyMessage={
                    isCurrentTabCapturable
                      ? "Add a decision, note, learning, or blocker for this tab. Adding an entry logs the tab automatically."
                      : "Switch to a web page (http/https) to capture tab notes."
                  }
                />
              </div>
            </>
          ) : (
            <>
              {/* Group Selector */}
              <div
                style={{
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.5px",
                    color: "var(--text-secondary)",
                  }}
                >
                  Target Tab Group
                </label>

                {tabGroups.length === 0 ? (
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    No tab groups yet. Capture tabs or log the active tab to start a group.
                    {isCurrentTabCapturable && (
                      <div style={{ marginTop: 8 }}>
                        <button
                          type="button"
                          className="btn-primary btn-xs"
                          onClick={handleLogCurrentTab}
                        >
                          Log Current Tab to Start Group
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <select
                      value={selectedGroup?.id ?? ""}
                      onChange={(e) => setSelectedGroupId(e.target.value)}
                      style={{ fontSize: 12, padding: "6px 10px" }}
                    >
                      {tabGroups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.title} ({g.tabs.length} tabs)
                        </option>
                      ))}
                    </select>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      <button
                        type="button"
                        className="btn-ghost btn-xs"
                        onClick={openGroupReminderModal}
                      >
                        Schedule Reminder
                      </button>
                      <button
                        type="button"
                        className="btn-ghost btn-xs"
                        onClick={() => {
                          if (!selectedGroup) return;
                          setTempTarget({
                            kind: "group",
                            groupId: selectedGroup.id,
                            title: selectedGroup.title,
                            tabCount: selectedGroup.tabs.length,
                            currentExpiresAt: selectedGroup.expiresAt,
                          });
                        }}
                        style={{
                          borderColor: selectedGroup?.expiresAt
                            ? "var(--warning-border)"
                            : undefined,
                          color: selectedGroup?.expiresAt
                            ? "var(--warning)"
                            : undefined,
                        }}
                      >
                        {selectedGroup?.expiresAt
                          ? `Temp (${formatExpiryRemaining(selectedGroup.expiresAt)})`
                          : "Temp Timer"}
                      </button>
                    </div>
                  </>
                )}
              </div>

              {selectedGroup && (
                <div
                  style={{
                    background: "var(--bg-secondary)",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius)",
                    padding: 12,
                  }}
                >
                  <CaptureEntriesPanel
                    compact
                    title="Group Decisions, Notes & Blockers"
                    entries={selectedGroup.entries ?? []}
                    onAdd={handleAddGroupEntry}
                    onToggleResolved={async (entryId) => {
                      await toggleGroupEntryResolved(selectedGroup.id, entryId);
                      await loadStorageData();
                    }}
                    onDelete={async (entryId) => {
                      await deleteGroupEntry(selectedGroup.id, entryId);
                      await loadStorageData();
                    }}
                    emptyMessage="Add decisions, notes, learnings, or blockers for this entire tab group."
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* PENDING TASKS TAB */}
      {activeNav === "tasks" && (
        <PendingTasksHub
          compact
          tabGroups={tabGroups}
          sessions={sessions}
          onRefresh={loadStorageData}
          onOpenSession={(sessionId) => openAppPage(`#session/${sessionId}`)}
          onScheduleReminder={(target) => {
            setReminderDefaultNote("");
            setReminderTarget(target);
          }}
          onFeedback={showToast}
        />
      )}

      {/* IMPORTANT TABS TAB */}
      {activeNav === "important" && (
        <ImportantTabsHub
          compact
          tabGroups={tabGroups}
          sessions={sessions}
          onRefresh={loadStorageData}
          onOpenSession={(sessionId) => openAppPage(`#session/${sessionId}`)}
          onFeedback={showToast}
        />
      )}

      {/* ASK BRAIN TAB */}
      {activeNav === "ask" && (
        <IntelligencePanel
          compact
          aiProvider={aiProvider}
          openRouterApiKey={openRouterApiKey}
          openRouterModel={openRouterModel}
          geminiApiKey={geminiApiKey}
          geminiModel={geminiModel}
          onSaveProviderConfig={async ({
            aiProvider: nextProvider,
            apiKey,
            openRouterModel: nextModel,
          }) => {
            await storage.set("aiProvider", nextProvider);
            setAiProvider(nextProvider);
            if (nextProvider === "openrouter") {
              await storage.set("openRouterApiKey", apiKey);
              setOpenRouterApiKey(apiKey);
              if (nextModel) {
                await storage.set("openRouterModel", nextModel);
                setOpenRouterModel(nextModel);
              }
              showToast("OpenRouter API key saved.");
            } else {
              await storage.set("geminiApiKey", apiKey);
              setGeminiApiKey(apiKey);
              showToast("Gemini API key saved.");
            }
          }}
          onScheduleReminderForCitation={handleScheduleFromCitation}
          onOpenSession={(sessionId) => openAppPage(`#session/${sessionId}`)}
        />
      )}

      {/* REMINDERS TAB */}
      {activeNav === "reminders" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={openTabReminderModal}
              disabled={!isCurrentTabCapturable}
              style={{ flex: 1 }}
            >
              + Remind Current Tab
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={openGroupReminderModal}
              disabled={!selectedGroup}
              style={{ flex: 1 }}
            >
              + Remind Group
            </button>
          </div>
          <RemindersPanel
            compact
            reminders={reminders}
            onRefresh={loadStorageData}
            onFeedback={showToast}
          />
        </div>
      )}

      {/* Reminder Modal */}
      <ReminderModal
        target={reminderTarget}
        defaultNote={reminderDefaultNote}
        onClose={() => setReminderTarget(null)}
        onScheduled={() => {
          void loadStorageData();
          showToast("Reminder scheduled.");
        }}
      />

      {/* Temporary Research Timer Modal */}
      <TemporaryModal
        target={tempTarget}
        onClose={() => setTempTarget(null)}
        onUpdated={(expiresAt) => {
          void loadStorageData();
          showToast(
            expiresAt
              ? "Temporary research timer set."
              : "Temporary timer cleared.",
          );
        }}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        aiProvider={aiProvider}
        openRouterApiKey={openRouterApiKey}
        openRouterModel={openRouterModel}
        geminiApiKey={geminiApiKey}
        geminiModel={geminiModel}
        excludedDomains={excludedDomains}
        autoCaptureEnabled={autoCaptureEnabled}
        onToggleAutoCapture={handleToggleAutoCapture}
        onSaveSettings={async (settings) => {
          await storage.set("aiProvider", settings.aiProvider);
          await storage.set("openRouterApiKey", settings.openRouterApiKey);
          await storage.set("openRouterModel", settings.openRouterModel);
          await storage.set("geminiApiKey", settings.geminiApiKey);
          await storage.set("geminiModel", settings.geminiModel);
          await storage.set("excludedDomains", settings.excludedDomains);
          await loadStorageData();
          showToast("Settings saved.");
        }}
      />
    </div>
  );
}
