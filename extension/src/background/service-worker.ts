import type {
  ExtensionMessage,
  StatusResponse,
  CaptureResponse,
  RestoreResponse,
  CapturePayload,
  RestoreTabPayload,
  RestoreAllPayload,
  DeleteGroupPayload,
  SetAutoCapturePayload,
  ReminderActionPayload,
  Session,
  TabGroup,
  ResearchReminder,
} from "../shared/types";
import { storage } from "../shared/storage";
import {
  captureCurrentTabs,
  closeTabs,
  openTab,
  openTabs,
  deduplicateTabs,
  generateGroupTitle,
} from "../shared/tabs";
import {
  findTodayAutoCaptureGroup,
  isAutoCapturableUrl,
  upsertAutoCapturedTabInGroups,
} from "../shared/capture";
import { REMINDER_ALARM_PREFIX } from "../shared/reminders";
import {
  EXPIRY_ALARM_NAME,
  collectNextExpiryTimestamp,
  filterExpiredData,
} from "../shared/workspace";

// Serialize storage writes triggered by rapid tab events.
let writeQueue: Promise<unknown> = Promise.resolve();

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

async function updateExtensionBadge(): Promise<void> {
  try {
    const [autoCaptureEnabled, reminders] = await Promise.all([
      storage.get("autoCaptureEnabled"),
      storage.get("reminders"),
    ]);
    const dueCount = reminders.filter((r) => r.status === "due").length;

    if (dueCount > 0) {
      await chrome.action.setBadgeText({ text: String(dueCount) });
      await chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
      return;
    }

    if (autoCaptureEnabled) {
      await chrome.action.setBadgeText({ text: "ON" });
      await chrome.action.setBadgeBackgroundColor({ color: "#3b82f6" });
      return;
    }

    await chrome.action.setBadgeText({ text: "" });
  } catch {
    // ignore badge errors in contexts without chrome.action
  }
}

async function maybeAutoCaptureTab(tab: chrome.tabs.Tab): Promise<void> {
  if (!tab.url || !tab.title || tab.incognito) return;

  const [enabled, excludedDomains] = await Promise.all([
    storage.get("autoCaptureEnabled"),
    storage.get("excludedDomains"),
  ]);

  if (!enabled) return;
  if (!isAutoCapturableUrl(tab.url, excludedDomains)) return;

  await enqueueWrite(async () => {
    const groups = await storage.get("tabGroups");
    const result = upsertAutoCapturedTabInGroups(groups, {
      chromeTabId: tab.id ?? -1,
      url: tab.url!,
      title: tab.title!,
      favIconUrl: tab.favIconUrl || undefined,
      windowId: tab.windowId ?? -1,
      groupId: tab.groupId ?? -1,
    });
    if (result.added || result.updatedTitle) {
      await storage.set("tabGroups", result.groups);
    }
  });
}

async function captureActiveBrowserTab(): Promise<boolean> {
  try {
    const [activeTab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    if (!activeTab || !activeTab.url || !activeTab.title || activeTab.incognito) {
      return false;
    }
    const excludedDomains = await storage.get("excludedDomains");
    if (!isAutoCapturableUrl(activeTab.url, excludedDomains)) {
      return false;
    }
    await enqueueWrite(async () => {
      const groups = await storage.get("tabGroups");
      const result = upsertAutoCapturedTabInGroups(groups, {
        chromeTabId: activeTab.id ?? -1,
        url: activeTab.url!,
        title: activeTab.title!,
        favIconUrl: activeTab.favIconUrl || undefined,
        windowId: activeTab.windowId ?? -1,
        groupId: activeTab.groupId ?? -1,
      });
      if (result.added || result.updatedTitle) {
        await storage.set("tabGroups", result.groups);
      }
    });
    return true;
  } catch {
    return false;
  }
}

async function fireReminderNotification(
  reminder: ResearchReminder,
): Promise<void> {
  if (!chrome.notifications) return;
  try {
    await chrome.notifications.create(`${REMINDER_ALARM_PREFIX}${reminder.id}`, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
      title: `Research Reminder: ${reminder.title}`,
      message:
        reminder.note || "Click to resume your saved research session.",
      buttons: [{ title: "Resume Research" }, { title: "Snooze 15m" }],
      requireInteraction: true,
    });
  } catch (err) {
    console.warn("Notification failed:", err);
  }
}

