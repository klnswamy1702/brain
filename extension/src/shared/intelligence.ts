import { GoogleGenAI } from "@google/genai";
import type {
  AiProvider,
  CaptureEntry,
  ResearchReminder,
  Session,
  TabGroup,
} from "./types";
import { storage } from "./storage";

export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4o";
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const GEMINI_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-4-carbon",
  "gemini-4-hydrogen",
];

export class MissingApiKeyError extends Error {
  provider: AiProvider;
  constructor(provider: AiProvider = "openrouter") {
    const label = provider === "openrouter" ? "OpenRouter" : "Gemini";
    super(
      `${label} API key is required for Intelligence queries. Add your key in Settings to query your knowledge base.`,
    );
    this.name = "MissingApiKeyError";
    this.provider = provider;
  }
}

export interface IntelligenceCitation {
  kind: "tab" | "group" | "session" | "reminder";
  title: string;
  url?: string;
  groupId?: string;
  sessionId?: string;
  matchReason: string;
}

export interface IntelligenceAnswer {
  answer: string;
  status: "found" | "synthesized" | "not_found";
  decisions: string[];
  learnings: string[];
  blockers: string[];
  citations: IntelligenceCitation[];
  suggestedNextStep?: string;
  providerUsed?: AiProvider;
  modelUsed?: string;
}

export interface KnowledgeBaseSnapshot {
  tabGroups: TabGroup[];
  sessions: Session[];
  reminders: ResearchReminder[];
}

export interface IntelligenceQueryOverrides {
  provider?: AiProvider;
  openRouterApiKey?: string | null;
  openRouterModel?: string;
  geminiApiKey?: string | null;
  geminiModel?: string;
}

const INTELLIGENCE_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    answer: {
      type: "string",
      description:
        "Clear, concise answer grounded strictly in the provided knowledge base.",
    },
    status: {
      type: "string",
      enum: ["found", "synthesized", "not_found"],
      description:
        "found when directly stated in notes/decisions/tabs, synthesized when combining multiple stored records, not_found when absent.",
    },
    decisions: {
      type: "array",
      items: { type: "string" },
      description: "Relevant decisions recorded by the user.",
    },
    learnings: {
      type: "array",
      items: { type: "string" },
      description: "Relevant key learnings or notes from the knowledge base.",
    },
    blockers: {
      type: "array",
      items: { type: "string" },
      description: "Relevant open blockers, unresolved questions, or follow-ups.",
    },
    citations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: ["tab", "group", "session", "reminder"],
          },
          title: { type: "string" },
          url: { type: "string" },
          groupId: { type: "string" },
          sessionId: { type: "string" },
          matchReason: { type: "string" },
        },
        required: ["kind", "title", "matchReason"],
      },
      description:
        "Exact tabs, tab groups, sessions, or reminders supporting the answer.",
    },
    suggestedNextStep: {
      type: "string",
      description:
        "Optional concrete next research step or reminder suggestion.",
    },
  },
  required: [
    "answer",
    "status",
    "decisions",
    "learnings",
    "blockers",
    "citations",
  ],
};

const SYSTEM_INSTRUCTION =
  "You are Research Brain's Intelligence Layer. Answer the user's question strictly using ONLY the provided knowledge base of captured tabs, tab groups, research sessions, decisions, notes, key learnings, open blockers/follow-ups, and scheduled reminders. " +
  "Always include exact matching citations with exact titles, URLs, groupIds, or sessionIds from the context when relevant. " +
  "Do not invent URLs, facts, or decisions that are not present in the context. " +
  "If nothing in the knowledge base matches the query, set status to 'not_found' and state clearly what was searched. " +
  "Respond ONLY with valid JSON matching this schema: " +
  '{"answer": string, "status": "found"|"synthesized"|"not_found", "decisions": string[], "learnings": string[], "blockers": string[], "citations": [{"kind": "tab"|"group"|"session"|"reminder", "title": string, "url"?: string, "groupId"?: string, "sessionId"?: string, "matchReason": string}], "suggestedNextStep"?: string}.';

