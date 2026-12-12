import { useState } from "react";
import type { ImportanceLevel, Session, TabGroup } from "../shared/types";
import { openTab } from "../shared/tabs";
import {
  IMPORTANCE_LEVELS,
  IMPORTANCE_META,
  collectImportantTabItems,
  collectPendingTaskItems,
  collectTemporaryResearchItems,
  deleteTemporaryItemNow,
  formatExpiryDateTime,
  formatExpiryRemaining,
  removePendingTask,
  setGroupExpiry,
  setPendingTaskDone,
  setSessionGroupExpiry,
  setTabExpiry,
  setTabImportance,
  togglePendingTask,
  updatePendingTaskNote,
  type TemporaryResearchItem,
} from "../shared/workspace";
import type { ReminderTarget } from "./ReminderModal";

function getFavicon(url: string, favIconUrl?: string): string | undefined {
  if (favIconUrl) return favIconUrl;
  try {
    return `https://www.google.com/s2/favicons?domain=${new URL(url).hostname}&sz=16`;
  } catch {
    return undefined;
  }
}

interface PendingTasksHubProps {
  tabGroups: TabGroup[];
  sessions: Session[];
  compact?: boolean;
  onRefresh: () => Promise<void> | void;
  onOpenSession?: (sessionId: string) => void;
  onScheduleReminder?: (target: ReminderTarget) => void;
  onFeedback?: (msg: string) => void;
}