async function purgeAndSyncExpiryAlarms(): Promise<void> {
  const now = Date.now();
  await enqueueWrite(async () => {
    const [tabGroups, sessions, reminders] = await Promise.all([
      storage.get("tabGroups"),
      storage.get("sessions"),
      storage.get("reminders"),
    ]);

    const result = filterExpiredData(tabGroups, sessions, reminders, now);
    if (result.groupsChanged) {
      await storage.set("tabGroups", result.tabGroups);
    }
    if (result.sessionsChanged) {
      await storage.set("sessions", result.sessions);
    }
    if (result.remindersChanged) {
      await storage.set("reminders", result.reminders);
    }

    if (!chrome.alarms) return;
    const nextExpiry = collectNextExpiryTimestamp(
      result.tabGroups,
      result.sessions,
    );
    if (nextExpiry !== null) {
      await chrome.alarms.create(EXPIRY_ALARM_NAME, {
        when: Math.max(nextExpiry, Date.now() + 1000),
      });
    } else {
      await chrome.alarms.clear(EXPIRY_ALARM_NAME);
    }
  });
}

async function syncReminderAlarms(): Promise<void> {
  if (!chrome.alarms) return;
  const reminders = await storage.get("reminders");
  const allAlarms = await chrome.alarms.getAll();

  const desiredAlarmNames = new Set<string>();
  const now = Date.now();
  const newlyDue: ResearchReminder[] = [];
  let updatedList = reminders;

  for (const reminder of reminders) {
    if (reminder.status !== "scheduled") continue;
    if (reminder.scheduledFor <= now) {
      newlyDue.push(reminder);
    } else {
      const alarmName = `${REMINDER_ALARM_PREFIX}${reminder.id}`;
      desiredAlarmNames.add(alarmName);
      const existing = allAlarms.find((a) => a.name === alarmName);
      if (!existing || Math.abs(existing.scheduledTime - reminder.scheduledFor) > 1000) {
        await chrome.alarms.create(alarmName, { when: reminder.scheduledFor });
      }
    }
  }

  // Clear stale reminder alarms
  for (const alarm of allAlarms) {
    if (
      alarm.name.startsWith(REMINDER_ALARM_PREFIX) &&
      !desiredAlarmNames.has(alarm.name)
    ) {
      await chrome.alarms.clear(alarm.name);
    }
  }

  if (newlyDue.length > 0) {
    const dueIds = new Set(newlyDue.map((r) => r.id));
    updatedList = reminders.map((r) =>
      dueIds.has(r.id) ? { ...r, status: "due", firedAt: now } : r,
    );
    await storage.set("reminders", updatedList);
    for (const r of newlyDue) {
      await fireReminderNotification(r);
    }
  }

  await updateExtensionBadge();
}

async function executeResumeReminder(reminderId: string): Promise<void> {
  const reminders = await storage.get("reminders");
  const reminder = reminders.find((r) => r.id === reminderId);
  if (!reminder) return;

  if (reminder.targetType === "tab" && reminder.tabUrl) {
    await chrome.tabs.create({ url: reminder.tabUrl, active: true });
  } else if (reminder.targetType === "group") {
    const groups = await storage.get("tabGroups");
    const group = groups.find(
      (g) => g.id === (reminder.groupId || reminder.targetId),
    );
    if (group && group.tabs.length > 0) {
      await openTabs(group.tabs.map((t) => t.url));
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
      await openTabs(urls);
    }
  }

  // Also open app page at the reminder anchor if there is a note so user sees their resume context
  if (reminder.note || reminder.targetType !== "tab") {
    const appUrl = chrome.runtime.getURL(`app.html#reminder/${reminder.id}`);
    await chrome.tabs.create({ url: appUrl, active: reminder.targetType !== "tab" });
  }

  const updated = reminders.map((r) =>
    r.id === reminderId ? { ...r, status: "completed" as const } : r,
  );
  await storage.set("reminders", updated);
  await updateExtensionBadge();
}

chrome.runtime.onInstalled.addListener(async () => {
  const sessions = await storage.get("sessions");
  if (sessions.length === 0) {
    await storage.set("sessions", []);
  }
  const groups = await storage.get("tabGroups");
  if (!groups || !Array.isArray(groups)) {
    await storage.set("tabGroups", []);
  }
  const currentGeminiModel = await storage.get("geminiModel");
  if (
    !currentGeminiModel ||
    currentGeminiModel === "gemini-4-argon" ||
    currentGeminiModel === "gemini-4-hydrogen"
  ) {
    await storage.set("geminiModel", "gemini-3.5-flash-lite");
  }
  await purgeAndSyncExpiryAlarms();
  await syncReminderAlarms();
  await updateExtensionBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  await purgeAndSyncExpiryAlarms();
  await syncReminderAlarms();
  await updateExtensionBadge();
});