function formatEntriesForPrompt(
  entries: CaptureEntry[] = [],
  indent = "  ",
): string[] {
  return entries.map((e) => {
    const resolvedTag =
      e.kind === "blocker" ? (e.resolved ? " [RESOLVED]" : " [OPEN]") : "";
    const date = new Date(e.createdAt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    return `${indent}- [${e.kind.toUpperCase()}${resolvedTag}] (${date}): ${e.text}`;
  });
}

function scoreTextOverlap(haystack: string, queryTerms: string[]): number {
  if (queryTerms.length === 0) return 0;
  const lower = haystack.toLowerCase();
  let score = 0;
  for (const term of queryTerms) {
    if (lower.includes(term)) score += 1;
  }
  return score;
}

function formatTabMetaTags(
  tab: {
    pendingTask?: { done?: boolean; note?: string };
    importance?: number;
    expiresAt?: number;
  },
  extraGroupName?: string,
): string {
  const tags: string[] = [];
  if (extraGroupName) tags.push(`group="${extraGroupName}"`);
  if (tab.importance) tags.push(`importance=${tab.importance}/5`);
  if (tab.pendingTask) {
    const taskState = tab.pendingTask.done ? "done" : "pending";
    const taskNote = tab.pendingTask.note ? `: "${tab.pendingTask.note}"` : "";
    tags.push(`task=${taskState}${taskNote}`);
  }
  if (tab.expiresAt) {
    tags.push(
      `temporaryExpires=${new Date(tab.expiresAt).toLocaleString("en-US")}`,
    );
  }
  return tags.length > 0 ? ` | ${tags.join(" | ")}` : "";
}

/** Build a structured, token-budgeted representation of the entire Research Brain knowledge base. */
export function buildKnowledgeBaseContext(
  snapshot: KnowledgeBaseSnapshot,
  query: string,
  maxChars: number = 100_000,
): string {
  const queryTerms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9.-]/g, ""))
    .filter((t) => t.length >= 2);

  const blocks: string[] = [];
  let charCount = 0;

  const pushBlock = (block: string): boolean => {
    if (charCount + block.length > maxChars) return false;
    blocks.push(block);
    charCount += block.length + 2;
    return true;
  };

  if (snapshot.reminders.length > 0) {
    const lines = ["## REMINDERS"];
    for (const r of snapshot.reminders) {
      const when = new Date(r.scheduledFor).toLocaleString("en-US");
      lines.push(
        `- Reminder (${r.status}) for ${r.targetType} "${r.title}" at ${when}` +
          (r.groupId ? ` | groupId=${r.groupId}` : "") +
          (r.sessionId ? ` | sessionId=${r.sessionId}` : "") +
          (r.tabUrl ? ` | url=${r.tabUrl}` : "") +
          (r.note ? ` | note="${r.note}"` : ""),
      );
    }
    pushBlock(lines.join("\n"));
  }

  const rankedGroups = [...snapshot.tabGroups].sort((a, b) => {
    const aText = [
      a.title,
      ...(a.entries ?? []).map((e) => e.text),
      ...a.tabs.map(
        (t) =>
          `${t.title} ${t.url} ${(t.entries ?? []).map((e) => e.text).join(" ")}`,
      ),
    ].join(" ");
    const bText = [
      b.title,
      ...(b.entries ?? []).map((e) => e.text),
      ...b.tabs.map(
        (t) =>
          `${t.title} ${t.url} ${(t.entries ?? []).map((e) => e.text).join(" ")}`,
      ),
    ].join(" ");
    const diff =
      scoreTextOverlap(bText, queryTerms) - scoreTextOverlap(aText, queryTerms);
    return diff !== 0 ? diff : b.capturedAt - a.capturedAt;
  });

  if (rankedGroups.length > 0) {
    pushBlock("## TAB GROUPS & CAPTURED TABS");
    for (const group of rankedGroups) {
      const lines: string[] = [];
      const capturedDate = new Date(group.capturedAt).toLocaleString("en-US");
      lines.push(
        `### Group: "${group.title}" (groupId=${group.id}, capturedAt=${capturedDate}, autoCaptured=${Boolean(group.isAutoCaptured)})`,
      );
      if (group.entries && group.entries.length > 0) {
        lines.push("  Group Annotations:");
        lines.push(...formatEntriesForPrompt(group.entries, "    "));
      }
      if (group.tabs.length > 0) {
        lines.push("  Tabs:");
        for (const tab of group.tabs) {
          lines.push(
            `    - Tab: "${tab.title}" | url=${tab.url} | groupId=${group.id}${formatTabMetaTags(tab)}`,
          );
          if (tab.entries && tab.entries.length > 0) {
            lines.push(...formatEntriesForPrompt(tab.entries, "      "));
          }
        }
      }
      if (!pushBlock(lines.join("\n"))) break;
    }
  }

  const rankedSessions = [...snapshot.sessions].sort((a, b) => {
    const aText = [
      a.title,
      a.objective ?? "",
      a.summary ?? "",
      ...(a.topics ?? []),
      ...(a.decisions ?? []),
      ...(a.notes ?? []),
      ...(a.keyLearnings ?? []),
      ...(a.openQuestions ?? []),
      ...(a.entries ?? []).map((e) => e.text),
    ].join(" ");
    const bText = [
      b.title,
      b.objective ?? "",
      b.summary ?? "",
      ...(b.topics ?? []),
      ...(b.decisions ?? []),
      ...(b.notes ?? []),
      ...(b.keyLearnings ?? []),
      ...(b.openQuestions ?? []),
      ...(b.entries ?? []).map((e) => e.text),
    ].join(" ");
    const diff =
      scoreTextOverlap(bText, queryTerms) - scoreTextOverlap(aText, queryTerms);
    return diff !== 0 ? diff : b.createdAt - a.createdAt;
  });

  if (rankedSessions.length > 0) {
    pushBlock("## SAVED RESEARCH SESSIONS");
    for (const session of rankedSessions) {
      const lines: string[] = [];
      const createdDate = new Date(session.createdAt).toLocaleString("en-US");
      lines.push(
        `### Session: "${session.title}" (sessionId=${session.id}, createdAt=${createdDate})`,
      );
      if (session.topics?.length) {
        lines.push(`  Topics: ${session.topics.join(", ")}`);
      }
      if (session.objective) lines.push(`  Objective: ${session.objective}`);
      if (session.summary) lines.push(`  Summary: ${session.summary}`);
      if (session.decisions?.length) {
        lines.push(`  Decisions: ${session.decisions.join(" | ")}`);
      }
      if (session.notes?.length) {
        lines.push(`  Notes: ${session.notes.join(" | ")}`);
      }
      if (session.keyLearnings?.length) {
        lines.push(`  Key Learnings: ${session.keyLearnings.join(" | ")}`);
      }
      if (session.insights?.length) {
        lines.push(`  Insights: ${session.insights.join(" | ")}`);
      }
      if (session.openQuestions?.length) {
        lines.push(
          `  Open Questions / Blockers: ${session.openQuestions.join(" | ")}`,
        );
      }
      if (session.stoppingPoint) {
        lines.push(`  Stopping Point: ${session.stoppingPoint}`);
      }
      if (session.entries?.length) {
        lines.push("  Session Entries:");
        lines.push(...formatEntriesForPrompt(session.entries, "    "));
      }
      if (session.sources?.length) {
        const groupMap = new Map(
          (session.sourceGroups ?? []).map((sg) => [sg.id, sg.title]),
        );
        lines.push("  Sources:");
        for (const src of session.sources) {
          const groupTitle = src.sessionGroupId
            ? groupMap.get(src.sessionGroupId)
            : undefined;
          lines.push(
            `    - Source: "${src.title}" | url=${src.url} | sessionId=${session.id}${formatTabMetaTags(src, groupTitle)}`,
          );
          if (src.entries?.length) {
            lines.push(...formatEntriesForPrompt(src.entries, "      "));
          }
        }
      }
      if (!pushBlock(lines.join("\n"))) break;
    }
  }

  return blocks.join("\n\n");
}

