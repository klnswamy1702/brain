import { useState, useEffect } from "react";
import type { AiProvider } from "../shared/types";
import {
  DEFAULT_OPENROUTER_MODEL,
  MissingApiKeyError,
  queryKnowledgeBase,
  type IntelligenceAnswer,
  type IntelligenceCitation,
} from "../shared/intelligence";
import { openTab } from "../shared/tabs";

interface IntelligencePanelProps {
  aiProvider: AiProvider;
  openRouterApiKey: string | null;
  openRouterModel: string;
  geminiApiKey: string | null;
  geminiModel: string;
  onSaveProviderConfig: (config: {
    aiProvider: AiProvider;
    apiKey: string;
    openRouterModel?: string;
  }) => Promise<void>;
  onScheduleReminderForCitation?: (
    citation: IntelligenceCitation,
    defaultNote: string,
  ) => void;
  onOpenSession?: (sessionId: string) => void;
  compact?: boolean;
}

const EXAMPLE_QUERIES = [
  "What decisions did I make recently?",
  "What blockers or follow-ups are still open?",
  "Summarize my notes and learnings across tabs",
];

export function IntelligencePanel({
  aiProvider,
  openRouterApiKey,
  openRouterModel,
  geminiApiKey,
  geminiModel,
  onSaveProviderConfig,
  onScheduleReminderForCitation,
  onOpenSession,
  compact = false,
}: IntelligencePanelProps) {
  const [query, setQuery] = useState("");
  const [setupProvider, setSetupProvider] = useState<AiProvider>(aiProvider);
  const [keyInput, setKeyInput] = useState("");
  const [modelInput, setModelInput] = useState(
    openRouterModel || DEFAULT_OPENROUTER_MODEL,
  );
  const [isSavingKey, setIsSavingKey] = useState(false);
  const [isQuerying, setIsQuerying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showKeySetup, setShowKeySetup] = useState(false);
  const [result, setResult] = useState<IntelligenceAnswer | null>(null);

  useEffect(() => {
    setSetupProvider(aiProvider);
  }, [aiProvider]);

  useEffect(() => {
    setModelInput(openRouterModel || DEFAULT_OPENROUTER_MODEL);
  }, [openRouterModel]);

  const hasOpenRouterKey = Boolean(openRouterApiKey && openRouterApiKey.trim());
  const hasGeminiKey = Boolean(geminiApiKey && geminiApiKey.trim());
  const activeKeyReady =
    (aiProvider === "openrouter" && (hasOpenRouterKey || hasGeminiKey)) ||
    (aiProvider === "gemini" && (hasGeminiKey || hasOpenRouterKey));

  const effectiveProvider: AiProvider =
    aiProvider === "openrouter"
      ? hasOpenRouterKey
        ? "openrouter"
        : hasGeminiKey
          ? "gemini"
          : "openrouter"
      : hasGeminiKey
        ? "gemini"
        : hasOpenRouterKey
          ? "openrouter"
          : "gemini";

  const activeBadgeText = !activeKeyReady
    ? "API Key Required"
    : effectiveProvider === "openrouter"
      ? `OpenRouter: ${openRouterModel || DEFAULT_OPENROUTER_MODEL}`
      : `Gemini: ${geminiModel}`;

  const runQuery = async (textToRun: string) => {
    const trimmed = textToRun.trim();
    if (!trimmed) return;
    setIsQuerying(true);
    setError(null);
    try {
      const answer = await queryKnowledgeBase(trimmed, {
        provider: aiProvider,
        openRouterApiKey,
        openRouterModel,
        geminiApiKey,
        geminiModel,
      });
      setResult(answer);
      setShowKeySetup(false);
    } catch (err: unknown) {
      if (err instanceof MissingApiKeyError) {
        setSetupProvider(err.provider);
        setShowKeySetup(true);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setIsQuerying(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runQuery(query);
  };

  const handleKeyInputChange = (val: string) => {
    setKeyInput(val);
    if (val.trim().startsWith("sk-or-")) {
      setSetupProvider("openrouter");
    } else if (val.trim().startsWith("AIza")) {
      setSetupProvider("gemini");
    }
  };

  const handleSaveInlineKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    setIsSavingKey(true);
    try {
      await onSaveProviderConfig({
        aiProvider: setupProvider,
        apiKey: trimmed,
        openRouterModel:
          setupProvider === "openrouter"
            ? modelInput.trim() || DEFAULT_OPENROUTER_MODEL
            : undefined,
      });
      setKeyInput("");
      setShowKeySetup(false);
      setError(null);
    } finally {
      setIsSavingKey(false);
    }
  };

  return (
    <div
      style={{
        background: "var(--bg-secondary)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius)",
        padding: compact ? 14 : 18,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div>
          <h2
            style={{
              fontSize: compact ? 13 : 14,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.5px",
              color: "var(--text-secondary)",
            }}
          >
            Intelligence Layer - Ask Brain
          </h2>
          {!compact && (
            <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              Query across all captured tabs, tab groups, sessions, notes,
              decisions, and blockers
            </p>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span
            className={`badge ${activeKeyReady ? "badge-success" : "badge-warning"}`}
          >
            {activeBadgeText}
          </span>
          {activeKeyReady && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => setShowKeySetup((v) => !v)}
            >
              {showKeySetup ? "Hide Key" : "Provider"}
            </button>
          )}
        </div>
      </div>

      {/* Inline API key & provider setup */}
      {(!activeKeyReady || showKeySetup) && (
        <form
          onSubmit={handleSaveInlineKey}
          style={{
            background: "var(--bg-primary)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              Choose AI provider & enter key (stored locally):
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              {(["openrouter", "gemini"] as const).map((p) => {
                const selected = setupProvider === p;
                return (
                  <button
                    key={p}
                    type="button"
                    className="btn-xs"
                    onClick={() => setSetupProvider(p)}
                    style={{
                      borderRadius: "var(--radius-sm)",
                      background: selected
                        ? "var(--accent-subtle)"
                        : "transparent",
                      color: selected
                        ? "var(--accent-hover)"
                        : "var(--text-muted)",
                      border: selected
                        ? "1px solid var(--accent-subtle-border)"
                        : "1px solid var(--border)",
                    }}
                  >
                    {p === "openrouter" ? "OpenRouter" : "Gemini"}
                  </button>
                );
              })}
            </div>
          </div>

          {setupProvider === "openrouter" && (
            <input
              type="text"
              value={modelInput}
              onChange={(e) => setModelInput(e.target.value)}
              placeholder="OpenRouter model (e.g. openai/gpt-4o)"
              style={{ fontSize: 12, padding: "6px 10px" }}
            />
          )}

          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="password"
              value={keyInput}
              onChange={(e) => handleKeyInputChange(e.target.value)}
              placeholder={
                setupProvider === "openrouter"
                  ? "Paste OpenRouter API key (sk-or-...)..."
                  : "Paste Gemini API key (AIza...)..."
              }
              style={{ flex: 1, fontSize: 12, padding: "6px 10px" }}
            />
            <button
              type="submit"
              className="btn-primary btn-sm"
              disabled={!keyInput.trim() || isSavingKey}
            >
              {isSavingKey ? "Saving..." : "Save Key"}
            </button>
          </div>
        </form>
      )}

      {/* Query Form */}
      <form onSubmit={handleSubmit} style={{ display: "flex", gap: 8 }}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Ask about tabs, decisions, learnings, or blockers..."
          style={{
            flex: 1,
            fontSize: compact ? 12 : 13,
            padding: compact ? "7px 10px" : "9px 12px",
            background: "var(--bg-primary)",
          }}
        />
        <button
          type="submit"
          className="btn-primary"
          disabled={isQuerying || !query.trim()}
          style={{
            padding: compact ? "6px 12px" : "8px 16px",
            fontSize: compact ? 12 : 13,
            fontWeight: 600,
            flexShrink: 0,
          }}
        >
          {isQuerying ? "Thinking..." : "Ask"}
        </button>
      </form>

      {/* Quick Prompts */}
      {!result && !isQuerying && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {EXAMPLE_QUERIES.map((example) => (
            <button
              key={example}
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => {
                setQuery(example);
                void runQuery(example);
              }}
            >
              {example}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div
          style={{
            padding: "8px 12px",
            borderRadius: "var(--radius)",
            background: "var(--danger-subtle)",
            border: "1px solid var(--danger-border)",
            color: "var(--danger-hover)",
            fontSize: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <span>{error}</span>
          {!hasOpenRouterKey && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => {
                setSetupProvider("openrouter");
                setShowKeySetup(true);
              }}
            >
              Switch to OpenRouter
            </button>
          )}
        </div>
      )}

      {/* Answer Display */}
      {result && (
        <div
          style={{
            background: "var(--bg-primary)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: compact ? 12 : 14,
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span
                className={`badge ${
                  result.status === "found"
                    ? "badge-success"
                    : result.status === "synthesized"
                      ? "badge-accent"
                      : "badge-neutral"
                }`}
              >
                {result.status === "found"
                  ? "Found in Knowledge Base"
                  : result.status === "synthesized"
                    ? "Synthesized"
                    : "Not Found"}
              </span>
              {result.modelUsed && (
                <span className="badge badge-neutral">{result.modelUsed}</span>
              )}
            </div>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => setResult(null)}
            >
              Clear
            </button>
          </div>

          <div
            style={{
              fontSize: 13,
              lineHeight: 1.6,
              color: "var(--text-primary)",
              whiteSpace: "pre-line",
            }}
          >
            {result.answer}
          </div>

          {result.decisions.length > 0 && (
            <div>
              <div style={subLabelStyle}>Decisions</div>
              <ul style={listStyle}>
                {result.decisions.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
          )}

          {result.learnings.length > 0 && (
            <div>
              <div style={subLabelStyle}>Key Learnings & Notes</div>
              <ul style={listStyle}>
                {result.learnings.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          )}

          {result.blockers.length > 0 && (
            <div>
              <div style={subLabelStyle}>Blockers / Follow-ups</div>
              <ul style={{ ...listStyle, color: "var(--warning)" }}>
                {result.blockers.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          )}

          {result.suggestedNextStep && (
            <div
              style={{
                fontSize: 12,
                color: "var(--text-secondary)",
                borderTop: "1px solid var(--border)",
                paddingTop: 8,
              }}
            >
              <strong style={{ color: "var(--text-primary)" }}>Next step: </strong>
              {result.suggestedNextStep}
            </div>
          )}

          {result.citations.length > 0 && (
            <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
              <div style={subLabelStyle}>Sources ({result.citations.length})</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {result.citations.map((cit, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "6px 8px",
                      borderRadius: "var(--radius-sm)",
                      background: "var(--bg-secondary)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span
                          className="badge badge-neutral"
                          style={{ textTransform: "capitalize" }}
                        >
                          {cit.kind}
                        </span>
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: "var(--text-primary)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {cit.title}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--text-muted)",
                          marginTop: 2,
                        }}
                      >
                        {cit.matchReason}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                      {cit.url && (
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() => openTab(cit.url!)}
                        >
                          Open
                        </button>
                      )}
                      {cit.sessionId && onOpenSession && (
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() => onOpenSession(cit.sessionId!)}
                        >
                          Notebook
                        </button>
                      )}
                      {onScheduleReminderForCitation &&
                        (cit.url || cit.groupId || cit.sessionId) && (
                          <button
                            type="button"
                            className="btn-ghost btn-xs"
                            onClick={() =>
                              onScheduleReminderForCitation(
                                cit,
                                `Follow up on: ${query} (${cit.matchReason})`,
                              )
                            }
                          >
                            Remind
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const subLabelStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.5px",
  color: "var(--text-secondary)",
  marginBottom: 4,
};

const listStyle: React.CSSProperties = {
  paddingLeft: 18,
  fontSize: 12,
  lineHeight: 1.5,
  color: "var(--text-primary)",
  display: "flex",
  flexDirection: "column",
  gap: 2,
};
