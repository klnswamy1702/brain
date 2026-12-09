import { useState, useEffect } from "react";
import type { ReminderTargetType, ResearchReminder } from "../shared/types";
import { createReminder, toDateTimeLocalValue } from "../shared/reminders";

export interface ReminderTarget {
  targetType: ReminderTargetType;
  targetId: string;
  groupId?: string;
  sessionId?: string;
  tabUrl?: string;
  title: string;
}

interface ReminderModalProps {
  target: ReminderTarget | null;
  defaultNote?: string;
  onClose: () => void;
  onScheduled: (reminder: ResearchReminder) => void;
}

function getTomorrowAtNineMs(): number {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

export function ReminderModal({
  target,
  defaultNote = "",
  onClose,
  onScheduled,
}: ReminderModalProps) {
  const [dateTimeVal, setDateTimeVal] = useState("");
  const [note, setNote] = useState(defaultNote);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    setDateTimeVal(toDateTimeLocalValue(Date.now() + 60 * 60_000));
    setNote(defaultNote);
    setError(null);
  }, [target, defaultNote]);

  if (!target) return null;

  const applyPresetMinutes = (minutes: number) => {
    setDateTimeVal(toDateTimeLocalValue(Date.now() + minutes * 60_000));
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = new Date(dateTimeVal).getTime();
    if (!dateTimeVal || Number.isNaN(parsed)) {
      setError("Please select a valid date and time.");
      return;
    }
    if (parsed <= Date.now()) {
      setError("Reminder time must be in the future.");
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const reminder = await createReminder({
        targetType: target.targetType,
        targetId: target.targetId,
        groupId: target.groupId,
        sessionId: target.sessionId,
        tabUrl: target.tabUrl,
        title: target.title,
        note,
        scheduledFor: parsed,
      });
      onScheduled(reminder);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to schedule reminder");
    } finally {
      setIsSaving(false);
    }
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
          maxWidth: 480,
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
              Schedule Research Reminder
            </h2>
            <p style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
              Resume this {target.targetType} at a specified time with context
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
          style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}
        >
          {/* Target Preview */}
          <div
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "10px 12px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <span className="badge badge-accent" style={{ textTransform: "capitalize" }}>
                {target.targetType}
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: "var(--text-primary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {target.title}
              </span>
            </div>
            {target.tabUrl && (
              <div
                style={{
                  fontSize: 11,
                  color: "var(--text-muted)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {target.tabUrl}
              </div>
            )}
          </div>

          {error && (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: "var(--radius)",
                background: "var(--danger-subtle)",
                border: "1px solid var(--danger-border)",
                color: "var(--danger-hover)",
                fontSize: 12,
              }}
            >
              {error}
            </div>
          )}

          {/* Presets & Time Picker */}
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
              When to remind
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => applyPresetMinutes(15)}
              >
                +15 min
              </button>
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => applyPresetMinutes(60)}
              >
                +1 hour
              </button>
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => applyPresetMinutes(180)}
              >
                +3 hours
              </button>
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => {
                  setDateTimeVal(toDateTimeLocalValue(getTomorrowAtNineMs()));
                  setError(null);
                }}
              >
                Tomorrow 9:00 AM
              </button>
            </div>
            <input
              type="datetime-local"
              value={dateTimeVal}
              min={toDateTimeLocalValue(Date.now() + 60_000)}
              onChange={(e) => setDateTimeVal(e.target.value)}
              required
              style={{ fontSize: 13 }}
            />
          </div>

          {/* Resume Note */}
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
              Resume Note
            </label>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="Where did you stop? What should you check or decide when this fires?"
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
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
              style={{ fontWeight: 600 }}
            >
              {isSaving ? "Scheduling..." : "Schedule Reminder"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
