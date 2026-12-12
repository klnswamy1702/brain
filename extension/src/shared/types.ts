/** Category of a captured research annotation. */
export type CaptureEntryKind = "decision" | "note" | "learning" | "blocker";

/** 1 (Low) to 5 (Critical) importance scale for tabs and sources. */
export type ImportanceLevel = 1 | 2 | 3 | 4 | 5;

/** Pending task status attached to a tab for revisiting in one place. */
export interface PendingTaskMeta {
  addedAt: number;
  note?: string;
  done?: boolean;
  doneAt?: number;
}

/** A decision, note, key learning, or blocker/follow-up attached to a tab, group, or session. */
export interface CaptureEntry {
  id: string;
  kind: CaptureEntryKind;
  text: string;
  createdAt: number;
  updatedAt?: number;
  /** Used for blocker / follow-up items. */
  resolved?: boolean;
}

/** A single captured tab with full metadata and optional annotations. */
export interface CapturedTab {
  /** Original Chrome tab ID at capture time (informational only). */
  chromeTabId: number;
  url: string;
  title: string;
  favIconUrl?: string;
  windowId: number;
  groupId: number;
  capturedAt: number;
  /** Decisions, notes, learnings, and blockers attached to this tab. */
  entries?: CaptureEntry[];
  /** Pending follow-up task marker for revisiting this tab. */
  pendingTask?: PendingTaskMeta;
  /** User-assigned importance level on a 1-5 scale. */
  importance?: ImportanceLevel;
  /** Optional temporary research expiration timestamp (epoch ms). */
  expiresAt?: number;
}

/** Legacy slim tab reference (kept for backward compat with existing sessions). */
export interface TabInfo {
  url: string;
  title: string;
}

/** A group of tabs captured together in one action or via auto-capture. */
export interface TabGroup {
  id: string;
  title: string;
  capturedAt: number;
  tabs: CapturedTab[];
  /** True if all tabs in this group were closed after capture. */
  closedOnCapture: boolean;
  /** True if maintained by continuous daily auto-capture. */
  isAutoCaptured?: boolean;
  /** Local date key (YYYY-MM-DD) for daily rolling auto-capture groups. */
  autoCaptureDate?: string;
  /** Group-level decisions, notes, learnings, and blockers/follow-ups. */
  entries?: CaptureEntry[];
  /** Optional temporary research expiration timestamp (epoch ms) deleting group + tabs. */
  expiresAt?: number;
}

/** Manual group created inside a Research Session to organize session tabs. */
export interface SessionTabGroup {
  id: string;
  title: string;
  createdAt: number;
  /** Optional temporary research expiration timestamp (epoch ms) deleting group + its tabs. */
  expiresAt?: number;
}

/** A source/tab reference in a saved Research Session. */
export interface ResearchSource {
  title: string;
  url: string;
  favIconUrl?: string;
  domain?: string;
  capturedAt?: number;
  /** Annotations carried forward from the captured tab. */
  entries?: CaptureEntry[];
  /** Optional manual group ID within a Session (SessionTabGroup.id). */
  sessionGroupId?: string;
  /** Pending follow-up task marker for revisiting this tab. */
  pendingTask?: PendingTaskMeta;
  /** User-assigned importance level on a 1-5 scale. */
  importance?: ImportanceLevel;
  /** Optional temporary research expiration timestamp (epoch ms). */
  expiresAt?: number;
}

/** Structured research state (Feature 4: Session Detail & Research State). */
export interface ResearchState {
  /** What was being researched */
  objective: string;
  /** What was learned */
  learnings: string[];
  /** Key analytical observations & trade-offs */
  insights: string[];
  /** What remains unresolved / open questions */
  unresolved: string[];
  /** Where research stopped */
  stoppingPoint: string;
}

/** A single research session record (Feature 3 & 4: Research Notebook). */
export interface Session {
  id: string;
  title: string;
  createdAt: number;
  endedAt?: number;
  tabCount?: number;
  sources?: ResearchSource[];
  summary?: string;
  topics?: string[];
  keyLearnings?: string[];
  insights?: string[];
  openQuestions?: string[];
  decisions?: string[];
  notes?: string[];
  entries?: CaptureEntry[];
  objective?: string;
  stoppingPoint?: string;
  researchState?: ResearchState;
  /** Manual tab groups created within this session. */
  sourceGroups?: SessionTabGroup[];
  /** Legacy tabs field */
  tabs?: TabInfo[];
}