function parseIntelligenceOutput(rawText: string): IntelligenceAnswer {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as Partial<IntelligenceAnswer>;
    return {
      answer:
        typeof parsed.answer === "string" && parsed.answer.trim()
          ? parsed.answer
          : "No response generated.",
      status:
        parsed.status === "found" ||
        parsed.status === "synthesized" ||
        parsed.status === "not_found"
          ? parsed.status
          : "synthesized",
      decisions: Array.isArray(parsed.decisions)
        ? parsed.decisions.filter((x): x is string => typeof x === "string")
        : [],
      learnings: Array.isArray(parsed.learnings)
        ? parsed.learnings.filter((x): x is string => typeof x === "string")
        : [],
      blockers: Array.isArray(parsed.blockers)
        ? parsed.blockers.filter((x): x is string => typeof x === "string")
        : [],
      citations: Array.isArray(parsed.citations)
        ? parsed.citations.filter(
            (c): c is IntelligenceCitation =>
              Boolean(
                c && typeof c === "object" && typeof c.title === "string",
              ),
          )
        : [],
      suggestedNextStep:
        typeof parsed.suggestedNextStep === "string"
          ? parsed.suggestedNextStep
          : undefined,
    };
  } catch {
    return {
      answer: rawText.trim() || "Unable to parse model response.",
      status: "synthesized",
      decisions: [],
      learnings: [],
      blockers: [],
      citations: [],
    };
  }
}

