import { useState } from "react";
import {
  MissingApiKeyError,
  queryKnowledgeBase,
  type IntelligenceAnswer,
  type IntelligenceCitation,
} from "../shared/intelligence";
import { openTab } from "../shared/tabs";

interface IntelligencePanelProps {
  geminiApiKey: string | null;
  onSaveApiKey: (key: string) => Promise<void>;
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
  geminiApiKey,
  onSaveApiKey,
  onScheduleReminderForCitation,
  onOpenSession,
  compact = false,
}: IntelligencePanelProps) {
  const [query, setQuery] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [isSavingKey, setIsSavingKey] = useState(false);
  const [isQuerying, setIsQuerying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsKey, setNeedsKey] = useState(false);
  const [result, setResult] = useState<IntelligenceAnswer | null>(null);

  const runQuery = async (textToRun: string) => {
    const trimmed = textToRun.trim();
    if (!trimmed) return;
    setIsQuerying(true);
    setError(null);
    setNeedsKey(false);
    try {
      const answer = await queryKnowledgeBase(trimmed, geminiApiKey);
      setResult(answer);
    } catch (err: unknown) {
      if (err instanceof MissingApiKeyError) {
        setNeedsKey(true);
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

  const handleSaveInlineKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    setIsSavingKey(true);
    try {
      await onSaveApiKey(trimmed);
      setKeyInput("");
      setNeedsKey(false);
      setError(null);
    } finally {
      setIsSavingKey(false);
    }
  };

  const hasKey = Boolean(geminiApiKey && geminiApiKey.trim());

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
              decisions, and blockers with Gemini
            </p>
          )}
        </div>
        <span className={`badge ${hasKey ? "badge-success" : "badge-warning"}`}>
          {hasKey ? "Gemini Connected" : "API Key Required"}
        </span>
      </div>

      {/* Inline API key setup when missing */}
      {(!hasKey || needsKey) && (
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
          <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.45 }}>
            Enter your Gemini API key to query your tabs, notes, and decisions.
            It is stored locally in Chrome extension storage.
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="password"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="Paste Gemini API key..."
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
          }}
        >
          {error}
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
            }}
          >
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
                        <span className="badge badge-neutral" style={{ textTransform: "capitalize" }}>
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
