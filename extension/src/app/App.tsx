import { useState, useEffect, useCallback, useRef } from "react";
import type {
  AiProvider,
  Session,
  TabGroup,
  CapturedTab,
  CaptureEntry,
  CaptureEntryKind,
  ImportanceLevel,
  ResearchReminder,
  TabInfo,
  CaptureResponse,
  RestoreResponse,
} from "../shared/types";
import { storage, subscribeStorageChanges } from "../shared/storage";
import { captureCurrentTabs } from "../shared/tabs";
import {
  addEntryToGroup,
  addEntryToTab,
  countEntriesByKind,
  deleteGroupEntry,
  deleteTabEntry,
  toggleGroupEntryResolved,
  toggleTabEntryResolved,
} from "../shared/capture";
import {
  IMPORTANCE_LEVELS,
  IMPORTANCE_META,
  collectImportantTabItems,
  collectPendingTaskItems,
  collectTemporaryResearchItems,
  formatExpiryRemaining,
  purgeExpiredResearch,
  setTabImportance,
  togglePendingTask,
  type TemporaryResearchItem,
} from "../shared/workspace";
import {
  resumeReminder,
  snoozeReminder,
  updateReminderStatus,
} from "../shared/reminders";
import type { IntelligenceCitation } from "../shared/intelligence";
import {
  BRAIN_DRAG_MIME,
  extractDroppedTabs,
  mergeSourcesIntoSession,
  type BrainDragPayload,
} from "../shared/session-generator";
import { CaptureEntriesPanel } from "../components/CaptureEntriesPanel";
import { IntelligencePanel } from "../components/IntelligencePanel";
import { RemindersPanel } from "../components/RemindersPanel";
import { ReminderModal, type ReminderTarget } from "../components/ReminderModal";
import { TemporaryModal, type TemporaryModalTarget } from "../components/TemporaryModal";
import {
  ImportantTabsHub,
  PendingTasksHub,
  TemporaryResearchHub,
} from "../components/WorkspaceHubPanels";
import { SettingsModal } from "../components/SettingsModal";
import { EndMyDayModal } from "./EndMyDayModal";
import { AutoClusterModal } from "./AutoClusterModal";
import { SessionDetail } from "./SessionDetail";

type View = "home" | "session-detail";
type HomeTab = "workspace" | "tasks" | "important" | "temporary";

