import { useState, useEffect, useCallback } from "react";
import type {
  StatusResponse,
  CaptureResponse,
  ImportanceLevel,
  TabGroup,
  CaptureEntryKind,
  ResearchReminder,
} from "../shared/types";
import { openAppPage } from "../shared/navigation";
import { storage, subscribeStorageChanges } from "../shared/storage";
import {
  IMPORTANCE_LEVELS,
  IMPORTANCE_META,
  setImportanceOnActiveTab,
  togglePendingTaskOnActiveTab,
} from "../shared/workspace";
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
  createReminder,
  resumeReminder,
  snoozeReminder,
  toDateTimeLocalValue,
  updateReminderStatus,
} from "../shared/reminders";
import { CaptureEntriesPanel } from "../components/CaptureEntriesPanel";

interface ActiveTabSnapshot {
  chromeTabId?: number;
  windowId?: number;
  groupId?: number;
  url: string;
  title: string;
  favIconUrl?: string;
}

export function Popup() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [tabGroups, setTabGroups] = useState<TabGroup[]>([]);
  const [reminders, setReminders] = useState<ResearchReminder[]>([]);
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTabSnapshot | null>(null);
  const [windowId, setWindowId] = useState<number | null>(null);
  const [targetScope, setTargetScope] = useState<"tab" | "group">("tab");
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");

  const [isCapturing, setIsCapturing] = useState(false);
  const [captureResult, setCaptureResult] = useState<string | null>(null);

  // Inline reminder scheduler inside Popup
  const [showReminderForm, setShowReminderForm] = useState(false);
  const [reminderDateTime, setReminderDateTime] = useState(() =>
    toDateTimeLocalValue(Date.now() + 60 * 60_000),
  );
  const [reminderNote, setReminderNote] = useState("");
  const [reminderError, setReminderError] = useState<string | null>(null);

  const loadLocalState = useCallback(async () => {
    const [groups, autoEnabled, allReminders] = await Promise.all([
      storage.get("tabGroups"),
      storage.get("autoCaptureEnabled"),
      storage.get("reminders"),
    ]);
    setTabGroups(groups);
    setAutoCaptureEnabled(autoEnabled);
    setReminders(allReminders);
    setSelectedGroupId((prev) => {
      if (prev && groups.some((g) => g.id === prev)) return prev;
      const todayGroup = findTodayAutoCaptureGroup(groups);
      return todayGroup?.id ?? groups[0]?.id ?? "";
    });
  }, []);

  const refreshStatus = useCallback(() => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        { action: "GET_STATUS" },
        (response: StatusResponse) => {
          if (chrome.runtime.lastError || !response) return;
          setStatus(response);
        },
      );
    }
    void loadLocalState();
  }, [loadLocalState]);

  useEffect(() => {
    refreshStatus();

    if (typeof chrome !== "undefined") {
      chrome.windows?.getCurrent((win) => {
        if (win?.id !== undefined) setWindowId(win.id);
      });
      chrome.tabs?.query({ active: true, currentWindow: true }, ([tab]) => {
        if (tab?.url) {
          setActiveTab({
            chromeTabId: tab.id,
            windowId: tab.windowId,
            groupId: tab.groupId,
            url: tab.url,
            title: tab.title || tab.url,
            favIconUrl: tab.favIconUrl,
          });
        }
      });
    }

    return subscribeStorageChanges(() => {
      void loadLocalState();
    });
  }, [refreshStatus, loadLocalState]);

  const handleToggleAutoCapture = async () => {
    const next = !autoCaptureEnabled;
    setAutoCaptureEnabled(next);
    await storage.set("autoCaptureEnabled", next);
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        { action: "SET_AUTO_CAPTURE", payload: { enabled: next } },
        () => {
          void chrome.runtime.lastError;
          refreshStatus();
        },
      );
    }
  };

  const handleCapture = (closeAfter: boolean) => {
    setIsCapturing(true);
    setCaptureResult(null);
    chrome.runtime.sendMessage(
      { action: "CAPTURE_TABS", payload: { closeAfterCapture: closeAfter } },
      (response: CaptureResponse) => {
        setIsCapturing(false);
        if (response?.success) {
          if (response.capturedCount > 0) {
            setCaptureResult(
              `✓ ${response.capturedCount} tabs captured${closeAfter ? " & closed" : ""}`,
            );
          } else {
            setCaptureResult(response.error || "No new tabs to capture");
          }
        } else {
          setCaptureResult(`✗ ${response?.error || "Capture failed"}`);
        }
        refreshStatus();
      },
    );
  };

  const handleOpenSidePanel = () => {
    if (
      windowId !== null &&
      typeof chrome !== "undefined" &&
      chrome.sidePanel?.open
    ) {
      chrome.sidePanel.open({ windowId });
      window.close();
    } else {
      openAppPage();
    }
  };

  const handleEndDay = () => {
    openAppPage("#end-my-day");
    window.close();
  };

  const activeTabLocation = activeTab
    ? findTabLocation(tabGroups, activeTab.url)
    : null;
  const selectedGroup =
    tabGroups.find((g) => g.id === selectedGroupId) ?? tabGroups[0] ?? null;
  const todayAutoGroup = findTodayAutoCaptureGroup(tabGroups);
  const dueReminders = reminders.filter((r) => r.status === "due");
  const isCurrentTabCapturable = Boolean(
    activeTab && isAutoCapturableUrl(activeTab.url, []),
  );

  const handleAddEntry = async (kind: CaptureEntryKind, text: string) => {
    if (targetScope === "group") {
      if (!selectedGroup) return;
      await addEntryToGroup(selectedGroup.id, kind, text);
    } else {
      if (!activeTab || !isCurrentTabCapturable) {
        setCaptureResult("✗ Open an http/https webpage to attach tab entries");
        return;
      }
      if (activeTabLocation) {
        await addEntryToTab(activeTabLocation.group.id, activeTab.url, kind, text);
      } else {
        await addEntryToActiveTab(activeTab, kind, text);
      }
    }
    refreshStatus();
  };

  const handleScheduleInlineReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    const scheduledFor = new Date(reminderDateTime).getTime();
    if (!reminderDateTime || Number.isNaN(scheduledFor) || scheduledFor <= Date.now()) {
      setReminderError("Pick a future time.");
      return;
    }

    if (targetScope === "group") {
      if (!selectedGroup) {
        setReminderError("Select or create a tab group first.");
        return;
      }
      await createReminder({
        targetType: "group",
        targetId: selectedGroup.id,
        groupId: selectedGroup.id,
        title: selectedGroup.title,
        note: reminderNote,
        scheduledFor,
      });
    } else {
      if (!activeTab || !isCurrentTabCapturable) {
        setReminderError("Open an http/https page to remind on this tab.");
        return;
      }
      let groupId = activeTabLocation?.group.id;
      if (!groupId) {
        const ensured = await ensureTabLogged(activeTab);
        groupId = ensured.groupId;
      }
      await createReminder({
        targetType: "tab",
        targetId: groupId,
        groupId,
        tabUrl: activeTab.url,
        title: activeTab.title,
        note: reminderNote,
        scheduledFor,
      });
    }

    setShowReminderForm(false);
    setReminderNote("");
    setReminderError(null);
    setCaptureResult("✓ Reminder scheduled");
    refreshStatus();
  };

  return (
    <div
      style={{
        width: 380,
        padding: 14,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      {/* Header */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <h1 style={{ fontSize: 16, fontWeight: 700 }}>Research Brain</h1>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={handleOpenSidePanel}
            title="Dock Side Panel alongside your browser tabs"
          >
            Side Panel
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

      {/* Auto-Capture Toggle */}
      <div
        style={{
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: "8px 10px",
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
              ? `${todayAutoGroup?.tabs.length ?? 0} tab(s) logged today`
              : "Off - enable to log browsing automatically"}
          </div>
        </div>
        <button
          type="button"
          className={`toggle-pill ${autoCaptureEnabled ? "active" : ""}`}
          onClick={handleToggleAutoCapture}
          style={{ padding: "4px 10px" }}
        >
          <span className={`status-dot ${autoCaptureEnabled ? "active" : ""}`} />
          {autoCaptureEnabled ? "ON" : "OFF"}
        </button>
      </div>

      {/* Due Reminders Callout */}
      {dueReminders.length > 0 && (
        <div
          style={{
            background: "var(--warning-subtle)",
            border: "1px solid var(--warning-border)",
            borderRadius: "var(--radius)",
            padding: "8px 10px",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="badge badge-warning">Reminder Due</span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {dueReminders[0].title}
            </span>
          </div>
          {dueReminders[0].note && (
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
              {dueReminders[0].note}
            </div>
          )}
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="btn-primary btn-xs"
              onClick={async () => {
                await resumeReminder(dueReminders[0]);
                refreshStatus();
              }}
            >
              Resume
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={async () => {
                await snoozeReminder(dueReminders[0].id, 15);
                refreshStatus();
              }}
            >
              Snooze 15m
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={async () => {
                await updateReminderStatus(dueReminders[0].id, "dismissed");
                refreshStatus();
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Direct Decision / Note / Learning / Blocker Capture */}
      <section
        style={{
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: 10,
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
            gap: 6,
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
            Quick Decision & Note Capture
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              className="btn-xs"
              onClick={() => setTargetScope("tab")}
              style={{
                borderRadius: "var(--radius-sm)",
                background:
                  targetScope === "tab" ? "var(--accent-subtle)" : "transparent",
                color:
                  targetScope === "tab"
                    ? "var(--accent-hover)"
                    : "var(--text-muted)",
                border:
                  targetScope === "tab"
                    ? "1px solid var(--accent-subtle-border)"
                    : "1px solid var(--border)",
              }}
            >
              This Tab
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={() => setTargetScope("group")}
              style={{
                borderRadius: "var(--radius-sm)",
                background:
                  targetScope === "group" ? "var(--accent-subtle)" : "transparent",
                color:
                  targetScope === "group"
                    ? "var(--accent-hover)"
                    : "var(--text-muted)",
                border:
                  targetScope === "group"
                    ? "1px solid var(--accent-subtle-border)"
                    : "1px solid var(--border)",
              }}
            >
              Tab Group
            </button>
          </div>
        </div>

        {targetScope === "tab" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={activeTab?.url}
            >
              {activeTab ? activeTab.title : "Active browser tab"}
            </div>
            <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn-ghost btn-xs"
                disabled={!isCurrentTabCapturable}
                onClick={async () => {
                  if (!activeTab) return;
                  const res = await togglePendingTaskOnActiveTab(activeTab);
                  refreshStatus();
                  setCaptureResult(
                    res.added
                      ? "✓ Added to Pending Tasks"
                      : "Removed from Pending Tasks",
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
                {activeTabLocation?.tab.pendingTask ? "Pending ✓" : "+ Task"}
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
                  refreshStatus();
                  setCaptureResult(
                    val ? `✓ Importance set to ${val}/5` : "Importance cleared",
                  );
                }}
                style={{ width: "auto", padding: "2px 6px", fontSize: 11 }}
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
                onClick={() => openAppPage("#tasks")}
              >
                Tasks
              </button>
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => openAppPage("#important")}
              >
                Important
              </button>
            </div>
          </div>
        ) : tabGroups.length > 0 ? (
          <select
            value={selectedGroup?.id ?? ""}
            onChange={(e) => setSelectedGroupId(e.target.value)}
            style={{ fontSize: 12, padding: "5px 8px" }}
          >
            {tabGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title} ({g.tabs.length} tabs)
              </option>
            ))}
          </select>
        ) : (
          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Capture tabs first to annotate a group.
          </div>
        )}

        <CaptureEntriesPanel
          compact
          entries={
            targetScope === "group"
              ? (selectedGroup?.entries ?? [])
              : (activeTabLocation?.tab.entries ?? [])
          }
          onAdd={handleAddEntry}
          onToggleResolved={
            targetScope === "group" && selectedGroup
              ? async (entryId) => {
                  await toggleGroupEntryResolved(selectedGroup.id, entryId);
                  refreshStatus();
                }
              : activeTabLocation && activeTab
                ? async (entryId) => {
                    await toggleTabEntryResolved(
                      activeTabLocation.group.id,
                      activeTab.url,
                      entryId,
                    );
                    refreshStatus();
                  }
                : undefined
          }
          onDelete={
            targetScope === "group" && selectedGroup
              ? async (entryId) => {
                  await deleteGroupEntry(selectedGroup.id, entryId);
                  refreshStatus();
                }
              : activeTabLocation && activeTab
                ? async (entryId) => {
                    await deleteTabEntry(
                      activeTabLocation.group.id,
                      activeTab.url,
                      entryId,
                    );
                    refreshStatus();
                  }
                : undefined
          }
          emptyMessage={
            targetScope === "group"
              ? "No group entries yet."
              : "No entries on this tab yet."
          }
        />

        {/* Inline Reminder Trigger & Form */}
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 6 }}>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => {
              setReminderDateTime(toDateTimeLocalValue(Date.now() + 60 * 60_000));
              setReminderError(null);
              setShowReminderForm(!showReminderForm);
            }}
          >
            {showReminderForm
              ? "Hide Reminder"
              : `Schedule Reminder (${targetScope === "group" ? "Group" : "Tab"})`}
          </button>

          {showReminderForm && (
            <form
              onSubmit={handleScheduleInlineReminder}
              style={{
                marginTop: 8,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-ghost btn-xs"
                  onClick={() =>
                    setReminderDateTime(toDateTimeLocalValue(Date.now() + 15 * 60_000))
                  }
                >
                  +15m
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-xs"
                  onClick={() =>
                    setReminderDateTime(toDateTimeLocalValue(Date.now() + 60 * 60_000))
                  }
                >
                  +1h
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-xs"
                  onClick={() =>
                    setReminderDateTime(toDateTimeLocalValue(Date.now() + 3 * 60 * 60_000))
                  }
                >
                  +3h
                </button>
              </div>
              <input
                type="datetime-local"
                value={reminderDateTime}
                onChange={(e) => setReminderDateTime(e.target.value)}
                style={{ fontSize: 12, padding: "5px 8px" }}
              />
              <input
                type="text"
                value={reminderNote}
                onChange={(e) => setReminderNote(e.target.value)}
                placeholder="Resume note (what to check next)..."
                style={{ fontSize: 12, padding: "5px 8px", background: "var(--bg-primary)" }}
              />
              {reminderError && (
                <div style={{ fontSize: 11, color: "var(--danger-hover)" }}>
                  {reminderError}
                </div>
              )}
              <button type="submit" className="btn-primary btn-xs" style={{ fontWeight: 600 }}>
                Save Reminder
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Capture result feedback */}
      {captureResult && (
        <div
          style={{
            padding: "6px 10px",
            borderRadius: "var(--radius)",
            background: captureResult.startsWith("✓")
              ? "var(--success-subtle)"
              : "var(--danger-subtle)",
            color: captureResult.startsWith("✓")
              ? "var(--success)"
              : "var(--danger)",
            fontSize: 12,
            textAlign: "center",
          }}
        >
          {captureResult}
        </div>
      )}

      {/* Primary & Secondary Tab Capture */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <button
          className="btn-primary"
          onClick={() => handleCapture(true)}
          disabled={isCapturing}
          style={{ padding: "8px 10px", fontSize: 12, fontWeight: 600 }}
        >
          {isCapturing ? "Capturing..." : "Capture & Close"}
        </button>
        <button
          className="btn-ghost"
          onClick={() => handleCapture(false)}
          disabled={isCapturing}
          style={{ padding: "8px 10px", fontSize: 12 }}
        >
          Capture Only
        </button>
      </div>

      {/* Status */}
      <div
        style={{
          background: "var(--bg-secondary)",
          borderRadius: "var(--radius)",
          padding: "8px 12px",
          color: "var(--text-muted)",
          fontSize: 12,
          display: "flex",
          justifyContent: "space-between",
        }}
      >
        <span>
          {status ? `${status.tabGroupCount} group(s)` : "Loading..."}
        </span>
        <span>{status ? `${status.sessionCount} session(s)` : ""}</span>
        <span>
          {status
            ? `${status.scheduledReminderCount + status.dueReminderCount} reminder(s)`
            : ""}
        </span>
      </div>

      {/* Quick Workflows */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
        <button
          className="btn-primary btn-sm"
          onClick={() => {
            openAppPage("#auto-cluster");
            window.close();
          }}
          style={{ fontWeight: 600 }}
        >
          Auto-Cluster
        </button>
        <button className="btn-ghost btn-sm" onClick={handleEndDay}>
          End My Day
        </button>
        <button
          className="btn-ghost btn-sm"
          onClick={() => {
            openAppPage("#ask");
            window.close();
          }}
        >
          Ask Brain
        </button>
      </div>

      <footer style={{ textAlign: "center", fontSize: 11, color: "var(--text-muted)" }}>
        Research Brain v0.3.0
      </footer>
    </div>
  );
}