export function PendingTasksHub({
  tabGroups,
  sessions,
  compact = false,
  onRefresh,
  onOpenSession,
  onScheduleReminder,
  onFeedback,
}: PendingTasksHubProps) {
  const [filter, setFilter] = useState<"pending" | "done" | "all">("pending");
  const [search, setSearch] = useState("");
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const allItems = collectPendingTaskItems(tabGroups, sessions);
  const activeCount = allItems.filter((i) => !i.pendingTask.done).length;
  const doneCount = allItems.filter((i) => Boolean(i.pendingTask.done)).length;

  const visibleItems = allItems.filter((item) => {
    if (filter === "pending" && item.pendingTask.done) return false;
    if (filter === "done" && !item.pendingTask.done) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        item.title.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        item.containerTitle.toLowerCase().includes(q) ||
        (item.pendingTask.note ?? "").toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 10 : 14 }}>
      {/* Filter & Search bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(
            [
              { id: "pending", label: `Pending (${activeCount})` },
              { id: "done", label: `Completed (${doneCount})` },
              { id: "all", label: `All (${allItems.length})` },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className="btn-xs"
                onClick={() => setFilter(tab.id)}
                style={{
                  borderRadius: "var(--radius-full)",
                  background: active ? "var(--accent-subtle)" : "var(--bg-secondary)",
                  color: active ? "var(--accent-hover)" : "var(--text-secondary)",
                  border: active
                    ? "1px solid var(--accent-subtle-border)"
                    : "1px solid var(--border)",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter pending tasks..."
          style={{
            width: compact ? "100%" : 240,
            fontSize: 12,
            padding: "5px 10px",
          }}
        />
      </div>

      {visibleItems.length === 0 ? (
        <div
          style={{
            background: "var(--bg-secondary)",
            border: "1px dashed var(--border)",
            borderRadius: "var(--radius)",
            padding: compact ? 18 : 28,
            textAlign: "center",
            fontSize: 13,
            color: "var(--text-muted)",
          }}
        >
          {allItems.length === 0
            ? 'No pending tasks yet. Click "+ Task" next to any tab to revisit it here.'
            : "No pending tasks match this filter."}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {visibleItems.map((item) => {
            const isDone = Boolean(item.pendingTask.done);
            const isEditingNote = editingNoteKey === item.key;
            return (
              <div
                key={item.key}
                style={{
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  padding: compact ? "10px 12px" : "12px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  opacity: isDone ? 0.72 : 1,
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                  <input
                    type="checkbox"
                    checked={isDone}
                    onChange={async (e) => {
                      await setPendingTaskDone(item.target, e.target.checked);
                      await onRefresh();
                    }}
                    title={isDone ? "Mark as pending" : "Mark task done"}
                    style={{ width: 15, height: 15, marginTop: 3, cursor: "pointer" }}
                  />
                  <img
                    src={getFavicon(item.url, item.favIconUrl)}
                    alt=""
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 2,
                      marginTop: 2,
                      flexShrink: 0,
                    }}
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = "none";
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => openTab(item.url)}
                        style={{
                          background: "transparent",
                          padding: 0,
                          border: "none",
                          fontSize: compact ? 12 : 13,
                          fontWeight: 600,
                          color: isDone ? "var(--text-muted)" : "var(--accent-hover)",
                          textDecoration: isDone ? "line-through" : "none",
                          textAlign: "left",
                          maxWidth: "100%",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={`Reopen ${item.title}`}
                      >
                        {item.title}
                      </button>

                      {item.importance && (
                        <span
                          className={`badge ${IMPORTANCE_META[item.importance].badgeClass}`}
                        >
                          {IMPORTANCE_META[item.importance].shortLabel}
                        </span>
                      )}
                      {item.expiresAt && (
                        <span className="badge badge-warning">
                          Temp: {formatExpiryRemaining(item.expiresAt)}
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
                      title={item.url}
                    >
                      {item.url}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap",
                        marginTop: 4,
                      }}
                    >
                      {item.target.origin === "session" && onOpenSession ? (
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() =>
                            item.target.origin === "session" &&
                            onOpenSession(item.target.sessionId)
                          }
                          style={{ padding: "1px 7px", fontSize: 10 }}
                        >
                          Session: {item.containerTitle}
                        </button>
                      ) : (
                        <span className="badge badge-neutral">
                          Group: {item.containerTitle}
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 4, flexShrink: 0, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn-primary btn-xs"
                      onClick={() => openTab(item.url)}
                      title="Open tab to revisit this task"
                    >
                      Revisit ↗
                    </button>
                    {!isEditingNote && (
                      <button
                        type="button"
                        className="btn-ghost btn-xs"
                        onClick={() => {
                          setEditingNoteKey(item.key);
                          setNoteDraft(item.pendingTask.note ?? "");
                        }}
                      >
                        {item.pendingTask.note ? "Edit Note" : "+ Note"}
                      </button>
                    )}
                    {onScheduleReminder && (
                      <button
                        type="button"
                        className="btn-ghost btn-xs"
                        onClick={() =>
                          onScheduleReminder({
                            targetType: "tab",
                            targetId:
                              item.target.origin === "group"
                                ? item.target.groupId
                                : item.target.sessionId,
                            groupId:
                              item.target.origin === "group"
                                ? item.target.groupId
                                : undefined,
                            sessionId:
                              item.target.origin === "session"
                                ? item.target.sessionId
                                : undefined,
                            tabUrl: item.url,
                            title: item.title,
                          })
                        }
                      >
                        Remind
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={async () => {
                        await removePendingTask(item.target);
                        await onRefresh();
                        onFeedback?.("Removed from Pending Tasks.");
                      }}
                      style={{ color: "var(--danger)" }}
                      title="Remove from Pending Tasks"
                    >
                      ×
                    </button>
                  </div>
                </div>

                {/* Task note display or inline editor */}
                {isEditingNote ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await updatePendingTaskNote(item.target, noteDraft);
                      setEditingNoteKey(null);
                      await onRefresh();
                    }}
                    style={{ display: "flex", gap: 6, paddingLeft: 25 }}
                  >
                    <input
                      type="text"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="What needs to be done on this tab?"
                      autoFocus
                      style={{ flex: 1, fontSize: 12, padding: "4px 8px" }}
                    />
                    <button type="submit" className="btn-primary btn-xs">
                      Save
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={() => setEditingNoteKey(null)}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  item.pendingTask.note && (
                    <div
                      style={{
                        marginLeft: 25,
                        padding: "5px 9px",
                        borderRadius: "var(--radius-sm)",
                        background: "var(--bg-primary)",
                        border: "1px solid var(--border)",
                        fontSize: 12,
                        color: "var(--text-secondary)",
                      }}
                    >
                      {item.pendingTask.note}
                    </div>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface ImportantTabsHubProps {
  tabGroups: TabGroup[];
  sessions: Session[];
  compact?: boolean;
  onRefresh: () => Promise<void> | void;
  onOpenSession?: (sessionId: string) => void;
  onFeedback?: (msg: string) => void;
}

export function ImportantTabsHub({
  tabGroups,
  sessions,
  compact = false,
  onRefresh,
  onOpenSession,
  onFeedback,
}: ImportantTabsHubProps) {
  const [minFilter, setMinFilter] = useState<"all" | ImportanceLevel>("all");
  const [search, setSearch] = useState("");

  const allItems = collectImportantTabItems(tabGroups, sessions);

  const visibleItems = allItems.filter((item) => {
    if (minFilter !== "all" && item.importance !== minFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        item.title.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        item.containerTitle.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 10 : 14 }}>
      {/* Scale Filter & Search */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn-xs"
            onClick={() => setMinFilter("all")}
            style={{
              borderRadius: "var(--radius-full)",
              background:
                minFilter === "all" ? "var(--accent-subtle)" : "var(--bg-secondary)",
              color:
                minFilter === "all" ? "var(--accent-hover)" : "var(--text-secondary)",
              border:
                minFilter === "all"
                  ? "1px solid var(--accent-subtle-border)"
                  : "1px solid var(--border)",
            }}
          >
            All ({allItems.length})
          </button>
          {IMPORTANCE_LEVELS.map((lvl) => {
            const count = allItems.filter((i) => i.importance === lvl).length;
            const active = minFilter === lvl;
            return (
              <button
                key={lvl}
                type="button"
                className="btn-xs"
                onClick={() => setMinFilter(lvl)}
                style={{
                  borderRadius: "var(--radius-full)",
                  background: active ? "var(--accent-subtle)" : "var(--bg-secondary)",
                  color: active ? "var(--accent-hover)" : "var(--text-secondary)",
                  border: active
                    ? "1px solid var(--accent-subtle-border)"
                    : "1px solid var(--border)",
                }}
              >
                {IMPORTANCE_META[lvl].shortLabel} ({count})
              </button>
            );
          })}
        </div>

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter important tabs..."
          style={{
            width: compact ? "100%" : 220,
            fontSize: 12,
            padding: "5px 10px",
          }}
        />
      </div>

      {visibleItems.length === 0 ? (
        <div
          style={{
            background: "var(--bg-secondary)",
            border: "1px dashed var(--border)",
            borderRadius: "var(--radius)",
            padding: compact ? 18 : 28,
            textAlign: "center",
            fontSize: 13,
            color: "var(--text-muted)",
          }}
        >
          {allItems.length === 0
            ? "No tabs rated yet. Pick an importance level (1-5) next to any tab to rank and revisit them here."
            : "No important tabs match this level/filter."}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {visibleItems.map((item) => {
            const meta = IMPORTANCE_META[item.importance];
            return (
              <div
                key={item.key}
                style={{
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  padding: compact ? "10px 12px" : "12px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                  <span className={`badge ${meta.badgeClass}`} style={{ marginTop: 2 }}>
                    {meta.shortLabel}
                  </span>
                  <img
                    src={getFavicon(item.url, item.favIconUrl)}
                    alt=""
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 2,
                      marginTop: 3,
                      flexShrink: 0,
                    }}
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = "none";
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <button
                      type="button"
                      onClick={() => openTab(item.url)}
                      style={{
                        background: "transparent",
                        padding: 0,
                        border: "none",
                        fontSize: compact ? 12 : 13,
                        fontWeight: 600,
                        color: "var(--accent-hover)",
                        textAlign: "left",
                        maxWidth: "100%",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={item.title}
                    >
                      {item.title}
                    </button>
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
                      {item.url}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={async () => {
                        const added = await togglePendingTask(item.target);
                        await onRefresh();
                        onFeedback?.(
                          added
                            ? "Added to Pending Tasks."
                            : "Removed from Pending Tasks.",
                        );
                      }}
                      style={{
                        borderColor: item.pendingTask ? "var(--accent)" : undefined,
                        color: item.pendingTask ? "var(--accent-hover)" : undefined,
                      }}
                    >
                      {item.pendingTask ? "Pending" : "+ Task"}
                    </button>
                    <button
                      type="button"
                      className="btn-primary btn-xs"
                      onClick={() => openTab(item.url)}
                    >
                      Open ↗
                    </button>
                  </div>
                </div>

                {/* Inline Scale Adjustment Bar + Context */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                    paddingTop: 6,
                    borderTop: "1px solid var(--border)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span style={{ fontSize: 11, color: "var(--text-muted)", marginRight: 4 }}>
                      Importance:
                    </span>
                    {([1, 2, 3, 4, 5] as ImportanceLevel[]).map((lvl) => {
                      const selected = item.importance === lvl;
                      return (
                        <button
                          key={lvl}
                          type="button"
                          className="btn-xs"
                          onClick={async () => {
                            await setTabImportance(item.target, lvl);
                            await onRefresh();
                          }}
                          style={{
                            minWidth: 24,
                            padding: "2px 6px",
                            borderRadius: "var(--radius-sm)",
                            background: selected
                              ? "var(--accent)"
                              : "var(--bg-primary)",
                            color: selected ? "white" : "var(--text-secondary)",
                            border: selected
                              ? "1px solid var(--accent)"
                              : "1px solid var(--border)",
                          }}
                          title={IMPORTANCE_META[lvl].label}
                        >
                          {lvl}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={async () => {
                        await setTabImportance(item.target, undefined);
                        await onRefresh();
                      }}
                      style={{ marginLeft: 4 }}
                      title="Clear importance rating"
                    >
                      Clear
                    </button>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {item.expiresAt && (
                      <span className="badge badge-warning">
                        Temp: {formatExpiryRemaining(item.expiresAt)}
                      </span>
                    )}
                    {item.target.origin === "session" && onOpenSession ? (
                      <button
                        type="button"
                        className="btn-ghost btn-xs"
                        onClick={() =>
                          item.target.origin === "session" &&
                          onOpenSession(item.target.sessionId)
                        }
                        style={{ padding: "1px 7px", fontSize: 10 }}
                      >
                        Session: {item.containerTitle}
                      </button>
                    ) : (
                      <span className="badge badge-neutral">
                        Group: {item.containerTitle}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface TemporaryResearchHubProps {
  tabGroups: TabGroup[];
  sessions: Session[];
  nowMs: number;
  onRefresh: () => Promise<void> | void;
  onEditTimer: (item: TemporaryResearchItem) => void;
  onFeedback?: (msg: string) => void;
}

export function TemporaryResearchHub({
  tabGroups,
  sessions,
  nowMs,
  onRefresh,
  onEditTimer,
  onFeedback,
}: TemporaryResearchHubProps) {
  const items = collectTemporaryResearchItems(tabGroups, sessions);

  const handleKeepPermanently = async (item: TemporaryResearchItem) => {
    switch (item.target.kind) {
      case "group":
        await setGroupExpiry(item.target.groupId, undefined);
        break;
      case "group-tab":
        await setTabExpiry(
          { origin: "group", groupId: item.target.groupId, url: item.target.url },
          undefined,
        );
        break;
      case "session-group":
        await setSessionGroupExpiry(
          item.target.sessionId,
          item.target.sessionGroupId,
          undefined,
        );
        break;
      case "session-source":
        await setTabExpiry(
          { origin: "session", sessionId: item.target.sessionId, url: item.target.url },
          undefined,
        );
        break;
    }
    await onRefresh();
    onFeedback?.(`Kept "${item.label}" permanently.`);
  };

  if (items.length === 0) {
    return (
      <div
        style={{
          background: "var(--bg-secondary)",
          border: "1px dashed var(--border)",
          borderRadius: "var(--radius)",
          padding: 28,
          textAlign: "center",
          fontSize: 13,
          color: "var(--text-muted)",
        }}
      >
        No temporary tabs or groups active. Use the "Temp" button on any tab or tab group to set an automatic deletion timeline.
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {items.map((item) => (
        <div
          key={item.key}
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "12px 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="badge badge-warning">
                {formatExpiryRemaining(item.expiresAt, nowMs)}
              </span>
              <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                {item.label}
              </span>
              <span className="badge badge-neutral">
                Deletes {formatExpiryDateTime(item.expiresAt)}
              </span>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
              {item.subtitle}
              {item.url ? ` - ${item.url}` : ""}
            </div>
          </div>

          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
            {item.url && (
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => openTab(item.url!)}
              >
                Open ↗
              </button>
            )}
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => onEditTimer(item)}
            >
              Adjust Timer
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => void handleKeepPermanently(item)}
            >
              Keep Permanently
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={async () => {
                await deleteTemporaryItemNow(item.target);
                await onRefresh();
                onFeedback?.(`Deleted temporary item "${item.label}".`);
              }}
              style={{ color: "var(--danger)" }}
            >
              Delete Now
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