function isRetryableCapacityError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("503") ||
    msg.includes("429") ||
    msg.toLowerCase().includes("high demand") ||
    msg.toLowerCase().includes("unavailable") ||
    msg.toLowerCase().includes("rate limit")
  );
}

/** Query OpenRouter chat completions endpoint. */
export async function queryOpenRouter(
  apiKey: string,
  model: string,
  userPrompt: string,
): Promise<{ text: string; modelUsed: string }> {
  const targetModel = model.trim() || DEFAULT_OPENROUTER_MODEL;
  const referer =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://research-brain.extension";

  const makeRequest = async (includeJsonFormat: boolean) => {
    const body: Record<string, unknown> = {
      model: targetModel,
      messages: [
        { role: "system", content: SYSTEM_INSTRUCTION },
        { role: "user", content: userPrompt },
      ],
    };
    if (includeJsonFormat) {
      body.response_format = { type: "json_object" };
    }

    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": referer,
        "X-Title": "Research Brain",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    return { res, data };
  };

  let { res, data } = await makeRequest(true);

  // Some OpenRouter models reject response_format: json_object; retry once without it
  if (
    !res.ok &&
    res.status === 400 &&
    JSON.stringify(data).toLowerCase().includes("response_format")
  ) {
    ({ res, data } = await makeRequest(false));
  }

  if (!res.ok) {
    const errMsg =
      data?.error?.message ||
      data?.message ||
      `OpenRouter error (${res.status})`;
    throw new Error(`OpenRouter (${res.status}): ${errMsg}`);
  }

  const rawContent = data?.choices?.[0]?.message?.content;
  let text = "";
  if (typeof rawContent === "string") {
    text = rawContent;
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .map((part: { text?: string }) =>
        typeof part?.text === "string" ? part.text : "",
      )
      .join("");
  }

  if (!text.trim()) {
    throw new Error("OpenRouter returned an empty response.");
  }

  return { text, modelUsed: data?.model || targetModel };
}

function isFallbackWorthyGeminiError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    isRetryableCapacityError(err) ||
    msg.includes("404") ||
    msg.includes("no longer available") ||
    msg.includes("not found")
  );
}