// Continuous auto-capture on tab navigation/load and tab focus switches
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" || changeInfo.title) {
    void maybeAutoCaptureTab(tab);
  }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (tab.status === "complete") {
      await maybeAutoCaptureTab(tab);
    }
  } catch {
    // tab closed before lookup
  }
});

// React to storage updates from popup / sidepanel / app
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.autoCaptureEnabled) {
    void updateExtensionBadge();
  }
  if (changes.reminders) {
    void syncReminderAlarms();
  }
  if (changes.tabGroups || changes.sessions) {
    void purgeAndSyncExpiryAlarms();
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === EXPIRY_ALARM_NAME) {
    await purgeAndSyncExpiryAlarms();
    await updateExtensionBadge();
    return;
  }
  if (!alarm.name.startsWith(REMINDER_ALARM_PREFIX)) return;
  const reminderId = alarm.name.slice(REMINDER_ALARM_PREFIX.length);
  const reminders = await storage.get("reminders");
  const target = reminders.find((r) => r.id === reminderId);
  if (!target || target.status !== "scheduled") return;

  const updated = reminders.map((r) =>
    r.id === reminderId
      ? { ...r, status: "due" as const, firedAt: Date.now() }
      : r,
  );
  await storage.set("reminders", updated);
  await fireReminderNotification(target);
  await updateExtensionBadge();
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (!notificationId.startsWith(REMINDER_ALARM_PREFIX)) return;
  const reminderId = notificationId.slice(REMINDER_ALARM_PREFIX.length);
  await chrome.notifications.clear(notificationId);
  await executeResumeReminder(reminderId);
});

chrome.notifications.onButtonClicked.addListener(
  async (notificationId, buttonIndex) => {
    if (!notificationId.startsWith(REMINDER_ALARM_PREFIX)) return;
    const reminderId = notificationId.slice(REMINDER_ALARM_PREFIX.length);
    await chrome.notifications.clear(notificationId);

    if (buttonIndex === 0) {
      await executeResumeReminder(reminderId);
    } else if (buttonIndex === 1) {
      const reminders = await storage.get("reminders");
      const nextTime = Date.now() + 15 * 60_000;
      const updated = reminders.map((r) =>
        r.id === reminderId
          ? {
              ...r,
              status: "scheduled" as const,
              scheduledFor: nextTime,
              firedAt: undefined,
            }
          : r,
      );
      await storage.set("reminders", updated);
      await syncReminderAlarms();
    }
  },
);

type AnyResponse =
  | StatusResponse
  | CaptureResponse
  | RestoreResponse
  | { success: boolean };

chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: AnyResponse) => void,
  ) => {
    handleMessage(message).then(sendResponse);
    return true;
  },
);

