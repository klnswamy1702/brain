import type { ResearchReminder } from "../shared/types";
import {
  deleteReminder,
  formatReminderTime,
  resumeReminder,
  snoozeReminder,
  updateReminderStatus,
} from "../shared/reminders";

interface RemindersPanelProps {
  reminders: ResearchReminder[];
  onRefresh: () => Promise<void> | void;
  onFeedback?: (msg: string) => void;
  compact?: boolean;
}

export function RemindersPanel({
  reminders,
  onRefresh,
  onFeedback,
  compact = false,
}: RemindersPanelProps) {
  const due = reminders
    .filter((r) => r.status === "due")
    .sort((a, b) => a.scheduledFor - b.scheduledFor);
  const scheduled = reminders
    .filter((r) => r.status === "scheduled")
    .sort((a, b) => a.scheduledFor - b.scheduledFor);
  const completed = reminders.filter(
    (r) => r.status === "completed" || r.status === "dismissed",
  );

  const handleResume = async (reminder: ResearchReminder) => {
    const result = await resumeReminder(reminder);
    await onRefresh();
    onFeedback?.(result.message);
  };

  const handleSnooze = async (id: string) => {
    await snoozeReminder(id, 15);
    await onRefresh();
    onFeedback?.("Reminder snoozed for 15 minutes.");
  };

  const handleDismiss = async (id: string) => {
    await updateReminderStatus(id, "dismissed");
    await onRefresh();
  };

  const handleDelete = async (id: string) => {
    await deleteReminder(id);
    await onRefresh();
  };

  if (due.length === 0 && scheduled.length === 0) {
    return (
      <div
        style={{
          padding: compact ? "16px 12px" : "24px 16px",
          textAlign: "center",
          color: "var(--text-muted)",
          fontSize: 13,
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
        }}
      >
        No active research reminders. Use "Remind" on any tab, tab group, or
        citation to schedule a follow-up.
      </div>
    );
  }

  const renderCard = (r: ResearchReminder, isDue: boolean) => (
    <div
      key={r.id}
      style={{
        padding: compact ? "10px 12px" : "12px 14px",
        borderRadius: "var(--radius)",
        background: isDue ? "var(--warning-subtle)" : "var(--bg-secondary)",
        border: isDue
          ? "1px solid var(--warning-border)"
          : "1px solid var(--border)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span className={`badge ${isDue ? "badge-warning" : "badge-accent"}`}>
              {isDue ? "Due" : "Scheduled"}
            </span>
            <span className="badge badge-neutral" style={{ textTransform: "capitalize" }}>
              {r.targetType}
            </span>
            <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>
              {formatReminderTime(r.scheduledFor)}
            </span>
          </div>
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "var(--text-primary)",
              marginTop: 4,
              wordBreak: "break-word",
            }}
          >
            {r.title}
          </div>
          {r.note && (
            <div
              style={{
                fontSize: 12,
                color: "var(--text-secondary)",
                marginTop: 4,
                lineHeight: 1.45,
                background: "var(--bg-primary)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-sm)",
                padding: "6px 8px",
              }}
            >
              {r.note}
            </div>
          )}
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        <button
          type="button"
          className="btn-primary btn-xs"
          onClick={() => handleResume(r)}
          style={{ fontWeight: 600 }}
        >
          Resume Research
        </button>
        <button
          type="button"
          className="btn-ghost btn-xs"
          onClick={() => handleSnooze(r.id)}
        >
          Snooze 15m
        </button>
        <button
          type="button"
          className="btn-ghost btn-xs"
          onClick={() => handleDismiss(r.id)}
        >
          Dismiss
        </button>
        <button
          type="button"
          className="btn-ghost btn-xs"
          onClick={() => handleDelete(r.id)}
          style={{ color: "var(--danger)" }}
        >
          Delete
        </button>
      </div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {due.map((r) => renderCard(r, true))}
      {scheduled.map((r) => renderCard(r, false))}
      {completed.length > 0 && (
        <div
          style={{
            fontSize: 11,
            color: "var(--text-muted)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingTop: 2,
          }}
        >
          <span>{completed.length} completed/dismissed reminder(s)</span>
        </div>
      )}
    </div>
  );
}