/** Query Gemini Interactions API with automatic fallback on 503/429/404 model issues. */
async function queryGeminiWithFallback(
  apiKey: string,
  primaryModel: string,
  userPrompt: string,
): Promise<{ text: string; modelUsed: string }> {
  const ai = new GoogleGenAI({ apiKey });
  const requested = primaryModel.trim();
  const normalizedPrimary =
    !requested || requested === "gemini-4-argon"
      ? DEFAULT_GEMINI_MODEL
      : requested;
  const candidateModels = Array.from(
    new Set([normalizedPrimary, ...GEMINI_FALLBACK_MODELS]),
  );

  let lastError: unknown = null;
  for (let i = 0; i < candidateModels.length; i++) {
    const model = candidateModels[i];
    try {
      const interaction = await ai.interactions.create({
        model,
        system_instruction: SYSTEM_INSTRUCTION,
        input: userPrompt,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: INTELLIGENCE_RESPONSE_SCHEMA,
        },
        store: false,
      });
      const text = interaction.output_text ?? "";
      if (!text) {
        throw new Error(`Gemini (${model}) returned an empty response.`);
      }
      return { text, modelUsed: model };
    } catch (err: unknown) {
      lastError = err;
      if (isFallbackWorthyGeminiError(err) && i < candidateModels.length - 1) {
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Gemini request failed.");
}

/** Query the entire knowledge base using the active provider (OpenRouter or Gemini). */
export async function queryKnowledgeBase(
  query: string,
  overrides?: IntelligenceQueryOverrides | string | null,
): Promise<IntelligenceAnswer> {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    throw new Error("Please enter a question to query your knowledge base.");
  }

  const normalizedOverrides: IntelligenceQueryOverrides =
    typeof overrides === "string"
      ? { provider: "gemini", geminiApiKey: overrides }
      : overrides == null
        ? {}
        : overrides;

  const all = await storage.getAll();
  const configuredProvider: AiProvider =
    normalizedOverrides.provider ?? all.aiProvider ?? "openrouter";
  const openRouterKey = (
    normalizedOverrides.openRouterApiKey !== undefined
      ? normalizedOverrides.openRouterApiKey
      : all.openRouterApiKey || ""
  )?.trim() || "";
  const openRouterModel =
    normalizedOverrides.openRouterModel ??
    all.openRouterModel ??
    DEFAULT_OPENROUTER_MODEL;
  const geminiKey = (
    normalizedOverrides.geminiApiKey !== undefined
      ? normalizedOverrides.geminiApiKey
      : all.geminiApiKey || ""
  )?.trim() || "";
  const geminiModel =
    normalizedOverrides.geminiModel ??
    all.geminiModel ??
    DEFAULT_GEMINI_MODEL;

  // Determine effective provider & fallback availability
  let activeProvider: AiProvider = configuredProvider;
  if (activeProvider === "openrouter" && !openRouterKey && geminiKey) {
    activeProvider = "gemini";
  } else if (activeProvider === "gemini" && !geminiKey && openRouterKey) {
    activeProvider = "openrouter";
  }

  if (activeProvider === "openrouter" && !openRouterKey) {
    throw new MissingApiKeyError("openrouter");
  }
  if (activeProvider === "gemini" && !geminiKey) {
    throw new MissingApiKeyError("gemini");
  }

  const hasAnyData =
    all.tabGroups.length > 0 ||
    all.sessions.length > 0 ||
    all.reminders.length > 0;
  if (!hasAnyData) {
    return {
      answer:
        "Your Research Brain knowledge base is currently empty. Capture tabs, add decisions or notes, or save a research session first.",
      status: "not_found",
      decisions: [],
      learnings: [],
      blockers: [],
      citations: [],
    };
  }

  const contextText = buildKnowledgeBaseContext(
    {
      tabGroups: all.tabGroups,
      sessions: all.sessions,
      reminders: all.reminders,
    },
    trimmedQuery,
  );
  const userPrompt = `USER QUERY:\n${trimmedQuery}\n\nKNOWLEDGE BASE:\n${contextText}`;

  if (activeProvider === "openrouter") {
    const { text, modelUsed } = await queryOpenRouter(
      openRouterKey,
      openRouterModel,
      userPrompt,
    );
    return {
      ...parseIntelligenceOutput(text),
      providerUsed: "openrouter",
      modelUsed,
    };
  }

  try {
    const { text, modelUsed } = await queryGeminiWithFallback(
      geminiKey,
      geminiModel,
      userPrompt,
    );
    return {
      ...parseIntelligenceOutput(text),
      providerUsed: "gemini",
      modelUsed,
    };
  } catch (err: unknown) {
    // If Gemini capacity fails and OpenRouter key is configured, fall back cleanly to OpenRouter
    if (isRetryableCapacityError(err) && openRouterKey) {
      const { text, modelUsed } = await queryOpenRouter(
        openRouterKey,
        openRouterModel,
        userPrompt,
      );
      return {
        ...parseIntelligenceOutput(text),
        providerUsed: "openrouter",
        modelUsed,
      };
    }
    throw err;
  }
}