export type ResearchSession = Session;

/** Editable draft produced by the deterministic session generator. */
export interface SessionDraft {
  title: string;
  tabCount: number;
  sources: ResearchSource[];
  topics: string[];
  summary: string;
  keyLearnings: string[];
  insights: string[];
  openQuestions: string[];
  decisions: string[];
  notes: string[];
  entries: CaptureEntry[];
  objective: string;
  stoppingPoint: string;
}

/** A cluster of tabs grouped together by topic (Auto-Clustering). */
export interface TopicCluster {
  id: string;
  categoryName: string;
  categoryIcon: string;
  tabs: (CapturedTab | TabInfo)[];
  draft: SessionDraft;
}

export type ReminderTargetType = "tab" | "group" | "session";
export type ReminderStatus = "scheduled" | "due" | "completed" | "dismissed";

/** Scheduled reminder to resume research on a single tab, tab group, or session. */
export interface ResearchReminder {
  id: string;
  targetType: ReminderTargetType;
  targetId: string;
  groupId?: string;
  sessionId?: string;
  tabUrl?: string;
  title: string;
  note: string;
  scheduledFor: number;
  createdAt: number;
  status: ReminderStatus;
  firedAt?: number;
}

export type AiProvider = "openrouter" | "gemini";

/** Shape of the data persisted in chrome.storage.local. */
export interface StorageSchema {
  sessions: Session[];
  currentSessionId: string | null;
  aiProvider: AiProvider;
  geminiApiKey: string | null;
  geminiModel: string;
  openRouterApiKey: string | null;
  openRouterModel: string;
  /** Captured tab groups (OneTab-style lists). */
  tabGroups: TabGroup[];
  /** Continuous browsing auto-capture toggle. */
  autoCaptureEnabled: boolean;
  /** Hostnames/domains excluded from auto-capture. */
  excludedDomains: string[];
  /** Scheduled research reminders. */
  reminders: ResearchReminder[];
}

/** Messages exchanged between popup/sidepanel/app and the service worker. */
export type MessageAction =
  | "GET_STATUS"
  | "END_DAY"
  | "CAPTURE_TABS"
  | "RESTORE_TAB"
  | "RESTORE_ALL"
  | "DELETE_TAB_GROUP"
  | "SET_AUTO_CAPTURE"
  | "LOG_ACTIVE_TAB"
  | "SYNC_REMINDERS"
  | "SYNC_EXPIRY_ALARMS"
  | "SNOOZE_REMINDER"
  | "RESUME_REMINDER";

export interface ExtensionMessage {
  action: MessageAction;
  payload?:
    | CapturePayload
    | RestoreTabPayload
    | RestoreAllPayload
    | DeleteGroupPayload
    | SetAutoCapturePayload
    | ReminderActionPayload;
}

export interface CapturePayload {
  closeAfterCapture: boolean;
}

export interface RestoreTabPayload {
  groupId: string;
  url: string;
  /** Remove the tab from the group after restoring. */
  removeAfterRestore: boolean;
}

export interface RestoreAllPayload {
  groupId: string;
  /** Remove the group after restoring all tabs. */
  removeAfterRestore: boolean;
}

export interface DeleteGroupPayload {
  groupId: string;
}

export interface SetAutoCapturePayload {
  enabled: boolean;
}

export interface ReminderActionPayload {
  reminderId: string;
  delayMinutes?: number;
}

export interface StatusResponse {
  currentSessionId: string | null;
  sessionCount: number;
  tabGroupCount: number;
  autoCaptureEnabled: boolean;
  dueReminderCount: number;
  scheduledReminderCount: number;
  todayAutoCapturedCount: number;
}

export interface CaptureResponse {
  success: boolean;
  capturedCount: number;
  groupId?: string;
  error?: string;
}

export interface RestoreResponse {
  success: boolean;
  restoredCount: number;
  error?: string;
}
