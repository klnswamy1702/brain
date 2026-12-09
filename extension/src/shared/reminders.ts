import type {
  ReminderStatus,
  ReminderTargetType,
  ResearchReminder,
} from "./types";
import { storage } from "./storage";
import { openTab, openTabs } from "./tabs";

export const REMINDER_ALARM_PREFIX = "reminder:";

function hasRuntime(): boolean {
  return (
    typeof chrome !== "undefined" &&
    typeof chrome.runtime !== "undefined" &&
    typeof chrome.runtime.sendMessage === "function"
  );
}

/** Ask background service worker to reconcile chrome.alarms with stored reminders. */
export function requestAlarmSync(): void {
  if (!hasRuntime()) return;
  try {
    chrome.runtime.sendMessage({ action: "SYNC_REMINDERS" }, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // ignore outside extension context
  }
}

export interface CreateReminderInput {
  targetType: ReminderTargetType;
  targetId: string;
  groupId?: string;
  sessionId?: string;
  tabUrl?: string;
  title: string;
  note: string;
  scheduledFor: number;
}

export async function createReminder(
  input: CreateReminderInput,
): Promise<ResearchReminder> {
  const reminder: ResearchReminder = {
    id: crypto.randomUUID(),
    targetType: input.targetType,
    targetId: input.targetId,
    groupId: input.groupId,
    sessionId: input.sessionId,
    tabUrl: input.tabUrl,
    title: input.title.trim() || "Research Reminder",
    note: input.note.trim(),
    scheduledFor: input.scheduledFor,
    createdAt: Date.now(),
    status: "scheduled",
  };

  const existing = await storage.get("reminders");
  const updated = [reminder, ...existing];
  await storage.set("reminders", updated);
  requestAlarmSync();
  return reminder;
}

export async function updateReminderStatus(
  id: string,
  status: ReminderStatus,
  extra: Partial<ResearchReminder> = {},
): Promise<ResearchReminder[]> {
  const existing = await storage.get("reminders");
  const updated = existing.map((r) =>
    r.id === id ? { ...r, ...extra, status } : r,
  );
  await storage.set("reminders", updated);
  requestAlarmSync();
  return updated;
}

export async function snoozeReminder(
  id: string,
  delayMinutes: number = 15,
): Promise<ResearchReminder[]> {
  const nextTime = Date.now() + delayMinutes * 60_000;
  return updateReminderStatus(id, "scheduled", {
    scheduledFor: nextTime,
    firedAt: undefined,
  });
}

export async function deleteReminder(id: string): Promise<ResearchReminder[]> {
  const existing = await storage.get("reminders");
  const updated = existing.filter((r) => r.id !== id);
  await storage.set("reminders", updated);
  requestAlarmSync();
  return updated;
}

/** Reopen the target tab, tab group, or session for a reminder and mark it completed. */
export async function resumeReminder(
  reminder: ResearchReminder,
): Promise<{ openedCount: number; message: string }> {
  let openedCount = 0;

  if (reminder.targetType === "tab" && reminder.tabUrl) {
    await openTab(reminder.tabUrl);
    openedCount = 1;
  } else if (reminder.targetType === "group") {
    const groups = await storage.get("tabGroups");
    const group = groups.find(
      (g) => g.id === (reminder.groupId || reminder.targetId),
    );
    if (group && group.tabs.length > 0) {
      openedCount = await openTabs(group.tabs.map((t) => t.url));
    } else if (reminder.tabUrl) {
      await openTab(reminder.tabUrl);
      openedCount = 1;
    }
  } else if (reminder.targetType === "session") {
    const sessions = await storage.get("sessions");
    const session = sessions.find(
      (s) => s.id === (reminder.sessionId || reminder.targetId),
    );
    const urls =
      session?.sources?.map((s) => s.url) ??
      session?.tabs?.map((t) => t.url) ??
      [];
    if (urls.length > 0) {
      openedCount = await openTabs(urls);
    }
  }

  await updateReminderStatus(reminder.id, "completed");
  const noteSuffix = reminder.note ? ` - Note: "${reminder.note}"` : "";
  return {
    openedCount,
    message:
      openedCount > 0
        ? `Opened ${openedCount} tab${openedCount === 1 ? "" : "s"} for "${reminder.title}"${noteSuffix}`
        : `No saved tabs found for "${reminder.title}"${noteSuffix}`,
  };
}

export function formatReminderTime(ts: number): string {
  return new Date(ts).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Format a timestamp as YYYY-MM-DDTHH:mm in local time for datetime-local inputs. */
export function toDateTimeLocalValue(ts: number): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}
