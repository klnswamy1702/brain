import { useEffect, useState } from "react";
import { toDateTimeLocalValue } from "../shared/reminders";
import {
  TEMPORARY_PRESETS,
  formatExpiryDateTime,
  setExpiryOnActiveTab,
  setGroupExpiry,
  setSessionGroupExpiry,
  setTabExpiry,
  type ActiveBrowserTabInput,
} from "../shared/workspace";

export type TemporaryModalTarget =
  | {
      kind: "group";
      groupId: string;
      title: string;
      tabCount: number;
      currentExpiresAt?: number;
    }
  | {
      kind: "group-tab";
      groupId: string;
      url: string;
      title: string;
      currentExpiresAt?: number;
    }
  | {
      kind: "session-group";
      sessionId: string;
      sessionGroupId: string;
      title: string;
      tabCount: number;
      currentExpiresAt?: number;
    }
  | {
      kind: "session-source";
      sessionId: string;
      url: string;
      title: string;
      currentExpiresAt?: number;
    }
  | {
      kind: "active-tab";
      activeTab: ActiveBrowserTabInput;
      title: string;
      currentExpiresAt?: number;
    };

interface TemporaryModalProps {
  target: TemporaryModalTarget | null;
  onClose: () => void;
  onUpdated: (expiresAt?: number) => void;
}

export function TemporaryModal({
  target,
  onClose,
  onUpdated,
}: TemporaryModalProps) {
  const [dateTimeVal, setDateTimeVal] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    const defaultTs =
      target.currentExpiresAt && target.currentExpiresAt > Date.now()
        ? target.currentExpiresAt
        : Date.now() + 24 * 60 * 60_000;
    setDateTimeVal(toDateTimeLocalValue(defaultTs));
    setError(null);
  }, [target]);

  if (!target) return null;

  const isGroupTarget =
    target.kind === "group" || target.kind === "session-group";

  const applyPresetMs = (durationMs: number) => {
    setDateTimeVal(toDateTimeLocalValue(Date.now() + durationMs));
    setError(null);
  };

  const applyExpiry = async (nextExpiresAt?: number) => {
    setIsSaving(true);
    setError(null);
    try {
      switch (target.kind) {
        case "group":
          await setGroupExpiry(target.groupId, nextExpiresAt);
          break;
        case "group-tab":
          await setTabExpiry(
            { origin: "group", groupId: target.groupId, url: target.url },
            nextExpiresAt,
          );
          break;
        case "session-group":
          await setSessionGroupExpiry(
            target.sessionId,
            target.sessionGroupId,
            nextExpiresAt,
          );
          break;
        case "session-source":
          await setTabExpiry(
            { origin: "session", sessionId: target.sessionId, url: target.url },
            nextExpiresAt,
          );
          break;
        case "active-tab":
          await setExpiryOnActiveTab(target.activeTab, nextExpiresAt);
          break;
      }
      onUpdated(nextExpiresAt);
      onClose();
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to save temporary research timer",
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = new Date(dateTimeVal).getTime();
    if (!dateTimeVal || Number.isNaN(parsed)) {
      setError("Please select a valid deletion date and time.");
      return;
    }
    if (parsed <= Date.now()) {
      setError("Expiration date/time must be in the future.");
      return;
    }
    await applyExpiry(parsed);
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.75)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1100,
        padding: 20,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-lg)",
          width: "100%",
          maxWidth: 460,
          boxShadow: "var(--shadow-lg)",
          overflow: "hidden",
        }}
      >
        <header
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid var(--border)",
            background: "var(--bg-tertiary)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 700 }}>
              Temporary Research Timer
            </h2>
            <p style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
              Automatically delete when the selected timeline hits
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={onClose}
            style={{
              padding: "4px 10px",
              fontSize: 16,
              lineHeight: 1,
              borderRadius: "var(--radius-full)",
            }}
          >
            ×
          </button>
        </header>

        <form
          onSubmit={handleSubmit}
          style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}
        >
          {/* Target summary */}
          <div
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "10px 12px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
              <span className="badge badge-neutral">
                {isGroupTarget ? `Group (${target.tabCount} tabs)` : "Single Tab"}
              </span>
              {target.currentExpiresAt && (
                <span className="badge badge-warning">
                  Deletes {formatExpiryDateTime(target.currentExpiresAt)}
                </span>
              )}
            </div>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
              {target.title}
            </div>
          </div>

          {/* Preset timeline buttons */}
          <div>
            <label
              style={{
                display: "block",
                fontSize: 11,
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.5px",
                color: "var(--text-secondary)",
                marginBottom: 8,
              }}
            >
              Pre-defined Timeline
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {TEMPORARY_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="btn-ghost btn-xs"
                  onClick={() => applyPresetMs(preset.durationMs)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Exact date & time */}
          <div>
            <label
              style={{
                display: "block",
                fontSize: 11,
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.5px",
                color: "var(--text-secondary)",
                marginBottom: 6,
              }}
            >
              Delete Automatically At
            </label>
            <input
              type="datetime-local"
              value={dateTimeVal}
              onChange={(e) => {
                setDateTimeVal(e.target.value);
                setError(null);
              }}
              style={{ fontSize: 13 }}
            />
          </div>

          {/* Auto-delete warning */}
          <div
            style={{
              background: "var(--warning-subtle)",
              border: "1px solid var(--warning-border)",
              borderRadius: "var(--radius-sm)",
              padding: "8px 12px",
              fontSize: 12,
              color: "var(--warning)",
              lineHeight: 1.45,
            }}
          >
            {isGroupTarget
              ? "When this date/time arrives, this group and all tabs inside it will be automatically deleted."
              : "When this date/time arrives, this tab will be automatically deleted."}
          </div>

          {error && (
            <div style={{ fontSize: 12, color: "var(--danger-hover)" }}>{error}</div>
          )}

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
              paddingTop: 4,
            }}
          >
            <div>
              {target.currentExpiresAt && (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  disabled={isSaving}
                  onClick={() => void applyExpiry(undefined)}
                >
                  Keep Permanently
                </button>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={onClose}
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={isSaving}
              >
                {isSaving ? "Saving..." : "Set Timer"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
