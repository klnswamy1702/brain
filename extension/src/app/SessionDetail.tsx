import { useState, useEffect, useCallback } from "react";
import type {
  CapturedTab,
  CaptureEntry,
  CaptureEntryKind,
  ImportanceLevel,
  ResearchSource,
  Session,
  TabGroup,
  TabInfo,
} from "../shared/types";
import { captureCurrentTabs, openTab, openTabs } from "../shared/tabs";
import { storage } from "../shared/storage";
import {
  BRAIN_DRAG_MIME,
  cleanTitle,
  deriveResearchState,
  extractDroppedTabs,
  getCleanDomain,
  mergeSourcesIntoSession,
  normalizeTabUrl,
  type BrainDragPayload,
} from "../shared/session-generator";
import { createCaptureEntry, ENTRY_KIND_META } from "../shared/capture";
import {
  IMPORTANCE_LEVELS,
  IMPORTANCE_META,
  addOrAssignTabsToSessionGroup,
  assignSourceToSessionGroup,
  createSessionGroup,
  deleteSessionGroup,
  formatExpiryRemaining,
  getSessionSources,
  renameSessionGroup,
} from "../shared/workspace";
import { CaptureEntriesPanel } from "../components/CaptureEntriesPanel";
import { ReminderModal, type ReminderTarget } from "../components/ReminderModal";
import { TemporaryModal, type TemporaryModalTarget } from "../components/TemporaryModal";

interface SessionDetailProps {
  session: Session;
  onBack: () => void;
  onUpdateSession: (updated: Session) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onRefresh?: () => Promise<void> | void;
}