export function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [tabGroups, setTabGroups] = useState<TabGroup[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureResult, setCaptureResult] = useState<string | null>(null);

  // Routing and active session detail
  const [view, setView] = useState<View>("home");
  const [homeTab, setHomeTab] = useState<HomeTab>("workspace");
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [tempTarget, setTempTarget] = useState<TemporaryModalTarget | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Session editing
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");

  // Tab group editing
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupTitle, setEditGroupTitle] = useState("");

  // Expanded groups, tab capture drawers & sessions
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [expandedTabKeys, setExpandedTabKeys] = useState<Set<string>>(new Set());
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [dragOverSessionId, setDragOverSessionId] = useState<string | null>(null);

  // New features state: auto-capture, settings, intelligence, reminders
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(false);
  const [excludedDomains, setExcludedDomains] = useState<string[]>([]);
  const [aiProvider, setAiProvider] = useState<AiProvider>("openrouter");
  const [openRouterApiKey, setOpenRouterApiKey] = useState<string | null>(null);
  const [openRouterModel, setOpenRouterModel] = useState("openai/gpt-4o");
  const [geminiApiKey, setGeminiApiKey] = useState<string | null>(null);
  const [geminiModel, setGeminiModel] = useState("gemini-3.5-flash-lite");
  const [reminders, setReminders] = useState<ResearchReminder[]>([]);
  const [showRemindersSection, setShowRemindersSection] = useState(false);
  const [highlightedReminderId, setHighlightedReminderId] = useState<string | null>(null);
  const [reminderTarget, setReminderTarget] = useState<ReminderTarget | null>(null);
  const [reminderDefaultNote, setReminderDefaultNote] = useState("");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const askSectionRef = useRef<HTMLDivElement | null>(null);

  // End My Day Modal state (Feature 3)
  const [isEndMyDayOpen, setIsEndMyDayOpen] = useState(false);
  const [endMyDayTabs, setEndMyDayTabs] = useState<(CapturedTab | TabInfo)[]>([]);
  const [endMyDayGroupEntries, setEndMyDayGroupEntries] = useState<CaptureEntry[]>([]);
  const [saveConfirmation, setSaveConfirmation] = useState<string | null>(null);

  // Auto-Cluster Modal state (Topic Auto-Clustering)
  const [isAutoClusterOpen, setIsAutoClusterOpen] = useState(false);
  const [autoClusterTabs, setAutoClusterTabs] = useState<(CapturedTab | TabInfo)[]>([]);

  const loadData = useCallback(async () => {
    await purgeExpiredResearch();
    const all = await storage.getAll();
    setSessions(all.sessions);
    setCurrentSessionId(all.currentSessionId);
    setTabGroups(all.tabGroups);
    setAutoCaptureEnabled(all.autoCaptureEnabled);
    setExcludedDomains(all.excludedDomains);
    setAiProvider(all.aiProvider);
    setOpenRouterApiKey(all.openRouterApiKey);
    setOpenRouterModel(all.openRouterModel);
    setGeminiApiKey(all.geminiApiKey);
    setGeminiModel(all.geminiModel);
    setReminders(all.reminders);
    setNowMs(Date.now());
  }, []);

  useEffect(() => {
    loadData();
    return subscribeStorageChanges(() => {
      void loadData();
    });
  }, [loadData]);

  // Handle hash routes: #end-my-day, #auto-cluster, #session/:id, #ask, #reminder/:id
  useEffect(() => {
    const handleHash = () => {
      const hash = window.location.hash;
      if (hash === "#end-my-day") {
        handleOpenEndMyDay();
        try {
          history.replaceState(null, "", window.location.pathname);
        } catch {
          // ignore
        }
      } else if (hash === "#auto-cluster") {
        handleOpenAutoCluster();
        try {
          history.replaceState(null, "", window.location.pathname);
        } catch {
          // ignore
        }
      } else if (hash === "#tasks") {
        setView("home");
        setHomeTab("tasks");
        setSelectedSessionId(null);
      } else if (hash === "#important") {
        setView("home");
        setHomeTab("important");
        setSelectedSessionId(null);
      } else if (hash === "#temporary") {
        setView("home");
        setHomeTab("temporary");
        setSelectedSessionId(null);
      } else if (hash === "#ask") {
        setView("home");
        setHomeTab("workspace");
        setSelectedSessionId(null);
        setTimeout(() => {
          askSectionRef.current?.scrollIntoView({ behavior: "smooth" });
        }, 50);
      } else if (hash.startsWith("#reminder/")) {
        const remId = hash.slice(10);
        setView("home");
        setSelectedSessionId(null);
        setShowRemindersSection(true);
        if (remId) setHighlightedReminderId(remId);
      } else if (hash.startsWith("#session/")) {
        const id = hash.slice(9);
        if (id) {
          setSelectedSessionId(id);
          setView("session-detail");
        }
      } else if (hash === "#home") {
        setView("home");
        setHomeTab("workspace");
        setSelectedSessionId(null);
      } else if (!hash) {
        setView("home");
        setSelectedSessionId(null);
      }
    };

    handleHash();
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, [tabGroups, sessions]);

  // ── Navigation helpers ────────────────────────────────────

  const handleSelectHomeTab = (tab: HomeTab) => {
    setHomeTab(tab);
    window.location.hash = tab === "workspace" ? "#home" : `#${tab}`;
  };

  const handleOpenSessionDetail = (id: string) => {
    setSelectedSessionId(id);
    setView("session-detail");
    window.location.hash = `#session/${id}`;
  };

  const handleBackToHome = () => {
    setView("home");
    setSelectedSessionId(null);
    window.location.hash = "";
  };

  // ── Auto-Cluster by Topic (Separate Sessions) ─────────────

  const handleOpenAutoCluster = async () => {
    const groupTabs: CapturedTab[] = [];
    for (const group of tabGroups) {
      groupTabs.push(...group.tabs);
    }

    let currentTabs: CapturedTab[] = [];
    try {
      currentTabs = await captureCurrentTabs();
    } catch {
      // not in extension context or failed
    }

    const seenUrls = new Set<string>();
    const combinedTabs: CapturedTab[] = [];

    for (const tab of [...groupTabs, ...currentTabs]) {
      if (!seenUrls.has(tab.url)) {
        seenUrls.add(tab.url);
        combinedTabs.push(tab);
      }
    }

    setAutoClusterTabs(combinedTabs);
    setIsAutoClusterOpen(true);
  };

  const handleSaveAutoClusters = async (
    newSessions: Session[],
    clearGroups: boolean,
  ) => {
    const updated = [...newSessions, ...sessions];
    await storage.set("sessions", updated);
    setSessions(updated);

    if (clearGroups) {
      await storage.set("tabGroups", []);
      setTabGroups([]);
    }

    const sessionTitles = newSessions.map((s) => s.title).join(", ");
    setSaveConfirmation(
      `✓ Created ${newSessions.length} separate topic sessions: ${sessionTitles}!`,
    );
  };

  // ── End My Day (Single Session) ───────────────────────────

  const handleOpenEndMyDay = async () => {
    const groupTabs: CapturedTab[] = [];
    const collectedGroupEntries: CaptureEntry[] = [];
    for (const group of tabGroups) {
      groupTabs.push(...group.tabs);
      if (group.entries && group.entries.length > 0) {
        collectedGroupEntries.push(...group.entries);
      }
    }

    let currentTabs: CapturedTab[] = [];
    try {
      currentTabs = await captureCurrentTabs();
    } catch {
      // not in extension context or failed
    }

    const seenUrls = new Set<string>();
    const combinedTabs: CapturedTab[] = [];

    for (const tab of [...groupTabs, ...currentTabs]) {
      if (!seenUrls.has(tab.url)) {
        seenUrls.add(tab.url);
        combinedTabs.push(tab);
      }
    }

    setEndMyDayTabs(combinedTabs);
    setEndMyDayGroupEntries(collectedGroupEntries);
    setIsEndMyDayOpen(true);
  };

  const handleSaveEndMyDaySession = async (
    newSession: Session,
    clearGroups: boolean,
  ) => {
    const updated = [newSession, ...sessions];
    await storage.set("sessions", updated);
    setSessions(updated);

    if (clearGroups) {
      await storage.set("tabGroups", []);
      setTabGroups([]);
    }

    setSaveConfirmation(
      `✓ Research Session "${newSession.title}" saved successfully!`,
    );
    // Directly open the newly created notebook
    handleOpenSessionDetail(newSession.id);
  };


  const handleUpdateSession = async (updated: Session) => {
    const newSessions = sessions.map((s) => (s.id === updated.id ? updated : s));
    await storage.set("sessions", newSessions);
    setSessions(newSessions);
  };

  const handleDropIntoSession = async (
    sessionId: string,
    dataTransfer: DataTransfer,
  ) => {
    setDragOverSessionId(null);
    const { tabs, entries } = extractDroppedTabs(dataTransfer);
    if (tabs.length === 0) return;

    const target = sessions.find((s) => s.id === sessionId);
    if (!target) return;

    const { session: updatedSession, addedCount } = mergeSourcesIntoSession(
      target,
      tabs,
      entries,
    );
    await handleUpdateSession(updatedSession);
    setSaveConfirmation(
      addedCount > 0
        ? `✓ Added ${addedCount} tab${addedCount === 1 ? "" : "s"} to "${target.title}".`
        : `All dropped tabs are already in "${target.title}".`,
    );
    setTimeout(() => setSaveConfirmation(null), 3500);
  };

  // ── Capture ──────────────────────────────────────────────

  const handleCapture = async (closeAfterCapture: boolean) => {
    setIsCapturing(true);
    setCaptureResult(null);
    chrome.runtime.sendMessage(
      { action: "CAPTURE_TABS", payload: { closeAfterCapture } },
      (response: CaptureResponse) => {
        setIsCapturing(false);
        if (response.success && response.capturedCount > 0) {
          setCaptureResult(
            `✓ ${response.capturedCount} tabs captured${closeAfterCapture ? " & closed" : ""}`,
          );
        } else if (response.capturedCount === 0) {
          setCaptureResult(response.error || "No new tabs to capture");
        } else {
          setCaptureResult(`✗ ${response.error || "Capture failed"}`);
        }
        loadData();
      },
    );
  };

  // ── Restore ──────────────────────────────────────────────

  const handleRestoreTab = (
    groupId: string,
    url: string,
    removeAfterRestore: boolean,
  ) => {
    chrome.runtime.sendMessage(
      { action: "RESTORE_TAB", payload: { groupId, url, removeAfterRestore } },
      (_response: RestoreResponse) => {
        loadData();
      },
    );
  };

  const handleRestoreAll = (groupId: string, removeAfterRestore: boolean) => {
    chrome.runtime.sendMessage(
      { action: "RESTORE_ALL", payload: { groupId, removeAfterRestore } },
      (_response: RestoreResponse) => {
        loadData();
      },
    );
  };

  // ── Delete ───────────────────────────────────────────────

  const handleDeleteGroup = (groupId: string) => {
    chrome.runtime.sendMessage(
      { action: "DELETE_TAB_GROUP", payload: { groupId } },
      () => {
        loadData();
      },
    );
  };

  const handleDeleteTabFromGroup = async (groupId: string, url: string) => {
    const groups = await storage.get("tabGroups");
    const updated = groups
      .map((g: TabGroup) => {
        if (g.id !== groupId) return g;
        return { ...g, tabs: g.tabs.filter((t) => t.url !== url) };
      })
      .filter((g: TabGroup) => g.tabs.length > 0);
    await storage.set("tabGroups", updated);
    setTabGroups(updated);
  };

  // ── Session management ───────────────────────────────────

  const handleNewSession = async () => {
    const session: Session = {
      id: crypto.randomUUID(),
      title: `Session ${sessions.length + 1}`,
      createdAt: Date.now(),
      topics: ["General"],
      keyLearnings: [],
      openQuestions: [],
      sources: [],
      tabCount: 0,
    };
    const updated = [session, ...sessions];
    await storage.set("sessions", updated);
    await storage.set("currentSessionId", session.id);
    setSessions(updated);
    setCurrentSessionId(session.id);
    handleOpenSessionDetail(session.id);
  };

  const handleDeleteSession = async (id: string) => {
    const updated = sessions.filter((s) => s.id !== id);
    await storage.set("sessions", updated);
    setSessions(updated);
    if (currentSessionId === id) {
      await storage.set("currentSessionId", null);
      setCurrentSessionId(null);
    }
    if (selectedSessionId === id) {
      setSelectedSessionId(null);
      setView("home");
      window.location.hash = "";
    }
    if (expandedSessionId === id) {
      setExpandedSessionId(null);
    }
    setSaveConfirmation("✓ Session deleted successfully.");
    setTimeout(() => setSaveConfirmation(null), 3000);
  };

  const handleRenameSession = async (id: string) => {
    if (!editTitle.trim()) return;
    const updated = sessions.map((s) =>
      s.id === id ? { ...s, title: editTitle.trim() } : s,
    );
    await storage.set("sessions", updated);
    setSessions(updated);
    setEditingId(null);
    setEditTitle("");
  };

  const handleRenameGroup = async (groupId: string) => {
    if (!editGroupTitle.trim()) return;
    const updated = tabGroups.map((g) =>
      g.id === groupId ? { ...g, title: editGroupTitle.trim() } : g,
    );
    await storage.set("tabGroups", updated);
    setTabGroups(updated);
    setEditingGroupId(null);
    setEditGroupTitle("");
  };

  // ── Toggle expand ────────────────────────────────────────

  const toggleExpandGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const toggleExpandSession = (sessionId: string) => {
    setExpandedSessionId((prev) => (prev === sessionId ? null : sessionId));
  };

  const toggleTabCaptureDrawer = (groupId: string, url: string) => {
    const key = `${groupId}::${url}`;
    setExpandedTabKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // ── Auto-Capture & Settings ──────────────────────────────

  const handleToggleAutoCapture = async (enabled: boolean) => {
    setAutoCaptureEnabled(enabled);
    await storage.set("autoCaptureEnabled", enabled);
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        { action: "SET_AUTO_CAPTURE", payload: { enabled } },
        () => {
          void chrome.runtime.lastError;
          void loadData();
        },
      );
    }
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

  // ── Helpers ──────────────────────────────────────────────

  const getFaviconUrl = (url: string, favIconUrl?: string) => {
    if (favIconUrl) return favIconUrl;
    try {
      return `https://www.google.com/s2/favicons?domain=${new URL(url).hostname}&sz=16`;
    } catch {
      return undefined;
    }
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

  const totalCapturedTabsCount = tabGroups.reduce(
    (acc, g) => acc + g.tabs.length,
    0,
  );
  const pendingTaskItems = collectPendingTaskItems(tabGroups, sessions);
  const activePendingTasksCount = pendingTaskItems.filter(
    (i) => !i.pendingTask.done,
  ).length;
  const importantTabItems = collectImportantTabItems(tabGroups, sessions);
  const temporaryItems = collectTemporaryResearchItems(tabGroups, sessions);

  useEffect(() => {
    if (temporaryItems.length === 0) return;
    const interval = setInterval(() => {
      const currentNow = Date.now();
      setNowMs(currentNow);
      if (temporaryItems.some((item) => item.expiresAt <= currentNow)) {
        void purgeExpiredResearch(currentNow).then((res) => {
          if (res.changed) {
            void loadData();
          }
        });
      }
    }, 15_000);
    return () => clearInterval(interval);
  }, [temporaryItems, loadData]);

  const dueReminders = reminders.filter((r) => r.status === "due");
  const activeRemindersCount = reminders.filter(
    (r) => r.status === "due" || r.status === "scheduled",
  ).length;
  const highlightedReminder = highlightedReminderId
    ? reminders.find((r) => r.id === highlightedReminderId) ?? null
    : null;

  // ── View Router: Session Detail Page (Feature 4) ──────────

  if (view === "session-detail" && selectedSessionId) {
    const selectedSession = sessions.find((s) => s.id === selectedSessionId);
    if (selectedSession) {
      return (
        <SessionDetail
          key={selectedSession.id}
          session={selectedSession}
          onBack={handleBackToHome}
          onUpdateSession={handleUpdateSession}
          onDeleteSession={handleDeleteSession}
          onRefresh={loadData}
        />
      );
    }
  }

  // ── Home View ─────────────────────────────────────────────

  return (
    <div style={{ maxWidth: 900, margin: "0 auto", padding: "32px 24px" }}>
      {/* Header */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
          marginBottom: 24,
        }}
      >
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 700 }}>Research Brain</h1>
          <p
            style={{
              fontSize: 13,
              color: "var(--text-secondary)",
              marginTop: 4,
            }}
          >
            Capture research tabs, decisions, notes, and query your knowledge base
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className={`toggle-pill ${autoCaptureEnabled ? "active" : ""}`}
            onClick={() => handleToggleAutoCapture(!autoCaptureEnabled)}
            title="Automatically log visited tabs into a daily Auto-Captured group"
          >
            <span className={`status-dot ${autoCaptureEnabled ? "active" : ""}`} />
            Auto-Capture: {autoCaptureEnabled ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setShowRemindersSection((v) => !v)}
            style={{
              fontSize: 12,
              padding: "7px 12px",
              borderColor: dueReminders.length > 0 ? "var(--warning-border)" : undefined,
              color: dueReminders.length > 0 ? "var(--warning)" : undefined,
            }}
          >
            Reminders{activeRemindersCount > 0 ? ` (${activeRemindersCount})` : ""}
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setIsSettingsOpen(true)}
            style={{ fontSize: 12, padding: "7px 12px" }}
          >
            Settings
          </button>
          <button
            className="btn-primary"
            onClick={handleOpenAutoCluster}
            style={{
              padding: "8px 14px",
              fontSize: 13,
              fontWeight: 600,
              color: "white",
            }}
            title="Group tabs by topic and create separate sessions in one click"
          >
            Auto-Cluster by Topic
          </button>
          <button
            className="btn-primary"
            onClick={handleOpenEndMyDay}
            style={{
              padding: "8px 14px",
              fontSize: 13,
              fontWeight: 600,
              color: "white",
            }}
          >
            End My Day
          </button>
          <button
            className="btn-primary"
            onClick={() => handleCapture(true)}
            disabled={isCapturing}
            style={{ padding: "8px 14px", fontSize: 13, fontWeight: 600 }}
          >
            {isCapturing ? "Capturing..." : "Capture & Close"}
          </button>
          <button
            className="btn-ghost"
            onClick={() => handleCapture(false)}
            disabled={isCapturing}
            style={{ fontSize: 12, padding: "8px 12px" }}
          >
            Capture Only
          </button>
        </div>
      </header>

      {/* Confirmation Banner */}
      {saveConfirmation && (
        <div
          style={{
            padding: "12px 16px",
            borderRadius: "var(--radius)",
            background: "var(--success-subtle)",
            color: "var(--success)",
            fontSize: 14,
            fontWeight: 500,
            marginBottom: 24,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            border: "1px solid var(--success-border)",
          }}
        >
          <span>{saveConfirmation}</span>
          <button
            onClick={() => setSaveConfirmation(null)}
            style={{
              background: "none",
              border: "none",
              color: "inherit",
              cursor: "pointer",
              fontSize: 18,
              padding: 0,
            }}
          >
            ×
          </button>
        </div>
      )}

      {/* Capture Result feedback */}
      {captureResult && (
        <div
          style={{
            padding: "10px 16px",
            borderRadius: "var(--radius)",
            background: captureResult.startsWith("✓")
              ? "var(--success-subtle)"
              : "var(--danger-subtle)",
            color: captureResult.startsWith("✓") ? "var(--success)" : "var(--danger)",
            fontSize: 13,
            marginBottom: 24,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span>{captureResult}</span>
          <button
            onClick={() => setCaptureResult(null)}
            style={{
              background: "none",
              border: "none",
              color: "inherit",
              cursor: "pointer",
              fontSize: 16,
              padding: 0,
            }}
          >
            ×
          </button>
        </div>
      )}

      {/* Highlighted or Due Reminders Banner */}
      {(highlightedReminder || dueReminders.length > 0) && (
        <div
          style={{
            background: "var(--warning-subtle)",
            border: "1px solid var(--warning-border)",
            borderRadius: "var(--radius)",
            padding: "14px 18px",
            marginBottom: 24,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {(() => {
            const active = highlightedReminder ?? dueReminders[0];
            return (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="badge badge-warning">
                      {active.status === "due" ? "Reminder Due" : "Resumed Reminder"}
                    </span>
                    <span style={{ fontSize: 14, fontWeight: 600 }}>
                      {active.title}
                    </span>
                  </div>
                  {highlightedReminder && (
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={() => setHighlightedReminderId(null)}
                    >
                      Close
                    </button>
                  )}
                </div>
                {active.note && (
                  <div
                    style={{
                      fontSize: 13,
                      color: "var(--text-primary)",
                      background: "var(--bg-primary)",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--radius-sm)",
                      padding: "8px 10px",
                    }}
                  >
                    {active.note}
                  </div>
                )}
                {active.status === "due" && (
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      onClick={async () => {
                        const res = await resumeReminder(active);
                        await loadData();
                        setSaveConfirmation(res.message);
                      }}
                    >
                      Resume Research
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={async () => {
                        await snoozeReminder(active.id, 15);
                        await loadData();
                      }}
                    >
                      Snooze 15m
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={async () => {
                        await updateReminderStatus(active.id, "dismissed");
                        await loadData();
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* Workspace Section Navigation */}
      <nav
        style={{
          display: "flex",
          gap: 8,
          flexWrap: "wrap",
          marginBottom: 24,
          padding: 6,
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
        }}
      >
        {(
          [
            { id: "workspace", label: "Workspace" },
            {
              id: "tasks",
              label: `Pending Tasks (${activePendingTasksCount})`,
            },
            {
              id: "important",
              label: `Important Tabs (${importantTabItems.length})`,
            },
            {
              id: "temporary",
              label: `Temporary (${temporaryItems.length})`,
            },
          ] as const
        ).map((item) => {
          const active = homeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectHomeTab(item.id)}
              style={{
                padding: "7px 14px",
                fontSize: 13,
                fontWeight: 600,
                borderRadius: "var(--radius-sm)",
                background: active ? "var(--accent-subtle)" : "transparent",
                color: active ? "var(--accent-hover)" : "var(--text-secondary)",
                border: active
                  ? "1px solid var(--accent-subtle-border)"
                  : "1px solid transparent",
              }}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {homeTab === "tasks" ? (
        <section style={{ marginBottom: 40 }}>
          <div style={{ marginBottom: 14 }}>
            <h2 style={{ ...sectionHeadingStyle, marginBottom: 4 }}>
              Pending Tasks
            </h2>
            <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
              Revisit tabs marked as pending follow-up tasks from any group or session.
            </p>
          </div>
          <PendingTasksHub
            tabGroups={tabGroups}
            sessions={sessions}
            onRefresh={loadData}
            onOpenSession={handleOpenSessionDetail}
            onScheduleReminder={(target) => {
              setReminderDefaultNote("");
              setReminderTarget(target);
            }}
            onFeedback={(msg) => setSaveConfirmation(msg)}
          />
        </section>
      ) : homeTab === "important" ? (
        <section style={{ marginBottom: 40 }}>
          <div style={{ marginBottom: 14 }}>
            <h2 style={{ ...sectionHeadingStyle, marginBottom: 4 }}>
              Important Tabs
            </h2>
            <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
              Tabs ranked on a 1 (Low) to 5 (Critical) importance scale across your workspace.
            </p>
          </div>
          <ImportantTabsHub
            tabGroups={tabGroups}
            sessions={sessions}
            onRefresh={loadData}
            onOpenSession={handleOpenSessionDetail}
            onFeedback={(msg) => setSaveConfirmation(msg)}
          />
        </section>
      ) : homeTab === "temporary" ? (
        <section style={{ marginBottom: 40 }}>
          <div style={{ marginBottom: 14 }}>
            <h2 style={{ ...sectionHeadingStyle, marginBottom: 4 }}>
              Temporary Research Timers
            </h2>
            <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
              Temporary tabs and groups are deleted automatically when their timer hits zero.
            </p>
          </div>
          <TemporaryResearchHub
            tabGroups={tabGroups}
            sessions={sessions}
            nowMs={nowMs}
            onRefresh={loadData}
            onEditTimer={(item: TemporaryResearchItem) => {
              if (item.target.kind === "group") {
                setTempTarget({
                  kind: "group",
                  groupId: item.target.groupId,
                  title: item.label,
                  tabCount: item.tabCount ?? 0,
                  currentExpiresAt: item.expiresAt,
                });
              } else if (item.target.kind === "group-tab") {
                setTempTarget({
                  kind: "group-tab",
                  groupId: item.target.groupId,
                  url: item.target.url,
                  title: item.label,
                  currentExpiresAt: item.expiresAt,
                });
              } else if (item.target.kind === "session-group") {
                setTempTarget({
                  kind: "session-group",
                  sessionId: item.target.sessionId,
                  sessionGroupId: item.target.sessionGroupId,
                  title: item.label,
                  tabCount: item.tabCount ?? 0,
                  currentExpiresAt: item.expiresAt,
                });
              } else {
                setTempTarget({
                  kind: "session-source",
                  sessionId: item.target.sessionId,
                  url: item.target.url,
                  title: item.label,
                  currentExpiresAt: item.expiresAt,
                });
              }
            }}
            onFeedback={(msg) => setSaveConfirmation(msg)}
          />
        </section>
      ) : (
        <>
          {/* Intelligence Layer - Ask Brain */}
      <section ref={askSectionRef} style={{ marginBottom: 28 }}>
        <IntelligencePanel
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
              setSaveConfirmation("OpenRouter API key saved.");
            } else {
              await storage.set("geminiApiKey", apiKey);
              setGeminiApiKey(apiKey);
              setSaveConfirmation("Gemini API key saved.");
            }
          }}
          onScheduleReminderForCitation={handleScheduleFromCitation}
          onOpenSession={handleOpenSessionDetail}
        />
      </section>

      {/* Scheduled Reminders Section */}
      {showRemindersSection && (
        <section style={{ marginBottom: 32 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 12,
            }}
          >
            <h2 style={{ ...sectionHeadingStyle, marginBottom: 0 }}>
              Scheduled Reminders ({activeRemindersCount})
            </h2>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => setShowRemindersSection(false)}
            >
              Hide
            </button>
          </div>
          <RemindersPanel
            reminders={reminders}
            onRefresh={loadData}
            onFeedback={(msg) => setSaveConfirmation(msg)}
          />
        </section>
      )}

      {/* ── End My Day Callout Banner (when tabs are captured) ── */}
      {totalCapturedTabsCount > 0 && (
        <div
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "14px 20px",
            marginBottom: 32,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div>
            <div
              style={{
                fontSize: 14,
                fontWeight: 600,
                color: "var(--text-primary)",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              Ready to structure your day's research?
            </div>
            <div
              style={{
                fontSize: 13,
                color: "var(--text-secondary)",
                marginTop: 2,
              }}
            >
              You have {totalCapturedTabsCount} captured tab(s) waiting.
              Auto-cluster tabs by topic into separate sessions or combine them into
              one daily notebook.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexShrink: 0, marginLeft: 16 }}>
            <button
              className="btn-primary"
              onClick={handleOpenAutoCluster}
              style={{
                padding: "8px 14px",
                fontSize: 12,
                fontWeight: 600,
                color: "white",
              }}
            >
              Auto-Cluster by Topic
            </button>
            <button
              className="btn-ghost"
              onClick={handleOpenEndMyDay}
              style={{
                padding: "8px 12px",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              Single Session
            </button>
          </div>
        </div>
      )}

      {/* ── Tab Groups (OneTab-style lists) ── */}
      <section style={{ marginBottom: 44 }}>
        <h2 style={sectionHeadingStyle}>
          Saved Tab Groups
          <span style={{ marginLeft: 8, fontWeight: 400 }}>
            ({tabGroups.length})
          </span>
        </h2>

        {tabGroups.length === 0 ? (
          <div style={emptyStateStyle}>
            <p style={{ fontSize: 15, marginBottom: 4 }}>No captured tabs yet</p>
            <p style={{ fontSize: 13 }}>
              Click "Capture & Close Tabs" to save your open tabs in one click
            </p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {tabGroups.map((group) => {
              const isExpanded = expandedGroups.has(group.id);
              const groupEntryCounts = countEntriesByKind(group.entries);
              const groupEntryTotal = (group.entries ?? []).length;
              return (
                <div
                  key={group.id}
                  style={{
                    background: "var(--bg-secondary)",
                    borderRadius: "var(--radius)",
                    border: "1px solid var(--border)",
                    overflow: "hidden",
                  }}
                >
                  {/* Group header (draggable onto any session) */}
                  <div
                    draggable={editingGroupId !== group.id}
                    onDragStart={(e) => {
                      const payload: BrainDragPayload = {
                        kind: "group",
                        groupId: group.id,
                        title: group.title,
                        tabs: group.tabs,
                        entries: group.entries,
                      };
                      e.dataTransfer.setData(
                        BRAIN_DRAG_MIME,
                        JSON.stringify(payload),
                      );
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    style={{
                      padding: "12px 16px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      cursor: "pointer",
                    }}
                    onClick={() => toggleExpandGroup(group.id)}
                    title="Click to expand, or drag group onto a session below"
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {editingGroupId === group.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleRenameGroup(group.id);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          style={{ display: "flex", gap: 8 }}
                        >
                          <input
                            type="text"
                            value={editGroupTitle}
                            onChange={(e) => setEditGroupTitle(e.target.value)}
                            autoFocus
                            style={{
                              flex: 1,
                              padding: "4px 8px",
                              fontSize: 13,
                            }}
                          />
                          <button
                            className="btn-primary"
                            type="submit"
                            style={{ padding: "4px 10px", fontSize: 12 }}
                          >
                            Save
                          </button>
                          <button
                            className="btn-ghost"
                            type="button"
                            onClick={() => setEditingGroupId(null)}
                            style={{ padding: "4px 10px", fontSize: 12 }}
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <>
                          <div
                            style={{
                              fontWeight: 600,
                              fontSize: 14,
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <span
                              style={{
                                fontSize: 12,
                                transition: "transform 150ms",
                                transform: isExpanded
                                  ? "rotate(90deg)"
                                  : "rotate(0deg)",
                                display: "inline-block",
                              }}
                            >
                              ▶
                            </span>
                            <span>{group.title}</span>
                            <span
                              style={{
                                background: "var(--accent)",
                                color: "white",
                                padding: "1px 8px",
                                borderRadius: 9999,
                                fontSize: 11,
                                fontWeight: 500,
                              }}
                            >
                              {group.tabs.length}
                            </span>
                            {group.isAutoCaptured && (
                              <span className="badge badge-neutral">
                                Auto-Captured
                              </span>
                            )}
                            {group.expiresAt && (
                              <span className="badge badge-warning">
                                Temp: {formatExpiryRemaining(group.expiresAt, nowMs)}
                              </span>
                            )}
                            {groupEntryCounts.decision > 0 && (
                              <span className="badge badge-accent">
                                {groupEntryCounts.decision} decision{groupEntryCounts.decision === 1 ? "" : "s"}
                              </span>
                            )}
                            {groupEntryCounts.blocker > 0 && (
                              <span className="badge badge-warning">
                                {groupEntryCounts.blocker} blocker{groupEntryCounts.blocker === 1 ? "" : "s"}
                              </span>
                            )}
                            {groupEntryCounts.note + groupEntryCounts.learning > 0 && (
                              <span className="badge badge-neutral">
                                {groupEntryCounts.note + groupEntryCounts.learning} note{groupEntryCounts.note + groupEntryCounts.learning === 1 ? "" : "s"}
                              </span>
                            )}
                          </div>
                          <div
                            style={{
                              fontSize: 11,
                              color: "var(--text-muted)",
                              marginTop: 2,
                              marginLeft: 20,
                            }}
                          >
                            {formatTime(group.capturedAt)}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Group actions */}
                    <div
                      style={{ display: "flex", gap: 6, flexWrap: "wrap", flexShrink: 0 }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        className="btn-primary"
                        onClick={() => handleRestoreAll(group.id, true)}
                        style={{ padding: "4px 10px", fontSize: 11 }}
                        title="Open all tabs and remove this group"
                      >
                        Restore All
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => handleRestoreAll(group.id, false)}
                        style={{ padding: "4px 10px", fontSize: 11 }}
                        title="Open all tabs but keep the group saved"
                      >
                        Open All
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => {
                          if (!isExpanded) toggleExpandGroup(group.id);
                        }}
                        style={{ padding: "4px 10px", fontSize: 11 }}
                        title="Add decisions, notes, learnings, or blockers for this entire group"
                      >
                        Notes{groupEntryTotal > 0 ? ` (${groupEntryTotal})` : ""}
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => {
                          setReminderDefaultNote("");
                          setReminderTarget({
                            targetType: "group",
                            targetId: group.id,
                            groupId: group.id,
                            title: group.title,
                          });
                        }}
                        style={{ padding: "4px 10px", fontSize: 11 }}
                        title="Schedule reminder to resume this entire tab group"
                      >
                        Remind
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() =>
                          setTempTarget({
                            kind: "group",
                            groupId: group.id,
                            title: group.title,
                            tabCount: group.tabs.length,
                            currentExpiresAt: group.expiresAt,
                          })
                        }
                        style={{
                          padding: "4px 10px",
                          fontSize: 11,
                          borderColor: group.expiresAt
                            ? "var(--warning-border)"
                            : undefined,
                          color: group.expiresAt ? "var(--warning)" : undefined,
                        }}
                        title="Mark entire tab group as temporary research with auto-delete timer"
                      >
                        {group.expiresAt ? "Temp Timer" : "Temp"}
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => {
                          setEditingGroupId(group.id);
                          setEditGroupTitle(group.title);
                        }}
                        style={{ padding: "4px 10px", fontSize: 11 }}
                      >
                        Rename
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => handleDeleteGroup(group.id)}
                        style={{
                          padding: "4px 10px",
                          fontSize: 11,
                          color: "var(--danger)",
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* Expanded group: Group-level capture + per-tab list with inline capture */}
                  {isExpanded && (
                    <div
                      style={{
                        borderTop: "1px solid var(--border)",
                        padding: "12px 0 8px 0",
                      }}
                    >
                      {/* Group-level Decisions, Notes, Learnings & Blockers */}
                      <div
                        style={{
                          margin: "0 16px 12px 16px",
                          padding: "12px 14px",
                          background: "var(--bg-tertiary)",
                          border: "1px solid var(--border)",
                          borderRadius: "var(--radius)",
                        }}
                      >
                        <CaptureEntriesPanel
                          compact
                          title="Group Decisions, Notes, Learnings & Blockers"
                          entries={group.entries ?? []}
                          onAdd={async (kind: CaptureEntryKind, text: string) => {
                            await addEntryToGroup(group.id, kind, text);
                            await loadData();
                          }}
                          onToggleResolved={async (entryId: string) => {
                            await toggleGroupEntryResolved(group.id, entryId);
                            await loadData();
                          }}
                          onDelete={async (entryId: string) => {
                            await deleteGroupEntry(group.id, entryId);
                            await loadData();
                          }}
                          emptyMessage="Capture notes, key learnings, decisions, or blockers for this entire tab group."
                        />
                      </div>

                      {group.tabs.map((tab, index) => {
                        const tabDrawerKey = `${group.id}::${tab.url}`;
                        const isTabDrawerOpen = expandedTabKeys.has(tabDrawerKey);
                        const tabEntries = tab.entries ?? [];
                        const tabEntryCounts = countEntriesByKind(tabEntries);
                        return (
                          <div key={`${tab.url}-${index}`}>
                            <div
                              draggable
                              onDragStart={(e) => {
                                e.stopPropagation();
                                const payload: BrainDragPayload = {
                                  kind: "tab",
                                  tab,
                                };
                                e.dataTransfer.setData(
                                  BRAIN_DRAG_MIME,
                                  JSON.stringify(payload),
                                );
                                e.dataTransfer.setData("text/uri-list", tab.url);
                                e.dataTransfer.setData("text/plain", tab.url);
                                e.dataTransfer.effectAllowed = "copy";
                              }}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                padding: "6px 16px",
                                gap: 10,
                                transition: "background 100ms",
                              }}
                              onMouseEnter={(e) => {
                                (e.currentTarget as HTMLDivElement).style.background =
                                  "var(--bg-tertiary)";
                              }}
                              onMouseLeave={(e) => {
                                (e.currentTarget as HTMLDivElement).style.background =
                                  "transparent";
                              }}
                            >
                              <span
                                style={{
                                  color: "var(--text-muted)",
                                  fontSize: 12,
                                  cursor: "grab",
                                  userSelect: "none",
                                  flexShrink: 0,
                                }}
                                title="Drag tab onto any session below"
                              >
                                ⋮⋮
                              </span>
                              {/* Favicon */}
                              <img
                                src={getFaviconUrl(tab.url, tab.favIconUrl)}
                                alt=""
                                style={{
                                  width: 16,
                                  height: 16,
                                  borderRadius: 2,
                                  flexShrink: 0,
                                }}
                                onError={(e) => {
                                  (e.target as HTMLImageElement).style.display =
                                    "none";
                                }}
                              />

                              {/* Title + URL + inline badges */}
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                  }}
                                >
                                  <div
                                    style={{
                                      fontSize: 13,
                                      fontWeight: 500,
                                      whiteSpace: "nowrap",
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      cursor: "pointer",
                                      color: "var(--accent-hover)",
                                      minWidth: 0,
                                    }}
                                    onClick={() =>
                                      handleRestoreTab(group.id, tab.url, false)
                                    }
                                    title={tab.title}
                                  >
                                    {tab.title}
                                  </div>
                                  {tab.importance && (
                                    <span
                                      className={`badge ${IMPORTANCE_META[tab.importance].badgeClass}`}
                                    >
                                      {IMPORTANCE_META[tab.importance].shortLabel}
                                    </span>
                                  )}
                                  {tab.pendingTask && (
                                    <span
                                      className={`badge ${tab.pendingTask.done ? "badge-success" : "badge-accent"}`}
                                    >
                                      {tab.pendingTask.done ? "Task Done" : "Pending Task"}
                                    </span>
                                  )}
                                  {tab.expiresAt && (
                                    <span className="badge badge-warning">
                                      Temp: {formatExpiryRemaining(tab.expiresAt, nowMs)}
                                    </span>
                                  )}
                                  {tabEntryCounts.decision > 0 && (
                                    <span className="badge badge-accent">
                                      {tabEntryCounts.decision} dec
                                    </span>
                                  )}
                                  {tabEntryCounts.blocker > 0 && (
                                    <span className="badge badge-warning">
                                      {tabEntryCounts.blocker} blk
                                    </span>
                                  )}
                                </div>
                                <div
                                  style={{
                                    fontSize: 11,
                                    color: "var(--text-muted)",
                                    whiteSpace: "nowrap",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                  }}
                                  title={tab.url}
                                >
                                  {tab.url}
                                </div>
                              </div>

                              {/* Tab actions */}
                              <div
                                style={{
                                  display: "flex",
                                  gap: 4,
                                  flexShrink: 0,
                                  alignItems: "center",
                                }}
                              >
                                <select
                                  aria-label="Importance scale"
                                  value={tab.importance ? String(tab.importance) : ""}
                                  onChange={async (e) => {
                                    const val = e.target.value;
                                    await setTabImportance(
                                      {
                                        origin: "group",
                                        groupId: group.id,
                                        url: tab.url,
                                      },
                                      val
                                        ? (Number(val) as ImportanceLevel)
                                        : undefined,
                                    );
                                    await loadData();
                                  }}
                                  style={{
                                    width: "auto",
                                    padding: "2px 6px",
                                    fontSize: 11,
                                    borderRadius: "var(--radius)",
                                  }}
                                  title="Rate tab importance (1 Low to 5 Critical)"
                                >
                                  <option value="">Imp: -</option>
                                  {IMPORTANCE_LEVELS.map((lvl) => (
                                    <option key={lvl} value={lvl}>
                                      {IMPORTANCE_META[lvl].shortLabel}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  className="btn-ghost"
                                  onClick={async () => {
                                    const added = await togglePendingTask({
                                      origin: "group",
                                      groupId: group.id,
                                      url: tab.url,
                                    });
                                    await loadData();
                                    setSaveConfirmation(
                                      added
                                        ? `Added "${tab.title}" to Pending Tasks.`
                                        : `Removed "${tab.title}" from Pending Tasks.`,
                                    );
                                    setTimeout(() => setSaveConfirmation(null), 3000);
                                  }}
                                  style={{
                                    padding: "2px 8px",
                                    fontSize: 11,
                                    borderColor: tab.pendingTask
                                      ? "var(--accent)"
                                      : undefined,
                                    color: tab.pendingTask
                                      ? "var(--accent-hover)"
                                      : undefined,
                                  }}
                                  title={
                                    tab.pendingTask
                                      ? "In Pending Tasks (click to remove)"
                                      : "Add as Pending Task to revisit in one place"
                                  }
                                >
                                  {tab.pendingTask ? "Pending" : "+ Task"}
                                </button>
                                <button
                                  className="btn-ghost"
                                  onClick={() =>
                                    setTempTarget({
                                      kind: "group-tab",
                                      groupId: group.id,
                                      url: tab.url,
                                      title: tab.title,
                                      currentExpiresAt: tab.expiresAt,
                                    })
                                  }
                                  style={{
                                    padding: "2px 8px",
                                    fontSize: 11,
                                    borderColor: tab.expiresAt
                                      ? "var(--warning-border)"
                                      : undefined,
                                    color: tab.expiresAt
                                      ? "var(--warning)"
                                      : undefined,
                                  }}
                                  title="Mark tab as temporary research with auto-delete timer"
                                >
                                  Temp
                                </button>
                                <button
                                  className="btn-ghost"
                                  onClick={() =>
                                    toggleTabCaptureDrawer(group.id, tab.url)
                                  }
                                  style={{
                                    padding: "2px 8px",
                                    fontSize: 11,
                                    borderColor: isTabDrawerOpen
                                      ? "var(--accent)"
                                      : undefined,
                                    color: isTabDrawerOpen
                                      ? "var(--accent-hover)"
                                      : undefined,
                                  }}
                                  title="Add notes, decisions, learnings, or blockers for this tab"
                                >
                                  {tabEntries.length > 0
                                    ? `Notes (${tabEntries.length})`
                                    : "+ Note"}
                                </button>
                                <button
                                  className="btn-ghost"
                                  onClick={() => {
                                    setReminderDefaultNote("");
                                    setReminderTarget({
                                      targetType: "tab",
                                      targetId: group.id,
                                      groupId: group.id,
                                      tabUrl: tab.url,
                                      title: tab.title,
                                    });
                                  }}
                                  style={{
                                    padding: "2px 8px",
                                    fontSize: 11,
                                  }}
                                  title="Schedule a reminder with note for this tab"
                                >
                                  Remind
                                </button>
                                <button
                                  className="btn-ghost"
                                  onClick={() =>
                                    handleRestoreTab(group.id, tab.url, true)
                                  }
                                  style={{
                                    padding: "2px 8px",
                                    fontSize: 11,
                                  }}
                                  title="Open this tab and remove from list"
                                >
                                  Open & Remove
                                </button>
                                <button
                                  className="btn-ghost"
                                  onClick={() =>
                                    handleDeleteTabFromGroup(group.id, tab.url)
                                  }
                                  style={{
                                    padding: "2px 8px",
                                    fontSize: 11,
                                    color: "var(--danger)",
                                  }}
                                  title="Remove from list without opening"
                                >
                                  ×
                                </button>
                              </div>
                            </div>

                            {/* Individual Tab Capture Drawer */}
                            {isTabDrawerOpen && (
                              <div
                                style={{
                                  margin: "4px 16px 10px 42px",
                                  padding: "10px 12px",
                                  background: "var(--bg-primary)",
                                  border: "1px solid var(--border)",
                                  borderRadius: "var(--radius)",
                                }}
                              >
                                <CaptureEntriesPanel
                                  compact
                                  entries={tabEntries}
                                  onAdd={async (kind: CaptureEntryKind, text: string) => {
                                    await addEntryToTab(group.id, tab.url, kind, text);
                                    await loadData();
                                  }}
                                  onToggleResolved={async (entryId: string) => {
                                    await toggleTabEntryResolved(
                                      group.id,
                                      tab.url,
                                      entryId,
                                    );
                                    await loadData();
                                  }}
                                  onDelete={async (entryId: string) => {
                                    await deleteTabEntry(
                                      group.id,
                                      tab.url,
                                      entryId,
                                    );
                                    await loadData();
                                  }}
                                  emptyMessage="Add decisions, notes, learnings, or blockers for this individual tab."
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Research Sessions (Feature 3 & 4: Research Notebook) ── */}
      <section style={{ marginBottom: 32 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 12,
          }}
        >
          <h2 style={sectionHeadingStyle}>
            Saved Research Sessions
            <span style={{ marginLeft: 8, fontWeight: 400 }}>
              ({sessions.length})
            </span>
          </h2>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="btn-ghost"
              onClick={handleNewSession}
              style={{ fontSize: 12 }}
            >
              + Blank Session
            </button>
          </div>
        </div>

        {sessions.length === 0 ? (
          <div style={emptyStateStyle}>
            <p style={{ fontSize: 15, marginBottom: 4 }}>
              No saved research sessions yet
            </p>
            <p style={{ fontSize: 13 }}>
              Capture tabs during your work and click "End My Day" to
              generate structured session notebooks.
            </p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {sessions.map((session) => {
              const isExpanded = expandedSessionId === session.id;
              const isDragOver = dragOverSessionId === session.id;
              const tabCount =
                session.tabCount ||
                session.sources?.length ||
                session.tabs?.length ||
                0;

              return (
                <div
                  key={session.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                    if (dragOverSessionId !== session.id) {
                      setDragOverSessionId(session.id);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDragOverSessionId(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleDropIntoSession(session.id, e.dataTransfer);
                  }}
                  style={{
                    background: isDragOver
                      ? "var(--bg-tertiary)"
                      : "var(--bg-secondary)",
                    borderRadius: "var(--radius)",
                    border: isDragOver || isExpanded
                      ? "1px solid var(--accent)"
                      : "1px solid var(--border)",
                    overflow: "hidden",
                    transition: "border-color 150ms ease, background 150ms ease",
                  }}
                >
                  {/* Session Card Header */}
                  <div
                    style={{
                      padding: "16px 20px",
                      display: "flex",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      gap: 16,
                      cursor: "pointer",
                    }}
                    onClick={() => handleOpenSessionDetail(session.id)}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {editingId === session.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleRenameSession(session.id);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          style={{ display: "flex", gap: 8 }}
                        >
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            autoFocus
                            style={{
                              flex: 1,
                              padding: "4px 8px",
                              fontSize: 13,
                            }}
                          />
                          <button
                            className="btn-primary"
                            type="submit"
                            style={{ padding: "4px 10px", fontSize: 12 }}
                          >
                            Save
                          </button>
                          <button
                            className="btn-ghost"
                            type="button"
                            onClick={() => setEditingId(null)}
                            style={{ padding: "4px 10px", fontSize: 12 }}
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 10,
                              flexWrap: "wrap",
                            }}
                          >
                            <span
                              style={{
                                fontWeight: 700,
                                fontSize: 16,
                                color: "var(--text-primary)",
                              }}
                            >
                              {session.title}
                            </span>
                            {tabCount > 0 && (
                              <span
                                style={{
                                  background: "var(--accent-subtle)",
                                  color: "var(--accent-hover)",
                                  padding: "2px 8px",
                                  borderRadius: 9999,
                                  fontSize: 11,
                                  fontWeight: 600,
                                }}
                              >
                                {tabCount} tabs
                              </span>
                            )}
                          </div>

                          {/* Topics pills */}
                          {session.topics && session.topics.length > 0 && (
                            <div
                              style={{
                                display: "flex",
                                flexWrap: "wrap",
                                gap: 6,
                                marginTop: 8,
                              }}
                            >
                              {session.topics.map((t, idx) => (
                                <span
                                  key={idx}
                                  style={{
                                    background: "var(--bg-tertiary)",
                                    border: "1px solid var(--border)",
                                    color: "var(--text-secondary)",
                                    fontSize: 11,
                                    padding: "2px 8px",
                                    borderRadius: 9999,
                                  }}
                                >
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Objective or summary snippet */}
                          <div
                            style={{
                              fontSize: 12,
                              color: "var(--text-muted)",
                              marginTop: 6,
                              lineHeight: 1.4,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {isDragOver
                              ? "Drop tab(s) or group here to add to this session"
                              : session.objective ||
                                session.summary ||
                                (tabCount === 0
                                  ? "Blank session - drag tabs here or open notebook to add existing or new tabs"
                                  : "Click to open full research notebook")}
                          </div>

                          <div
                            style={{
                              fontSize: 11,
                              color: "var(--text-muted)",
                              marginTop: 4,
                            }}
                          >
                            Created {formatTime(session.createdAt)}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Card Actions */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexShrink: 0,
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        className="btn-primary"
                        onClick={() => handleOpenSessionDetail(session.id)}
                        style={{
                          padding: "5px 12px",
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                        title="Open full research notebook"
                      >
                        {tabCount === 0 ? "+ Add Tabs" : "Open Notebook"}
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => toggleExpandSession(session.id)}
                        style={{ padding: "5px 10px", fontSize: 11 }}
                      >
                        {isExpanded ? "Collapse ▲" : "Preview ▼"}
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => {
                          setEditingId(session.id);
                          setEditTitle(session.title);
                        }}
                        style={{ padding: "5px 8px", fontSize: 11 }}
                      >
                        Rename
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => handleDeleteSession(session.id)}
                        style={{
                          padding: "5px 8px",
                          fontSize: 11,
                          color: "var(--danger)",
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* ── Quick Preview (Inline) ── */}
                  {isExpanded && (
                    <div
                      style={{
                        borderTop: "1px solid var(--border)",
                        background: "var(--bg-primary)",
                        padding: "18px 22px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 14,
                      }}
                    >
                      {/* Objective */}
                      {session.objective && (
                        <div>
                          <div style={inlineHeadingStyle}>Objective</div>
                          <div style={{ fontSize: 13, color: "var(--text-primary)" }}>
                            {session.objective}
                          </div>
                        </div>
                      )}

                      {/* Summary */}
                      {session.summary && (
                        <div>
                          <div style={inlineHeadingStyle}>Summary</div>
                          <div
                            style={{
                              fontSize: 13,
                              lineHeight: 1.5,
                              color: "var(--text-secondary)",
                              whiteSpace: "pre-line",
                            }}
                          >
                            {session.summary}
                          </div>
                        </div>
                      )}

                      {/* Action to open full page */}
                      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
                        <button
                          className="btn-primary"
                          onClick={() => handleOpenSessionDetail(session.id)}
                          style={{ fontSize: 12, padding: "5px 12px" }}
                        >
                          View Full Notebook & Sources (Feature 4) →
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
        </>
      )}

      {/* End My Day Modal (Single Session) */}
      <EndMyDayModal
        isOpen={isEndMyDayOpen}
        onClose={() => setIsEndMyDayOpen(false)}
        tabs={endMyDayTabs}
        groupEntries={endMyDayGroupEntries}
        hasTabGroups={tabGroups.length > 0}
        onSave={handleSaveEndMyDaySession}
        onSwitchToAutoCluster={() => {
          setIsEndMyDayOpen(false);
          handleOpenAutoCluster();
        }}
      />

      {/* Auto-Cluster Modal (Separate Topic Sessions) */}
      <AutoClusterModal
        isOpen={isAutoClusterOpen}
        onClose={() => setIsAutoClusterOpen(false)}
        tabs={autoClusterTabs}
        hasTabGroups={tabGroups.length > 0}
        onSaveClusters={handleSaveAutoClusters}
        onSwitchToSingleSession={() => {
          setIsAutoClusterOpen(false);
          handleOpenEndMyDay();
        }}
      />

      {/* Reminder Modal */}
      <ReminderModal
        target={reminderTarget}
        defaultNote={reminderDefaultNote}
        onClose={() => setReminderTarget(null)}
        onScheduled={() => {
          void loadData();
          setSaveConfirmation("Research reminder scheduled.");
        }}
      />

      {/* Temporary Research Timer Modal */}
      <TemporaryModal
        target={tempTarget}
        onClose={() => setTempTarget(null)}
        onUpdated={(expiresAt) => {
          void loadData();
          setSaveConfirmation(
            expiresAt
              ? "Temporary research timer saved."
              : "Temporary timer cleared - item kept permanently.",
          );
          setTimeout(() => setSaveConfirmation(null), 3000);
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
          await loadData();
          setSaveConfirmation("Settings saved.");
        }}
      />

      <footer
        style={{
          marginTop: 48,
          textAlign: "center",
          fontSize: 12,
          color: "var(--text-muted)",
        }}
      >
        Research Brain v0.3.0
      </footer>
    </div>
  );
}

const inlineHeadingStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.5px",
  color: "var(--text-secondary)",
  marginBottom: 4,
};

const sectionHeadingStyle: React.CSSProperties = {
  fontSize: 14,
  color: "var(--text-secondary)",
  marginBottom: 12,
  textTransform: "uppercase",
  letterSpacing: "0.5px",
};

const emptyStateStyle: React.CSSProperties = {
  background: "var(--bg-secondary)",
  borderRadius: "var(--radius)",
  padding: 32,
  textAlign: "center",
  color: "var(--text-muted)",
};