async function handleMessage(message: ExtensionMessage): Promise<AnyResponse> {
  switch (message.action) {
    case "GET_STATUS": {
      const [sessions, currentSessionId, tabGroups, autoCaptureEnabled, reminders] =
        await Promise.all([
          storage.get("sessions"),
          storage.get("currentSessionId"),
          storage.get("tabGroups"),
          storage.get("autoCaptureEnabled"),
          storage.get("reminders"),
        ]);
      const todayGroup = findTodayAutoCaptureGroup(tabGroups);
      return {
        currentSessionId,
        sessionCount: sessions.length,
        tabGroupCount: tabGroups.length,
        autoCaptureEnabled,
        dueReminderCount: reminders.filter((r) => r.status === "due").length,
        scheduledReminderCount: reminders.filter(
          (r) => r.status === "scheduled",
        ).length,
        todayAutoCapturedCount: todayGroup ? todayGroup.tabs.length : 0,
      };
    }

    case "SET_AUTO_CAPTURE": {
      const payload = message.payload as SetAutoCapturePayload | undefined;
      const enabled = Boolean(payload?.enabled);
      await storage.set("autoCaptureEnabled", enabled);
      if (enabled) {
        await captureActiveBrowserTab();
      }
      await updateExtensionBadge();
      return { success: true };
    }

    case "LOG_ACTIVE_TAB": {
      const captured = await captureActiveBrowserTab();
      return { success: captured };
    }

    case "SYNC_REMINDERS": {
      await syncReminderAlarms();
      return { success: true };
    }

    case "SYNC_EXPIRY_ALARMS": {
      await purgeAndSyncExpiryAlarms();
      return { success: true };
    }

    case "SNOOZE_REMINDER": {
      const payload = message.payload as ReminderActionPayload | undefined;
      if (!payload?.reminderId) return { success: false };
      const reminders = await storage.get("reminders");
      const nextTime = Date.now() + (payload.delayMinutes ?? 15) * 60_000;
      const updated = reminders.map((r) =>
        r.id === payload.reminderId
          ? {
              ...r,
              status: "scheduled" as const,
              scheduledFor: nextTime,
              firedAt: undefined,
            }
          : r,
      );
      await storage.set("reminders", updated);
      await syncReminderAlarms();
      return { success: true };
    }

    case "RESUME_REMINDER": {
      const payload = message.payload as ReminderActionPayload | undefined;
      if (!payload?.reminderId) return { success: false };
      await executeResumeReminder(payload.reminderId);
      return { success: true };
    }

    case "END_DAY": {
      const currentSessionId = await storage.get("currentSessionId");
      if (currentSessionId) {
        const sessions = await storage.get("sessions");
        const updated = sessions.map((s: Session) =>
          s.id === currentSessionId ? { ...s, endedAt: Date.now() } : s,
        );
        await storage.set("sessions", updated);
        await storage.set("currentSessionId", null);
      }
      return { success: true };
    }

    case "CAPTURE_TABS": {
      try {
        const payload = message.payload as CapturePayload | undefined;
        const closeAfter = payload?.closeAfterCapture ?? true;

        const captured = await captureCurrentTabs();
        if (captured.length === 0) {
          return {
            success: false,
            capturedCount: 0,
            error: "No capturable tabs found",
          };
        }

        return await enqueueWrite(async () => {
          const existingGroups = await storage.get("tabGroups");
          const deduplicated = deduplicateTabs(captured, existingGroups);

          if (deduplicated.length === 0) {
            return {
              success: true,
              capturedCount: 0,
              error: "All tabs already captured in existing groups",
            };
          }

          const group: TabGroup = {
            id: crypto.randomUUID(),
            title: generateGroupTitle(deduplicated),
            capturedAt: Date.now(),
            tabs: deduplicated,
            closedOnCapture: closeAfter,
            entries: [],
          };

          const updated = [group, ...existingGroups];
          await storage.set("tabGroups", updated);

          if (closeAfter) {
            const tabIds = deduplicated
              .map((t) => t.chromeTabId)
              .filter((id) => id > 0);
            await closeTabs(tabIds);
          }

          return {
            success: true,
            capturedCount: deduplicated.length,
            groupId: group.id,
          };
        });
      } catch (err: unknown) {
        console.error("Capture error:", err);
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, capturedCount: 0, error: msg };
      }
    }

    case "RESTORE_TAB": {
      try {
        const payload = message.payload as RestoreTabPayload;
        if (!payload?.groupId || !payload?.url) {
          return {
            success: false,
            restoredCount: 0,
            error: "Missing groupId or url",
          };
        }

        await openTab(payload.url);

        if (payload.removeAfterRestore) {
          await enqueueWrite(async () => {
            const groups = await storage.get("tabGroups");
            const updated = groups
              .map((g: TabGroup) => {
                if (g.id !== payload.groupId) return g;
                return {
                  ...g,
                  tabs: g.tabs.filter((t) => t.url !== payload.url),
                };
              })
              .filter((g: TabGroup) => g.tabs.length > 0);
            await storage.set("tabGroups", updated);
          });
        }

        return { success: true, restoredCount: 1 };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, restoredCount: 0, error: msg };
      }
    }

    case "RESTORE_ALL": {
      try {
        const payload = message.payload as RestoreAllPayload;
        if (!payload?.groupId) {
          return { success: false, restoredCount: 0, error: "Missing groupId" };
        }

        const groups = await storage.get("tabGroups");
        const group = groups.find((g: TabGroup) => g.id === payload.groupId);
        if (!group) {
          return { success: false, restoredCount: 0, error: "Group not found" };
        }

        const urls = group.tabs.map((t) => t.url);
        const count = await openTabs(urls);

        if (payload.removeAfterRestore) {
          await enqueueWrite(async () => {
            const latest = await storage.get("tabGroups");
            const updated = latest.filter(
              (g: TabGroup) => g.id !== payload.groupId,
            );
            await storage.set("tabGroups", updated);
          });
        }

        return { success: true, restoredCount: count };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, restoredCount: 0, error: msg };
      }
    }

    case "DELETE_TAB_GROUP": {
      try {
        const payload = message.payload as DeleteGroupPayload;
        if (!payload?.groupId) {
          return { success: false };
        }
        await enqueueWrite(async () => {
          const groups = await storage.get("tabGroups");
          const updated = groups.filter(
            (g: TabGroup) => g.id !== payload.groupId,
          );
          await storage.set("tabGroups", updated);
        });
        return { success: true };
      } catch {
        return { success: false };
      }
    }

    default:
      return { success: false };
  }
}