export function SessionDetail({
  session,
  onBack,
  onUpdateSession,
  onDeleteSession,
  onRefresh,
}: SessionDetailProps) {
  // Ensure research state is derived for full fidelity
  const derivedState = deriveResearchState(session);

  // Editable fields
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [title, setTitle] = useState(session.title);

  const [objective, setObjective] = useState(
    session.objective || derivedState.objective,
  );
  const [isEditingObjective, setIsEditingObjective] = useState(false);

  const [summary, setSummary] = useState(session.summary || "");
  const [isEditingSummary, setIsEditingSummary] = useState(false);

  const [learnings, setLearnings] = useState<string[]>(derivedState.learnings);
  const [newLearning, setNewLearning] = useState("");

  const [insights, setInsights] = useState<string[]>(derivedState.insights);
  const [newInsight, setNewInsight] = useState("");

  const [unresolved, setUnresolved] = useState<string[]>(derivedState.unresolved);
  const [newQuestion, setNewQuestion] = useState("");

  const [stoppingPoint, setStoppingPoint] = useState(
    session.stoppingPoint || derivedState.stoppingPoint,
  );

  const [sessionEntries, setSessionEntries] = useState<CaptureEntry[]>(
    session.entries ?? [],
  );
  const [expandedSourceUrl, setExpandedSourceUrl] = useState<string | null>(null);
  const [reminderTarget, setReminderTarget] = useState<ReminderTarget | null>(null);
  const [tempTarget, setTempTarget] = useState<TemporaryModalTarget | null>(null);

  // Manual source regrouping state
  const [showNewGroupForm, setShowNewGroupForm] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupTitle, setEditingGroupTitle] = useState("");
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(
    new Set(),
  );
  const [dragOverGroupKey, setDragOverGroupKey] = useState<string | null>(null);
  const [draggingSourceUrl, setDraggingSourceUrl] = useState<string | null>(null);

  // Sources search/filter
  const [sourceSearch, setSourceSearch] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isContinuing, setIsContinuing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Add / Drag-and-Drop Tabs Builder (open by default on blank sessions)
  const initialSourceCount =
    session.sources?.length || session.tabs?.length || 0;
  const [showAddTabsPanel, setShowAddTabsPanel] = useState(
    initialSourceCount === 0,
  );
  const [pickerSourceTab, setPickerSourceTab] = useState<"open" | "groups">("open");
  const [openBrowserTabs, setOpenBrowserTabs] = useState<CapturedTab[]>([]);
  const [savedTabGroups, setSavedTabGroups] = useState<TabGroup[]>([]);
  const [newTabUrl, setNewTabUrl] = useState("");
  const [newTabTitle, setNewTabTitle] = useState("");
  const [newTabError, setNewTabError] = useState<string | null>(null);
  const [isDragOverSources, setIsDragOverSources] = useState(false);

  const loadAvailableTabs = useCallback(async () => {
    const [groups, current] = await Promise.all([
      storage.get("tabGroups"),
      captureCurrentTabs().catch(() => [] as CapturedTab[]),
    ]);
    setSavedTabGroups(groups);
    setOpenBrowserTabs(current);
  }, []);

  useEffect(() => {
    if (showAddTabsPanel) {
      void loadAvailableTabs();
    }
  }, [showAddTabsPanel, loadAvailableTabs]);

  const sources: ResearchSource[] = getSessionSources(session);
  const sourceGroups = session.sourceGroups ?? [];

  const getCurrentSnapshot = (): Session => ({
    ...session,
    title,
    objective,
    summary,
    sources,
    sourceGroups,
    keyLearnings: learnings,
    insights,
    openQuestions: unresolved,
    entries: sessionEntries,
    stoppingPoint,
  });

  const handleToggleSourcePendingTask = async (sourceUrl: string) => {
    let added = false;
    const nextSources = sources.map((s) => {
      if (s.url !== sourceUrl) return s;
      if (s.pendingTask) {
        added = false;
        return { ...s, pendingTask: undefined };
      }
      added = true;
      return {
        ...s,
        pendingTask: { addedAt: Date.now(), done: false },
      };
    });
    await saveChanges({ sources: nextSources });
    setFeedback(
      added
        ? "✓ Added tab to Pending Tasks."
        : "Removed tab from Pending Tasks.",
    );
    setTimeout(() => setFeedback(null), 3000);
  };

  const handleChangeSourceImportance = async (
    sourceUrl: string,
    importance?: ImportanceLevel,
  ) => {
    const nextSources = sources.map((s) =>
      s.url === sourceUrl ? { ...s, importance } : s,
    );
    await saveChanges({ sources: nextSources });
  };

  const handleCreateManualGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const updated = createSessionGroup(getCurrentSnapshot(), newGroupName);
    await onUpdateSession(updated);
    setNewGroupName("");
    setShowNewGroupForm(false);
    setFeedback("✓ Created session tab group.");
    setTimeout(() => setFeedback(null), 3000);
  };

  const handleRenameManualGroup = async (groupId: string) => {
    if (!editingGroupTitle.trim()) return;
    const updated = renameSessionGroup(
      getCurrentSnapshot(),
      groupId,
      editingGroupTitle,
    );
    await onUpdateSession(updated);
    setEditingGroupId(null);
    setEditingGroupTitle("");
  };

  const handleDeleteManualGroup = async (groupId: string) => {
    const updated = deleteSessionGroup(getCurrentSnapshot(), groupId, false);
    await onUpdateSession(updated);
    setFeedback("Group removed - tabs moved to Ungrouped.");
    setTimeout(() => setFeedback(null), 3000);
  };

  const handleMoveSourceToGroup = async (
    sourceUrl: string,
    targetGroupId?: string,
    insertBeforeUrl?: string,
  ) => {
    const updated = assignSourceToSessionGroup(
      getCurrentSnapshot(),
      sourceUrl,
      targetGroupId,
      insertBeforeUrl,
    );
    await onUpdateSession(updated);
  };

  const handleDropOnGroupContainer = async (
    dataTransfer: DataTransfer,
    targetGroupId?: string,
    insertBeforeUrl?: string,
  ) => {
    setDragOverGroupKey(null);
    setIsDragOverSources(false);
    setDraggingSourceUrl(null);

    const rawBrain = dataTransfer.getData(BRAIN_DRAG_MIME);
    if (rawBrain) {
      try {
        const parsed = JSON.parse(rawBrain) as BrainDragPayload;
        if (
          parsed.kind === "session-source" &&
          parsed.sessionId === session.id &&
          parsed.url
        ) {
          await handleMoveSourceToGroup(
            parsed.url,
            targetGroupId,
            insertBeforeUrl,
          );
          const groupLabel =
            sourceGroups.find((sg) => sg.id === targetGroupId)?.title ??
            "Ungrouped";
          setFeedback(`✓ Moved tab to "${groupLabel}".`);
          setTimeout(() => setFeedback(null), 2500);
          return;
        }
      } catch {
        // fall through
      }
    }

    const { tabs, entries } = extractDroppedTabs(dataTransfer);
    if (tabs.length === 0) {
      setFeedback("Drop a tab, tab group, or http(s) URL here.");
      setTimeout(() => setFeedback(null), 3000);
      return;
    }

    const { session: merged, addedCount } = addOrAssignTabsToSessionGroup(
      getCurrentSnapshot(),
      tabs,
      entries,
      targetGroupId,
    );
    setLearnings(merged.keyLearnings ?? learnings);
    setUnresolved(merged.openQuestions ?? unresolved);
    setSessionEntries(merged.entries ?? sessionEntries);
    await onUpdateSession(merged);
    setFeedback(
      addedCount > 0
        ? `✓ Added ${addedCount} tab${addedCount === 1 ? "" : "s"}.`
        : "Updated tab group assignment.",
    );
    setTimeout(() => setFeedback(null), 3000);
  };

  const toggleCollapseGroup = (groupId: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const tabCount = session.tabCount || sources.length;

  const filteredSources = sources.filter((s) => {
    if (!sourceSearch.trim()) return true;
    const query = sourceSearch.toLowerCase();
    return (
      s.title.toLowerCase().includes(query) ||
      s.url.toLowerCase().includes(query) ||
      (s.domain && s.domain.toLowerCase().includes(query))
    );
  });

  // Save session edits
  const saveChanges = async (partial: Partial<Session>) => {
    const nextEntries = partial.entries ?? sessionEntries;
    const nextLearnings = partial.keyLearnings ?? learnings;
    const nextUnresolved = partial.openQuestions ?? unresolved;
    const updated: Session = {
      ...session,
      ...partial,
      title: partial.title ?? title,
      objective: partial.objective ?? objective,
      summary: partial.summary ?? summary,
      keyLearnings: nextLearnings,
      insights: partial.insights ?? insights,
      openQuestions: nextUnresolved,
      entries: nextEntries,
      decisions: nextEntries.filter((e) => e.kind === "decision").map((e) => e.text),
      notes: nextEntries.filter((e) => e.kind === "note").map((e) => e.text),
      stoppingPoint: partial.stoppingPoint ?? stoppingPoint,
      researchState: {
        objective: partial.objective ?? objective,
        learnings: nextLearnings,
        insights: partial.insights ?? insights,
        unresolved: nextUnresolved,
        stoppingPoint: partial.stoppingPoint ?? stoppingPoint,
      },
    };
    await onUpdateSession(updated);
    setFeedback("✓ Changes saved to session notebook.");
    setTimeout(() => setFeedback(null), 3000);
  };

  const handleAddSessionEntry = async (kind: CaptureEntryKind, text: string) => {
    const entry = createCaptureEntry(kind, text);
    const nextEntries = [entry, ...sessionEntries];
    setSessionEntries(nextEntries);
    const nextLearnings =
      kind === "learning" && !learnings.includes(entry.text)
        ? [entry.text, ...learnings]
        : learnings;
    const nextUnresolved =
      kind === "blocker" && !unresolved.includes(entry.text)
        ? [entry.text, ...unresolved]
        : unresolved;
    setLearnings(nextLearnings);
    setUnresolved(nextUnresolved);
    await saveChanges({
      entries: nextEntries,
      keyLearnings: nextLearnings,
      openQuestions: nextUnresolved,
    });
  };

  const handleToggleSessionEntryResolved = async (entryId: string) => {
    const nextEntries = sessionEntries.map((e) =>
      e.id === entryId ? { ...e, resolved: !e.resolved, updatedAt: Date.now() } : e,
    );
    setSessionEntries(nextEntries);
    await saveChanges({ entries: nextEntries });
  };

  const handleDeleteSessionEntry = async (entryId: string) => {
    const nextEntries = sessionEntries.filter((e) => e.id !== entryId);
    setSessionEntries(nextEntries);
    await saveChanges({ entries: nextEntries });
  };

  const handleAddSourceEntry = async (
    sourceUrl: string,
    kind: CaptureEntryKind,
    text: string,
  ) => {
    const entry = createCaptureEntry(kind, text);
    const nextSources = sources.map((s) =>
      s.url === sourceUrl ? { ...s, entries: [entry, ...(s.entries ?? [])] } : s,
    );
    await saveChanges({ sources: nextSources });
  };

  const handleToggleSourceEntryResolved = async (
    sourceUrl: string,
    entryId: string,
  ) => {
    const nextSources = sources.map((s) => {
      if (s.url !== sourceUrl) return s;
      return {
        ...s,
        entries: (s.entries ?? []).map((e) =>
          e.id === entryId
            ? { ...e, resolved: !e.resolved, updatedAt: Date.now() }
            : e,
        ),
      };
    });
    await saveChanges({ sources: nextSources });
  };

  const handleDeleteSourceEntry = async (sourceUrl: string, entryId: string) => {
    const nextSources = sources.map((s) => {
      if (s.url !== sourceUrl) return s;
      return {
        ...s,
        entries: (s.entries ?? []).filter((e) => e.id !== entryId),
      };
    });
    await saveChanges({ sources: nextSources });
  };

  const addTabsToSession = async (
    incoming: (CapturedTab | ResearchSource | TabInfo)[],
    extraEntries: CaptureEntry[] = [],
  ) => {
    if (incoming.length === 0) return;
    const currentSnapshot: Session = {
      ...session,
      title,
      objective,
      summary,
      sources,
      keyLearnings: learnings,
      insights,
      openQuestions: unresolved,
      entries: sessionEntries,
      stoppingPoint,
    };
    const { session: merged, addedCount } = mergeSourcesIntoSession(
      currentSnapshot,
      incoming,
      extraEntries,
    );
    setLearnings(merged.keyLearnings ?? learnings);
    setUnresolved(merged.openQuestions ?? unresolved);
    setSessionEntries(merged.entries ?? sessionEntries);
    if (merged.stoppingPoint) setStoppingPoint(merged.stoppingPoint);
    if (merged.objective) setObjective(merged.objective);

    await onUpdateSession(merged);
    setFeedback(
      addedCount > 0
        ? `✓ Added ${addedCount} tab${addedCount === 1 ? "" : "s"} to session.`
        : "Tab(s) already in this session.",
    );
    setTimeout(() => setFeedback(null), 3000);
  };

  const handleAddNewTab = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeTabUrl(newTabUrl);
    if (!normalized) {
      setNewTabError("Enter a valid http(s) URL or domain (e.g. react.dev).");
      return;
    }
    setNewTabError(null);
    await addTabsToSession([
      {
        url: normalized.url,
        title: newTabTitle.trim() || normalized.titleFallback,
      },
    ]);
    setNewTabUrl("");
    setNewTabTitle("");
  };

  const handleRemoveSource = async (urlToRemove: string) => {
    const nextSources = sources.filter((s) => s.url !== urlToRemove);
    await saveChanges({
      sources: nextSources,
      tabCount: nextSources.length,
    });
  };

  const handleDropOnSources = async (dataTransfer: DataTransfer) => {
    setIsDragOverSources(false);
    const { tabs, entries } = extractDroppedTabs(dataTransfer);
    if (tabs.length === 0) {
      setFeedback("Drop a tab, tab group, or http(s) URL to add it.");
      setTimeout(() => setFeedback(null), 3000);
      return;
    }
    await addTabsToSession(tabs, entries);
  };

  // Continue Research action
  const handleContinueResearch = async () => {
    if (sources.length === 0) {
      setFeedback("No sources recorded to reopen.");
      return;
    }
    setIsContinuing(true);
    try {
      const urls = sources.map((s) => s.url);
      const count = await openTabs(urls);
      setFeedback(`✓ Opened ${count} research tab${count === 1 ? "" : "s"} in Chrome to continue!`);
    } catch (err: any) {
      setFeedback(`Failed to open tabs: ${err?.message || String(err)}`);
    } finally {
      setIsContinuing(false);
    }
  };

  // Delete session action
  const handleDelete = async () => {
    if (
      !window.confirm(
        `Are you sure you want to delete "${session.title}"? This cannot be undone.`,
      )
    ) {
      return;
    }
    setIsDeleting(true);
    await onDeleteSession(session.id);
  };

  // Helper formatting
  const formatDateTime = (ts: number) =>
    new Date(ts).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

  const getFaviconUrl = (source: ResearchSource) => {
    if (source.favIconUrl) return source.favIconUrl;
    try {
      return `https://www.google.com/s2/favicons?domain=${new URL(source.url).hostname}&sz=16`;
    } catch {
      return undefined;
    }
  };

  return (
    <div style={{ maxWidth: 880, margin: "0 auto", padding: "28px 24px" }}>
      {/* Top Navigation & Breadcrumb */}
      <nav
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 24,
        }}
      >
        <button
          className="btn-ghost"
          onClick={onBack}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 13,
            padding: "6px 12px",
          }}
        >
          <span>←</span> Back to All Sessions
        </button>

        <div style={{ display: "flex", gap: 8 }}>
          <button
            className="btn-ghost"
            onClick={() =>
              setReminderTarget({
                targetType: "session",
                targetId: session.id,
                sessionId: session.id,
                title: session.title,
              })
            }
            style={{
              padding: "7px 14px",
              fontSize: 13,
            }}
          >
            Schedule Reminder
          </button>
          <button
            className="btn-primary"
            onClick={handleContinueResearch}
            disabled={isContinuing}
            style={{
              padding: "7px 14px",
              fontSize: 13,
              fontWeight: 600,
              color: "white",
            }}
          >
            {isContinuing ? "Reopening tabs..." : "Continue Research"}
          </button>
          <button
            className="btn-ghost"
            onClick={handleDelete}
            disabled={isDeleting}
            style={{
              padding: "7px 14px",
              fontSize: 13,
              color: "var(--danger)",
              borderColor: "var(--danger-border)",
            }}
          >
            {isDeleting ? "Deleting..." : "Delete Session"}
          </button>
        </div>
      </nav>

      {/* Feedback banner */}
      {feedback && (
        <div
          style={{
            padding: "10px 16px",
            borderRadius: "var(--radius)",
            background: feedback.startsWith("✓")
              ? "var(--success-subtle)"
              : "var(--danger-subtle)",
            color: feedback.startsWith("✓") ? "var(--success)" : "var(--danger)",
            fontSize: 13,
            fontWeight: 500,
            marginBottom: 20,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            border: `1px solid ${feedback.startsWith("✓") ? "var(--success-border)" : "var(--danger)"}`,
          }}
        >
          <span>{feedback}</span>
          <button
            onClick={() => setFeedback(null)}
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

      {/* Session Title Header Card */}
      <header
        style={{
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          padding: "24px 28px",
          marginBottom: 24,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
          <div style={{ flex: 1 }}>
            {isEditingTitle ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setIsEditingTitle(false);
                  saveChanges({ title });
                }}
                style={{ display: "flex", gap: 8, maxWidth: 600 }}
              >
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  autoFocus
                  style={{ fontSize: 18, fontWeight: 600, padding: "6px 10px" }}
                />
                <button className="btn-primary" type="submit" style={{ padding: "6px 12px", fontSize: 13 }}>
                  Save
                </button>
                <button
                  className="btn-ghost"
                  type="button"
                  onClick={() => {
                    setTitle(session.title);
                    setIsEditingTitle(false);
                  }}
                  style={{ padding: "6px 12px", fontSize: 13 }}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <h1 style={{ fontSize: 22, fontWeight: 700, color: "var(--text-primary)" }}>
                  {title}
                </h1>
                <button
                  className="btn-ghost"
                  onClick={() => setIsEditingTitle(true)}
                  style={{ padding: "2px 8px", fontSize: 11 }}
                  title="Rename session"
                >
                  Edit Title
                </button>
              </div>
            )}

            {/* Metadata Pills */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                marginTop: 12,
                flexWrap: "wrap",
                fontSize: 12,
                color: "var(--text-secondary)",
              }}
            >
              <span>Created {formatDateTime(session.createdAt)}</span>
              {session.endedAt && session.endedAt !== session.createdAt && (
                <span>• Ended {formatDateTime(session.endedAt)}</span>
              )}
              <span
                style={{
                  background: "var(--accent-subtle)",
                  color: "var(--accent-hover)",
                  padding: "2px 8px",
                  borderRadius: 9999,
                  fontWeight: 600,
                }}
              >
                {tabCount} tabs captured
              </span>
            </div>

            {/* Topics tags */}
            {session.topics && session.topics.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 14 }}>
                {session.topics.map((topic, idx) => (
                  <span
                    key={idx}
                    style={{
                      background: "var(--bg-tertiary)",
                      border: "1px solid var(--border)",
                      color: "var(--text-primary)",
                      padding: "3px 10px",
                      borderRadius: 9999,
                      fontSize: 12,
                      fontWeight: 500,
                    }}
                  >
                    {topic}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ── Research State Notebook Grid ── */}
      <div style={{ display: "flex", flexDirection: "column", gap: 20, marginBottom: 28 }}>
        {/* 1. Research Objective Card */}
        <section
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "18px 20px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h2 style={sectionHeaderStyle}>Research Objective</h2>
              <span style={fidelityBadgeStyle}>Derived from Scope</span>
            </div>
            {!isEditingObjective && (
              <button
                className="btn-ghost"
                onClick={() => setIsEditingObjective(true)}
                style={{ padding: "2px 8px", fontSize: 11 }}
              >
                Edit
              </button>
            )}
          </div>

          {isEditingObjective ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <textarea
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                rows={3}
                style={{ width: "100%", resize: "vertical" }}
              />
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn-primary"
                  onClick={() => {
                    setIsEditingObjective(false);
                    saveChanges({ objective });
                  }}
                  style={{ padding: "4px 12px", fontSize: 12 }}
                >
                  Save
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => {
                    setObjective(session.objective || derivedState.objective);
                    setIsEditingObjective(false);
                  }}
                  style={{ padding: "4px 12px", fontSize: 12 }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--text-primary)" }}>
              {objective}
            </p>
          )}
        </section>

        {/* 2. Executive Summary Card */}
        <section
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "18px 20px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h2 style={sectionHeaderStyle}>Executive Summary</h2>
              <span style={fidelityBadgeStyle}>Synthesized Interpretation</span>
            </div>
            {!isEditingSummary && (
              <button
                className="btn-ghost"
                onClick={() => setIsEditingSummary(true)}
                style={{ padding: "2px 8px", fontSize: 11 }}
              >
                Edit
              </button>
            )}
          </div>

          {isEditingSummary ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <textarea
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                rows={4}
                style={{ width: "100%", resize: "vertical" }}
              />
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn-primary"
                  onClick={() => {
                    setIsEditingSummary(false);
                    saveChanges({ summary });
                  }}
                  style={{ padding: "4px 12px", fontSize: 12 }}
                >
                  Save
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => {
                    setSummary(session.summary || "");
                    setIsEditingSummary(false);
                  }}
                  style={{ padding: "4px 12px", fontSize: 12 }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <p
              style={{
                fontSize: 14,
                lineHeight: 1.6,
                color: "var(--text-primary)",
                whiteSpace: "pre-line",
              }}
            >
              {summary || "No executive summary available."}
            </p>
          )}
        </section>

        {/* Two-column layout for Learnings & Unresolved */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
          {/* 3. What Was Learned */}
          <section
            style={{
              background: "var(--bg-secondary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "18px 20px",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <h2 style={sectionHeaderStyle}>What Was Learned</h2>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, marginBottom: 12 }}>
              {learnings.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    background: "var(--bg-primary)",
                    padding: "8px 10px",
                    borderRadius: 4,
                    border: "1px solid var(--border)",
                    fontSize: 13,
                    lineHeight: 1.45,
                  }}
                >
                  <span style={{ color: "var(--accent)", marginTop: 1 }}>•</span>
                  <span style={{ flex: 1 }}>{item}</span>
                  <button
                    onClick={() => {
                      const updated = learnings.filter((_, i) => i !== idx);
                      setLearnings(updated);
                      saveChanges({ keyLearnings: updated });
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--text-muted)",
                      cursor: "pointer",
                      fontSize: 14,
                      padding: 0,
                    }}
                    title="Remove learning"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {/* Add Learning input */}
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="text"
                value={newLearning}
                onChange={(e) => setNewLearning(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newLearning.trim()) {
                    e.preventDefault();
                    const updated = [...learnings, newLearning.trim()];
                    setLearnings(updated);
                    setNewLearning("");
                    saveChanges({ keyLearnings: updated });
                  }
                }}
                placeholder="+ Add takeaway..."
                style={{ fontSize: 12, padding: "5px 8px", flex: 1 }}
              />
              <button
                className="btn-ghost"
                type="button"
                onClick={() => {
                  if (newLearning.trim()) {
                    const updated = [...learnings, newLearning.trim()];
                    setLearnings(updated);
                    setNewLearning("");
                    saveChanges({ keyLearnings: updated });
                  }
                }}
                style={{ padding: "4px 8px", fontSize: 11 }}
              >
                Add
              </button>
            </div>
          </section>

          {/* 4. What Remains Unresolved */}
          <section
            style={{
              background: "var(--bg-secondary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "18px 20px",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <h2 style={sectionHeaderStyle}>What Remains Unresolved</h2>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, marginBottom: 12 }}>
              {unresolved.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    background: "var(--bg-primary)",
                    padding: "8px 10px",
                    borderRadius: 4,
                    border: "1px solid var(--border)",
                    fontSize: 13,
                    lineHeight: 1.45,
                  }}
                >
                  <span style={{ color: "var(--warning)", fontWeight: 700, marginTop: 1 }}>?</span>
                  <span style={{ flex: 1 }}>{item}</span>
                  <button
                    onClick={() => {
                      const updated = unresolved.filter((_, i) => i !== idx);
                      setUnresolved(updated);
                      saveChanges({ openQuestions: updated });
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--text-muted)",
                      cursor: "pointer",
                      fontSize: 14,
                      padding: 0,
                    }}
                    title="Remove question"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {/* Add Question input */}
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="text"
                value={newQuestion}
                onChange={(e) => setNewQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newQuestion.trim()) {
                    e.preventDefault();
                    const updated = [...unresolved, newQuestion.trim()];
                    setUnresolved(updated);
                    setNewQuestion("");
                    saveChanges({ openQuestions: updated });
                  }
                }}
                placeholder="+ Add unresolved question..."
                style={{ fontSize: 12, padding: "5px 8px", flex: 1 }}
              />
              <button
                className="btn-ghost"
                type="button"
                onClick={() => {
                  if (newQuestion.trim()) {
                    const updated = [...unresolved, newQuestion.trim()];
                    setUnresolved(updated);
                    setNewQuestion("");
                    saveChanges({ openQuestions: updated });
                  }
                }}
                style={{ padding: "4px 8px", fontSize: 11 }}
              >
                Add
              </button>
            </div>
          </section>
        </div>

        {/* 5. Decisions, Notes & Follow-ups */}
        <section
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "18px 20px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <h2 style={sectionHeaderStyle}>Decisions, Notes & Follow-ups</h2>
            <span style={fidelityBadgeStyle}>User Captured</span>
          </div>
          <CaptureEntriesPanel
            entries={sessionEntries}
            onAdd={handleAddSessionEntry}
            onToggleResolved={handleToggleSessionEntryResolved}
            onDelete={handleDeleteSessionEntry}
            emptyMessage="Record key decisions, notes, learnings, or blockers for this research session."
          />
        </section>

        {/* 6. Key Insights & Analytical Observations */}
        {insights.length > 0 && (
          <section
            style={{
              background: "var(--bg-secondary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "18px 20px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <h2 style={sectionHeaderStyle}>Key Insights & Observations</h2>
              <span style={fidelityBadgeStyle}>Analytical Synthesis</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {insights.map((insight, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    gap: 10,
                    fontSize: 13,
                    lineHeight: 1.5,
                    color: "var(--text-primary)",
                  }}
                >
                  <span style={{ color: "var(--accent)" }}>◆</span>
                  <span>{insight}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 6. Where Research Stopped */}
        <section
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "16px 20px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <h3 style={{ fontSize: 13, fontWeight: 600, color: "var(--text-secondary)", textTransform: "uppercase" }}>
                Where Research Stopped
              </h3>
            </div>
            <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              {stoppingPoint}
            </p>
          </div>
          <button
            className="btn-primary"
            onClick={handleContinueResearch}
            style={{
              flexShrink: 0,
              padding: "6px 12px",
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            Resume Here
          </button>
        </section>
      </div>

      {/* ── 7. Captured Sources Archive ── */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!isDragOverSources) setIsDragOverSources(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setIsDragOverSources(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          void handleDropOnSources(e.dataTransfer);
        }}
        style={{
          background: "var(--bg-secondary)",
          border: isDragOverSources
            ? "1px solid var(--accent)"
            : "1px solid var(--border)",
          borderRadius: 12,
          padding: "20px 24px",
          transition: "border-color 150ms ease",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 16,
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700 }}>
              Captured Sources ({sources.length})
            </h2>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
              Drag tabs or URLs here, or add from below
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <input
              type="text"
              value={sourceSearch}
              onChange={(e) => setSourceSearch(e.target.value)}
              placeholder="Filter sources..."
              style={{ fontSize: 12, padding: "5px 10px", width: 170 }}
            />
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setShowNewGroupForm((v) => !v)}
              style={{ fontSize: 12, padding: "5px 12px" }}
              title="Create a manual group to organize session tabs"
            >
              + New Group
            </button>
            <button
              className="btn-primary"
              onClick={() => setShowAddTabsPanel((v) => !v)}
              style={{ fontSize: 12, padding: "5px 12px", fontWeight: 600 }}
            >
              {showAddTabsPanel ? "Hide Tab Picker" : "+ Add Tabs"}
            </button>
            <button
              className="btn-ghost"
              onClick={handleContinueResearch}
              style={{ fontSize: 12, padding: "5px 12px" }}
              title="Open all sources as tabs in Chrome"
            >
              Open All ({sources.length})
            </button>
          </div>
        </div>

        {/* Inline Manual Group Creator */}
        {showNewGroupForm && (
          <form
            onSubmit={handleCreateManualGroup}
            style={{
              display: "flex",
              gap: 8,
              alignItems: "center",
              marginBottom: 14,
              padding: "10px 12px",
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
            }}
          >
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="New group name (e.g. Benchmarks, Core Docs, Pricing)..."
              autoFocus
              style={{ flex: 1, fontSize: 12, padding: "6px 10px" }}
            />
            <button type="submit" className="btn-primary btn-sm">
              Create Group
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                setShowNewGroupForm(false);
                setNewGroupName("");
              }}
            >
              Cancel
            </button>
          </form>
        )}

        {/* Add New or Existing Tabs Panel */}
        {showAddTabsPanel && (
          <div
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: 14,
              marginBottom: 16,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            {/* Add New Tab by URL */}
            <form
              onSubmit={handleAddNewTab}
              style={{ display: "flex", flexDirection: "column", gap: 8 }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.5px",
                  color: "var(--text-secondary)",
                }}
              >
                Add New Tab by URL
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="text"
                  value={newTabUrl}
                  onChange={(e) => {
                    setNewTabUrl(e.target.value);
                    if (newTabError) setNewTabError(null);
                  }}
                  placeholder="https://example.com/article or domain.com..."
                  style={{ flex: 2, minWidth: 200, fontSize: 12, padding: "6px 10px" }}
                />
                <input
                  type="text"
                  value={newTabTitle}
                  onChange={(e) => setNewTabTitle(e.target.value)}
                  placeholder="Optional title..."
                  style={{ flex: 1, minWidth: 140, fontSize: 12, padding: "6px 10px" }}
                />
                <button
                  type="submit"
                  className="btn-primary btn-sm"
                  style={{ fontWeight: 600 }}
                >
                  + Add Tab
                </button>
              </div>
              {newTabError && (
                <div style={{ fontSize: 11, color: "var(--danger-hover)" }}>
                  {newTabError}
                </div>
              )}
            </form>

            {/* Add Existing Tabs (Open Browser Tabs or Saved Tab Groups) */}
            <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  marginBottom: 10,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.5px",
                      color: "var(--text-secondary)",
                      marginRight: 6,
                    }}
                  >
                    Add Existing Tabs
                  </span>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => setPickerSourceTab("open")}
                    style={{
                      borderRadius: "var(--radius-sm)",
                      background:
                        pickerSourceTab === "open"
                          ? "var(--accent-subtle)"
                          : "transparent",
                      color:
                        pickerSourceTab === "open"
                          ? "var(--accent-hover)"
                          : "var(--text-muted)",
                      border:
                        pickerSourceTab === "open"
                          ? "1px solid var(--accent-subtle-border)"
                          : "1px solid var(--border)",
                    }}
                  >
                    Open Tabs ({openBrowserTabs.length})
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => setPickerSourceTab("groups")}
                    style={{
                      borderRadius: "var(--radius-sm)",
                      background:
                        pickerSourceTab === "groups"
                          ? "var(--accent-subtle)"
                          : "transparent",
                      color:
                        pickerSourceTab === "groups"
                          ? "var(--accent-hover)"
                          : "var(--text-muted)",
                      border:
                        pickerSourceTab === "groups"
                          ? "1px solid var(--accent-subtle-border)"
                          : "1px solid var(--border)",
                    }}
                  >
                    Saved Tab Groups ({savedTabGroups.length})
                  </button>
                </div>

                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={() => void loadAvailableTabs()}
                  >
                    Refresh
                  </button>
                  {pickerSourceTab === "open" && openBrowserTabs.length > 0 && (
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={() => void addTabsToSession(openBrowserTabs)}
                    >
                      Add All Open
                    </button>
                  )}
                </div>
              </div>

              {pickerSourceTab === "open" ? (
                openBrowserTabs.length === 0 ? (
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    No open http(s) browser tabs found.
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      maxHeight: 220,
                      overflowY: "auto",
                    }}
                  >
                    {openBrowserTabs.map((tab, idx) => {
                      const alreadyAdded = sources.some((s) => s.url === tab.url);
                      return (
                        <div
                          key={`${tab.url}-${idx}`}
                          draggable
                          onDragStart={(e) => {
                            const payload: BrainDragPayload = { kind: "tab", tab };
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
                            gap: 8,
                            padding: "6px 8px",
                            borderRadius: "var(--radius-sm)",
                            background: "var(--bg-secondary)",
                            border: "1px solid var(--border)",
                          }}
                        >
                          <span
                            style={{
                              color: "var(--text-muted)",
                              fontSize: 11,
                              cursor: "grab",
                              userSelect: "none",
                            }}
                            title="Drag into Captured Sources below"
                          >
                            ⋮⋮
                          </span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: 12,
                                fontWeight: 500,
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                              title={tab.title}
                            >
                              {tab.title}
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
                          {alreadyAdded ? (
                            <span className="badge badge-success">Added</span>
                          ) : (
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              onClick={() => void addTabsToSession([tab])}
                            >
                              + Add
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : savedTabGroups.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  No saved tab groups available yet.
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    maxHeight: 260,
                    overflowY: "auto",
                  }}
                >
                  {savedTabGroups.map((grp) => (
                    <div
                      key={grp.id}
                      style={{
                        background: "var(--bg-secondary)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius-sm)",
                        padding: 8,
                      }}
                    >
                      <div
                        draggable
                        onDragStart={(e) => {
                          const payload: BrainDragPayload = {
                            kind: "group",
                            groupId: grp.id,
                            title: grp.title,
                            tabs: grp.tabs,
                            entries: grp.entries,
                          };
                          e.dataTransfer.setData(
                            BRAIN_DRAG_MIME,
                            JSON.stringify(payload),
                          );
                          e.dataTransfer.effectAllowed = "copy";
                        }}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          marginBottom: 6,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span
                            style={{
                              color: "var(--text-muted)",
                              fontSize: 11,
                              cursor: "grab",
                              userSelect: "none",
                            }}
                            title="Drag entire group into Captured Sources below"
                          >
                            ⋮⋮
                          </span>
                          <span style={{ fontSize: 12, fontWeight: 600 }}>
                            {grp.title}
                          </span>
                          <span className="badge badge-neutral">
                            {grp.tabs.length}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() =>
                            void addTabsToSession(grp.tabs, grp.entries ?? [])
                          }
                        >
                          + Add Group
                        </button>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        {grp.tabs.map((t, tidx) => {
                          const alreadyAdded = sources.some((s) => s.url === t.url);
                          return (
                            <div
                              key={`${t.url}-${tidx}`}
                              draggable
                              onDragStart={(e) => {
                                e.stopPropagation();
                                const payload: BrainDragPayload = {
                                  kind: "tab",
                                  tab: t,
                                };
                                e.dataTransfer.setData(
                                  BRAIN_DRAG_MIME,
                                  JSON.stringify(payload),
                                );
                                e.dataTransfer.setData("text/uri-list", t.url);
                                e.dataTransfer.setData("text/plain", t.url);
                                e.dataTransfer.effectAllowed = "copy";
                              }}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                padding: "4px 6px",
                                borderRadius: "var(--radius-sm)",
                                background: "var(--bg-primary)",
                              }}
                            >
                              <span
                                style={{
                                  color: "var(--text-muted)",
                                  fontSize: 11,
                                  cursor: "grab",
                                  userSelect: "none",
                                }}
                              >
                                ⋮⋮
                              </span>
                              <span
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  fontSize: 12,
                                  whiteSpace: "nowrap",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                }}
                                title={t.url}
                              >
                                {t.title}
                              </span>
                              {alreadyAdded ? (
                                <span className="badge badge-success">Added</span>
                              ) : (
                                <button
                                  type="button"
                                  className="btn-ghost btn-xs"
                                  onClick={() => void addTabsToSession([t])}
                                >
                                  + Add
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {(() => {
          const renderSourceRow = (source: ResearchSource, idx: number) => {
            const sourceEntries = source.entries ?? [];
            const isSourceExpanded = expandedSourceUrl === source.url;
            const isBeingDragged = draggingSourceUrl === source.url;
            return (
              <div
                key={`${source.url}-${idx}`}
                draggable
                onDragStart={(e) => {
                  e.stopPropagation();
                  setDraggingSourceUrl(source.url);
                  const payload: BrainDragPayload = {
                    kind: "session-source",
                    sessionId: session.id,
                    url: source.url,
                    source,
                  };
                  e.dataTransfer.setData(BRAIN_DRAG_MIME, JSON.stringify(payload));
                  e.dataTransfer.setData("text/uri-list", source.url);
                  e.dataTransfer.setData("text/plain", source.url);
                  e.dataTransfer.effectAllowed = "copyMove";
                }}
                onDragEnd={() => {
                  setDraggingSourceUrl(null);
                  setDragOverGroupKey(null);
                }}
                onDragOver={(e) => {
                  if (!draggingSourceUrl || draggingSourceUrl === source.url) return;
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onDrop={(e) => {
                  if (!draggingSourceUrl || draggingSourceUrl === source.url) return;
                  e.preventDefault();
                  e.stopPropagation();
                  void handleDropOnGroupContainer(
                    e.dataTransfer,
                    source.sessionGroupId,
                    source.url,
                  );
                }}
                style={{
                  borderRadius: "var(--radius)",
                  background: "var(--bg-primary)",
                  border: "1px solid var(--border)",
                  overflow: "hidden",
                  opacity: isBeingDragged ? 0.55 : 1,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    padding: "10px 14px",
                    gap: 10,
                    flexWrap: "wrap",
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
                    title="Drag to reorder or move into another group"
                  >
                    ⋮⋮
                  </span>

                  {/* Favicon */}
                  <img
                    src={getFaviconUrl(source)}
                    alt=""
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 2,
                      flexShrink: 0,
                    }}
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = "none";
                    }}
                  />

                  {/* Title & URL */}
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: "var(--text-primary)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          cursor: "pointer",
                          maxWidth: "100%",
                        }}
                        onClick={() => openTab(source.url)}
                        title={source.title}
                      >
                        {cleanTitle(source.title) || source.title}
                      </div>
                      {source.importance && (
                        <span
                          className={`badge ${IMPORTANCE_META[source.importance].badgeClass}`}
                        >
                          {IMPORTANCE_META[source.importance].shortLabel}
                        </span>
                      )}
                      {source.pendingTask && (
                        <span
                          className={`badge ${source.pendingTask.done ? "badge-success" : "badge-accent"}`}
                        >
                          {source.pendingTask.done ? "Task Done" : "Pending Task"}
                        </span>
                      )}
                      {source.expiresAt && (
                        <span className="badge badge-warning">
                          Temp: {formatExpiryRemaining(source.expiresAt)}
                        </span>
                      )}
                      {sourceEntries.length > 0 && (
                        <span className="badge badge-accent">
                          {sourceEntries.length} note{sourceEntries.length === 1 ? "" : "s"}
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
                        marginTop: 2,
                      }}
                    >
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: "var(--text-muted)", textDecoration: "none" }}
                        onClick={(e) => {
                          e.preventDefault();
                          openTab(source.url);
                        }}
                      >
                        {source.url}
                      </a>
                    </div>
                    {!isSourceExpanded && sourceEntries.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                        {sourceEntries.slice(0, 3).map((entry) => (
                          <span
                            key={entry.id}
                            className={`badge ${ENTRY_KIND_META[entry.kind].badgeClass}`}
                          >
                            {ENTRY_KIND_META[entry.kind].shortLabel}: {entry.text.slice(0, 48)}
                            {entry.text.length > 48 ? "..." : ""}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Domain Pill */}
                  {(source.domain || getCleanDomain(source.url)) && (
                    <span
                      style={{
                        background: "var(--bg-tertiary)",
                        color: "var(--text-secondary)",
                        fontSize: 11,
                        padding: "2px 8px",
                        borderRadius: 9999,
                        flexShrink: 0,
                      }}
                    >
                      {source.domain || getCleanDomain(source.url)}
                    </span>
                  )}

                  {/* Source Actions */}
                  <div style={{ display: "flex", gap: 5, flexShrink: 0, flexWrap: "wrap", alignItems: "center" }}>
                    {sourceGroups.length > 0 && (
                      <select
                        aria-label="Move tab to session group"
                        value={source.sessionGroupId ?? ""}
                        onChange={(e) =>
                          void handleMoveSourceToGroup(
                            source.url,
                            e.target.value || undefined,
                          )
                        }
                        style={{
                          width: "auto",
                          padding: "3px 6px",
                          fontSize: 11,
                          borderRadius: "var(--radius)",
                        }}
                        title="Assign or move this tab to a manual group"
                      >
                        <option value="">Ungrouped</option>
                        {sourceGroups.map((sg) => (
                          <option key={sg.id} value={sg.id}>
                            {sg.title}
                          </option>
                        ))}
                      </select>
                    )}

                    <select
                      aria-label="Importance scale"
                      value={source.importance ? String(source.importance) : ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        void handleChangeSourceImportance(
                          source.url,
                          val ? (Number(val) as ImportanceLevel) : undefined,
                        );
                      }}
                      style={{
                        width: "auto",
                        padding: "3px 6px",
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
                      onClick={() => void handleToggleSourcePendingTask(source.url)}
                      style={{
                        padding: "4px 8px",
                        fontSize: 11,
                        borderColor: source.pendingTask ? "var(--accent)" : undefined,
                        color: source.pendingTask ? "var(--accent-hover)" : undefined,
                      }}
                      title={
                        source.pendingTask
                          ? "In Pending Tasks (click to remove)"
                          : "Add as Pending Task to revisit in one place"
                      }
                    >
                      {source.pendingTask ? "Pending" : "+ Task"}
                    </button>

                    <button
                      className="btn-ghost"
                      onClick={() =>
                        setTempTarget({
                          kind: "session-source",
                          sessionId: session.id,
                          url: source.url,
                          title: source.title,
                          currentExpiresAt: source.expiresAt,
                        })
                      }
                      style={{
                        padding: "4px 8px",
                        fontSize: 11,
                        borderColor: source.expiresAt
                          ? "var(--warning-border)"
                          : undefined,
                        color: source.expiresAt ? "var(--warning)" : undefined,
                      }}
                      title="Mark tab as temporary research with auto-delete timeline"
                    >
                      Temp
                    </button>

                    <button
                      className="btn-ghost"
                      onClick={() =>
                        setExpandedSourceUrl(isSourceExpanded ? null : source.url)
                      }
                      style={{ padding: "4px 10px", fontSize: 11 }}
                    >
                      {sourceEntries.length > 0
                        ? `Notes (${sourceEntries.length})`
                        : "+ Note"}
                    </button>
                    <button
                      className="btn-ghost"
                      onClick={() =>
                        setReminderTarget({
                          targetType: "tab",
                          targetId: session.id,
                          sessionId: session.id,
                          tabUrl: source.url,
                          title: source.title,
                        })
                      }
                      style={{ padding: "4px 10px", fontSize: 11 }}
                      title="Schedule reminder for this source"
                    >
                      Remind
                    </button>
                    <button
                      className="btn-ghost"
                      onClick={() => openTab(source.url)}
                      style={{ padding: "4px 10px", fontSize: 11 }}
                      title="Open source URL in new tab"
                    >
                      Open ↗
                    </button>
                    <button
                      className="btn-ghost"
                      onClick={() => void handleRemoveSource(source.url)}
                      style={{
                        padding: "4px 8px",
                        fontSize: 11,
                        color: "var(--danger)",
                      }}
                      title="Remove source from this session"
                    >
                      ×
                    </button>
                  </div>
                </div>

                {isSourceExpanded && (
                  <div
                    style={{
                      borderTop: "1px solid var(--border)",
                      padding: "10px 14px",
                      background: "var(--bg-secondary)",
                    }}
                  >
                    <CaptureEntriesPanel
                      compact
                      entries={sourceEntries}
                      onAdd={(kind, text) =>
                        handleAddSourceEntry(source.url, kind, text)
                      }
                      onToggleResolved={(entryId) =>
                        handleToggleSourceEntryResolved(source.url, entryId)
                      }
                      onDelete={(entryId) =>
                        handleDeleteSourceEntry(source.url, entryId)
                      }
                      emptyMessage="Add decisions, notes, learnings, or blockers for this source."
                    />
                  </div>
                )}
              </div>
            );
          };

          if (filteredSources.length === 0 && sourceGroups.length === 0) {
            return (
              <div
                style={{
                  padding: "24px",
                  textAlign: "center",
                  color: "var(--text-muted)",
                  fontSize: 13,
                  border: isDragOverSources
                    ? "1px dashed var(--accent)"
                    : "1px dashed var(--border)",
                  borderRadius: "var(--radius)",
                }}
              >
                {sourceSearch
                  ? "No matching sources found."
                  : isDragOverSources
                    ? "Release to add tab(s) to this session"
                    : "No sources captured in this session yet. Drag tabs/URLs here, pick existing tabs above, or add a new URL."}
              </div>
            );
          }

          if (sourceGroups.length === 0) {
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {filteredSources.map((source, idx) => renderSourceRow(source, idx))}
              </div>
            );
          }

          const validGroupIds = new Set(sourceGroups.map((sg) => sg.id));
          const ungroupedSources = filteredSources.filter(
            (s) => !s.sessionGroupId || !validGroupIds.has(s.sessionGroupId),
          );

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {sourceGroups.map((sg) => {
                const groupSources = filteredSources.filter(
                  (s) => s.sessionGroupId === sg.id,
                );
                if (sourceSearch.trim() && groupSources.length === 0) return null;
                const isCollapsed = collapsedGroupIds.has(sg.id);
                const isDropOver = dragOverGroupKey === sg.id;

                return (
                  <div
                    key={sg.id}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (dragOverGroupKey !== sg.id) setDragOverGroupKey(sg.id);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                        setDragOverGroupKey(null);
                      }
                    }}
                    onDrop={(e) => {
                      void handleDropOnGroupContainer(e.dataTransfer, sg.id);
                    }}
                    style={{
                      background: "var(--bg-primary)",
                      border: isDropOver
                        ? "1px solid var(--accent)"
                        : "1px solid var(--border)",
                      borderRadius: "var(--radius)",
                      overflow: "hidden",
                      transition: "border-color 150ms ease",
                    }}
                  >
                    <div
                      style={{
                        padding: "10px 14px",
                        background: "var(--bg-tertiary)",
                        borderBottom: isCollapsed
                          ? "none"
                          : "1px solid var(--border)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 160 }}>
                        <button
                          type="button"
                          onClick={() => toggleCollapseGroup(sg.id)}
                          style={{
                            background: "transparent",
                            padding: "2px 4px",
                            fontSize: 11,
                            color: "var(--text-secondary)",
                          }}
                        >
                          {isCollapsed ? "▶" : "▼"}
                        </button>

                        {editingGroupId === sg.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleRenameManualGroup(sg.id);
                            }}
                            style={{ display: "flex", gap: 6, flex: 1 }}
                          >
                            <input
                              type="text"
                              value={editingGroupTitle}
                              onChange={(e) => setEditingGroupTitle(e.target.value)}
                              autoFocus
                              style={{ fontSize: 12, padding: "4px 8px" }}
                            />
                            <button type="submit" className="btn-primary btn-xs">
                              Save
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              onClick={() => setEditingGroupId(null)}
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <>
                            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                              {sg.title}
                            </span>
                            <span className="badge badge-neutral">
                              {groupSources.length}
                            </span>
                            {sg.expiresAt && (
                              <span className="badge badge-warning">
                                Temp: {formatExpiryRemaining(sg.expiresAt)}
                              </span>
                            )}
                          </>
                        )}
                      </div>

                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {groupSources.length > 0 && (
                          <button
                            type="button"
                            className="btn-ghost btn-xs"
                            onClick={() => void openTabs(groupSources.map((s) => s.url))}
                          >
                            Open Group
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() =>
                            setTempTarget({
                              kind: "session-group",
                              sessionId: session.id,
                              sessionGroupId: sg.id,
                              title: sg.title,
                              tabCount: groupSources.length,
                              currentExpiresAt: sg.expiresAt,
                            })
                          }
                          style={{
                            borderColor: sg.expiresAt
                              ? "var(--warning-border)"
                              : undefined,
                            color: sg.expiresAt ? "var(--warning)" : undefined,
                          }}
                          title="Mark entire session group as temporary research with auto-delete timer"
                        >
                          {sg.expiresAt ? "Temp Timer" : "Temp"}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() => {
                            setEditingGroupId(sg.id);
                            setEditingGroupTitle(sg.title);
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() => void handleDeleteManualGroup(sg.id)}
                          style={{ color: "var(--danger)" }}
                          title="Delete group and move tabs back to Ungrouped"
                        >
                          Ungroup
                        </button>
                      </div>
                    </div>

                    {!isCollapsed && (
                      <div style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                        {groupSources.length === 0 ? (
                          <div
                            style={{
                              padding: "14px",
                              textAlign: "center",
                              fontSize: 12,
                              color: "var(--text-muted)",
                              border: "1px dashed var(--border)",
                              borderRadius: "var(--radius-sm)",
                            }}
                          >
                            Drag tabs here or use the Move selector on any tab to place it in "{sg.title}".
                          </div>
                        ) : (
                          groupSources.map((source, idx) =>
                            renderSourceRow(source, idx),
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Ungrouped Drop Container */}
              {(ungroupedSources.length > 0 || draggingSourceUrl) && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (dragOverGroupKey !== "ungrouped") {
                      setDragOverGroupKey("ungrouped");
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDragOverGroupKey(null);
                    }
                  }}
                  onDrop={(e) => {
                    void handleDropOnGroupContainer(e.dataTransfer, undefined);
                  }}
                  style={{
                    background: "var(--bg-primary)",
                    border:
                      dragOverGroupKey === "ungrouped"
                        ? "1px solid var(--accent)"
                        : "1px solid var(--border)",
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
                      gap: 8,
                      padding: "2px 4px",
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        textTransform: "uppercase",
                        letterSpacing: "0.5px",
                        color: "var(--text-secondary)",
                      }}
                    >
                      Ungrouped Tabs
                    </span>
                    <span className="badge badge-neutral">
                      {ungroupedSources.length}
                    </span>
                  </div>
                  {ungroupedSources.length === 0 ? (
                    <div
                      style={{
                        padding: 12,
                        textAlign: "center",
                        fontSize: 12,
                        color: "var(--text-muted)",
                        border: "1px dashed var(--border)",
                        borderRadius: "var(--radius-sm)",
                      }}
                    >
                      Drop here to move tab back to Ungrouped
                    </div>
                  ) : (
                    ungroupedSources.map((source, idx) =>
                      renderSourceRow(source, idx),
                    )
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </section>

      <ReminderModal
        target={reminderTarget}
        onClose={() => setReminderTarget(null)}
        onScheduled={() => {
          setFeedback("✓ Reminder scheduled.");
          setTimeout(() => setFeedback(null), 3000);
        }}
      />

      <TemporaryModal
        target={tempTarget}
        onClose={() => setTempTarget(null)}
        onUpdated={(expiresAt) => {
          if (onRefresh) void onRefresh();
          setFeedback(
            expiresAt
              ? "✓ Temporary research timer set."
              : "Temporary timer cleared - kept permanently.",
          );
          setTimeout(() => setFeedback(null), 3000);
        }}
      />
    </div>
  );
}

const sectionHeaderStyle: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.5px",
  color: "var(--text-secondary)",
};

const fidelityBadgeStyle: React.CSSProperties = {
  fontSize: 10,
  background: "var(--bg-tertiary)",
  color: "var(--text-muted)",
  padding: "1px 6px",
  borderRadius: 8,
  fontWeight: 500,
};
