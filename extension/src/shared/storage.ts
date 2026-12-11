import type { StorageSchema } from "./types";

const DEFAULTS: StorageSchema = {
  sessions: [],
  currentSessionId: null,
  aiProvider: "openrouter",
  geminiApiKey: null,
  geminiModel: "gemini-3.5-flash-lite",
  openRouterApiKey: null,
  openRouterModel: "openai/gpt-4o",
  tabGroups: [],
  autoCaptureEnabled: false,
  excludedDomains: [],
  reminders: [],
};

const isExtension =
  typeof chrome !== "undefined" &&
  typeof chrome.storage !== "undefined" &&
  typeof chrome.storage.local !== "undefined";

/**
 * Storage abstraction that works in both Chrome extension and regular browser.
 * Uses chrome.storage.local when available, falls back to localStorage.
 */
function normalizeStoredValue<K extends keyof StorageSchema>(
  key: K,
  value: unknown,
): StorageSchema[K] {
  if (
    key === "geminiModel" &&
    (typeof value !== "string" || !value.trim() || value === "gemini-4-argon")
  ) {
    return DEFAULTS.geminiModel as StorageSchema[K];
  }
  return (value as StorageSchema[K]) ?? DEFAULTS[key];
}

export const storage = {
  async get<K extends keyof StorageSchema>(key: K): Promise<StorageSchema[K]> {
    if (isExtension) {
      const result = await chrome.storage.local.get(key);
      return normalizeStoredValue(key, result[key]);
    }
    const raw = localStorage.getItem(`brain:${key}`);
    if (raw === null) return DEFAULTS[key];
    return normalizeStoredValue(key, JSON.parse(raw));
  },

  async set<K extends keyof StorageSchema>(
    key: K,
    value: StorageSchema[K],
  ): Promise<void> {
    if (isExtension) {
      await chrome.storage.local.set({ [key]: value });
      return;
    }
    localStorage.setItem(`brain:${key}`, JSON.stringify(value));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("brain-storage-change", { detail: { key } }));
    }
  },

  async getAll(): Promise<StorageSchema> {
    if (isExtension) {
      const result = await chrome.storage.local.get(Object.keys(DEFAULTS));
      return {
        ...DEFAULTS,
        ...result,
        geminiModel: normalizeStoredValue("geminiModel", result.geminiModel),
      } as StorageSchema;
    }
    return {
      sessions: await this.get("sessions"),
      currentSessionId: await this.get("currentSessionId"),
      aiProvider: await this.get("aiProvider"),
      geminiApiKey: await this.get("geminiApiKey"),
      geminiModel: await this.get("geminiModel"),
      openRouterApiKey: await this.get("openRouterApiKey"),
      openRouterModel: await this.get("openRouterModel"),
      tabGroups: await this.get("tabGroups"),
      autoCaptureEnabled: await this.get("autoCaptureEnabled"),
      excludedDomains: await this.get("excludedDomains"),
      reminders: await this.get("reminders"),
    };
  },

  async clear(): Promise<void> {
    if (isExtension) {
      await chrome.storage.local.clear();
      return;
    }
    for (const key of Object.keys(DEFAULTS)) {
      localStorage.removeItem(`brain:${key}`);
    }
  },
};

/** Subscribe to storage changes across popup, side panel, app, and background worker. */
export function subscribeStorageChanges(onChange: () => void): () => void {
  if (isExtension && chrome.storage.onChanged) {
    const listener = (
      _changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string,
    ) => {
      if (areaName === "local") onChange();
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }
  if (typeof window !== "undefined") {
    const listener = () => onChange();
    window.addEventListener("brain-storage-change", listener);
    window.addEventListener("storage", listener);
    return () => {
      window.removeEventListener("brain-storage-change", listener);
      window.removeEventListener("storage", listener);
    };
  }
  return () => {};
}
