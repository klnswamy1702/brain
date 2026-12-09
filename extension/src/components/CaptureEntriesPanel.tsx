import { useState } from "react";
import type { CaptureEntry, CaptureEntryKind } from "../shared/types";
import { ENTRY_KIND_META, ENTRY_KINDS } from "../shared/capture";

interface CaptureEntriesPanelProps {
  entries: CaptureEntry[];
  onAdd: (kind: CaptureEntryKind, text: string) => Promise<void> | void;
  onToggleResolved?: (entryId: string) => Promise<void> | void;
  onDelete?: (entryId: string) => Promise<void> | void;
  compact?: boolean;
  title?: string;
  emptyMessage?: string;
}

export function CaptureEntriesPanel({
  entries,
  onAdd,
  onToggleResolved,
  onDelete,
  compact = false,
  title,
  emptyMessage = "No decisions, notes, learnings, or blockers recorded yet.",
}: CaptureEntriesPanelProps) {
  const [kind, setKind] = useState<CaptureEntryKind>("decision");
  const [text, setText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onAdd(kind, trimmed);
      setText("");
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatEntryTime = (ts: number) =>
    new Date(ts).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 8 : 10 }}>
      {title && (
        <div
          style={{
            fontSize: 11,
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: "0.5px",
            color: "var(--text-secondary)",
          }}
        >
          {title}
        </div>
      )}

      {/* Kind Selector */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {ENTRY_KINDS.map((k) => {
          const meta = ENTRY_KIND_META[k];
          const isActive = kind === k;
          return (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              style={{
                padding: compact ? "3px 8px" : "4px 10px",
                fontSize: 11,
                fontWeight: 600,
                borderRadius: "var(--radius-full)",
                border: isActive
                  ? "1px solid var(--accent)"
                  : "1px solid var(--border)",
                background: isActive ? "var(--accent-subtle)" : "var(--bg-primary)",
                color: isActive ? "var(--accent-hover)" : "var(--text-secondary)",
              }}
            >
              {compact ? meta.shortLabel : meta.label}
            </button>
          );
        })}
      </div>

      {/* Add Form */}
      <form onSubmit={handleSubmit} style={{ display: "flex", gap: 6 }}>
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={ENTRY_KIND_META[kind].placeholder}
          style={{
            flex: 1,
            fontSize: compact ? 12 : 13,
            padding: compact ? "6px 10px" : "7px 12px",
            background: "var(--bg-primary)",
          }}
        />
        <button
          type="submit"
          className="btn-primary btn-sm"
          disabled={!text.trim() || isSubmitting}
          style={{ flexShrink: 0, fontWeight: 600 }}
        >
          {isSubmitting ? "..." : "Add"}
        </button>
      </form>

      {/* Entries List */}
      {entries.length === 0 ? (
        <div
          style={{
            fontSize: 12,
            color: "var(--text-muted)",
            padding: compact ? "4px 0" : "6px 2px",
          }}
        >
          {emptyMessage}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {entries.map((entry) => {
            const meta = ENTRY_KIND_META[entry.kind];
            const isResolved = entry.kind === "blocker" && Boolean(entry.resolved);
            return (
              <div
                key={entry.id}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 8,
                  padding: compact ? "6px 8px" : "8px 10px",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-primary)",
                  border: "1px solid var(--border)",
                  opacity: isResolved ? 0.65 : 1,
                }}
              >
                <span
                  className={`badge ${isResolved ? "badge-success" : meta.badgeClass}`}
                  style={{ flexShrink: 0, marginTop: 1 }}
                >
                  {isResolved ? "Resolved" : meta.shortLabel}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: compact ? 12 : 13,
                      lineHeight: 1.4,
                      color: "var(--text-primary)",
                      textDecoration: isResolved ? "line-through" : "none",
                      wordBreak: "break-word",
                    }}
                  >
                    {entry.text}
                  </div>
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--text-muted)",
                      marginTop: 2,
                    }}
                  >
                    {formatEntryTime(entry.createdAt)}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                  {entry.kind === "blocker" && onToggleResolved && (
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={() => onToggleResolved(entry.id)}
                      title={isResolved ? "Reopen blocker" : "Mark resolved"}
                    >
                      {isResolved ? "Reopen" : "Resolve"}
                    </button>
                  )}
                  {onDelete && (
                    <button
                      type="button"
                      onClick={() => onDelete(entry.id)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-muted)",
                        padding: "2px 4px",
                        fontSize: 14,
                        lineHeight: 1,
                      }}
                      title="Delete entry"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
