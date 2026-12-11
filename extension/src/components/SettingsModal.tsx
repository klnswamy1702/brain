import { useState, useEffect } from "react";
import type { AiProvider } from "../shared/types";
import { normalizeDomainPattern } from "../shared/capture";
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENROUTER_MODEL,
} from "../shared/intelligence";

interface SettingsSavePayload {
  aiProvider: AiProvider;
  openRouterApiKey: string | null;
  openRouterModel: string;
  geminiApiKey: string | null;
  geminiModel: string;
  excludedDomains: string[];
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  aiProvider: AiProvider;
  openRouterApiKey: string | null;
  openRouterModel: string;
  geminiApiKey: string | null;
  geminiModel: string;
  excludedDomains: string[];
  autoCaptureEnabled: boolean;
  onToggleAutoCapture: (enabled: boolean) => Promise<void>;
  onSaveSettings: (payload: SettingsSavePayload) => Promise<void>;
}

const OPENROUTER_PRESETS = [
  "openai/gpt-4o",
  "openai/gpt-4o-mini",
  "anthropic/claude-3.5-sonnet",
  "google/gemini-2.5-flash",
];

const GEMINI_MODEL_OPTIONS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-4-carbon",
  "gemini-4-hydrogen",
];

export function SettingsModal({
  isOpen,
  onClose,
  aiProvider,
  openRouterApiKey,
  openRouterModel,
  geminiApiKey,
  geminiModel,
  excludedDomains,
  autoCaptureEnabled,
  onToggleAutoCapture,
  onSaveSettings,
}: SettingsModalProps) {
  const [provider, setProvider] = useState<AiProvider>(aiProvider);
  const [orKeyInput, setOrKeyInput] = useState(openRouterApiKey || "");
  const [orModelInput, setOrModelInput] = useState(
    openRouterModel || DEFAULT_OPENROUTER_MODEL,
  );
  const [geminiKeyInput, setGeminiKeyInput] = useState(geminiApiKey || "");
  const normalizeGemini = (m?: string) =>
    !m || m === "gemini-4-argon" ? DEFAULT_GEMINI_MODEL : m;
  const [geminiModelInput, setGeminiModelInput] = useState(
    normalizeGemini(geminiModel),
  );
  const [domains, setDomains] = useState<string[]>(excludedDomains);
  const [newDomain, setNewDomain] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setProvider(aiProvider);
    setOrKeyInput(openRouterApiKey || "");
    setOrModelInput(openRouterModel || DEFAULT_OPENROUTER_MODEL);
    setGeminiKeyInput(geminiApiKey || "");
    setGeminiModelInput(normalizeGemini(geminiModel));
    setDomains(excludedDomains);
    setNewDomain("");
  }, [
    isOpen,
    aiProvider,
    openRouterApiKey,
    openRouterModel,
    geminiApiKey,
    geminiModel,
    excludedDomains,
  ]);

  if (!isOpen) return null;

  const handleAddDomain = () => {
    const normalized = normalizeDomainPattern(newDomain);
    if (!normalized || domains.includes(normalized)) return;
    setDomains([...domains, normalized]);
    setNewDomain("");
  };

  const handleRemoveDomain = (domain: string) => {
    setDomains(domains.filter((d) => d !== domain));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await onSaveSettings({
        aiProvider: provider,
        openRouterApiKey: orKeyInput.trim() || null,
        openRouterModel: orModelInput.trim() || DEFAULT_OPENROUTER_MODEL,
        geminiApiKey: geminiKeyInput.trim() || null,
        geminiModel: geminiModelInput.trim() || DEFAULT_GEMINI_MODEL,
        excludedDomains: domains,
      });
      onClose();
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
          maxWidth: 540,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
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
              Research Brain Settings
            </h2>
            <p
              style={{
                fontSize: 12,
                color: "var(--text-secondary)",
                marginTop: 2,
              }}
            >
              Configure AI providers (OpenRouter / Gemini), Auto-Capture, and privacy exclusions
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
          onSubmit={handleSave}
          style={{
            padding: 20,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 18,
          }}
        >
          {/* Auto-Capture Toggle */}
          <div
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "12px 14px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                Continuous Auto-Capture
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--text-muted)",
                  marginTop: 2,
                }}
              >
                Automatically log visited http(s) tabs into a daily group without closing them
              </div>
            </div>
            <button
              type="button"
              className={`toggle-pill ${autoCaptureEnabled ? "active" : ""}`}
              onClick={() => onToggleAutoCapture(!autoCaptureEnabled)}
            >
              <span
                className={`status-dot ${autoCaptureEnabled ? "active" : ""}`}
              />
              {autoCaptureEnabled ? "ON" : "OFF"}
            </button>
          </div>

          {/* Active AI Provider */}
          <div>
            <label style={labelStyle}>Active AI Provider (Intelligence Layer)</label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {(
                [
                  {
                    id: "openrouter",
                    title: "OpenRouter",
                    desc: "GPT-4o, Claude, Gemini via openrouter.ai",
                  },
                  {
                    id: "gemini",
                    title: "Google Gemini",
                    desc: "Direct Gemini API with 503 model fallback",
                  },
                ] as const
              ).map((item) => {
                const isSelected = provider === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setProvider(item.id)}
                    style={{
                      textAlign: "left",
                      padding: "10px 12px",
                      background: isSelected
                        ? "var(--accent-subtle)"
                        : "var(--bg-primary)",
                      border: isSelected
                        ? "1px solid var(--accent)"
                        : "1px solid var(--border)",
                      color: "var(--text-primary)",
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{item.title}</div>
                    <div
                      style={{
                        fontSize: 11,
                        color: "var(--text-muted)",
                        marginTop: 2,
                      }}
                    >
                      {item.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* OpenRouter Config */}
          <div
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: 14,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600 }}>OpenRouter</span>
              {provider === "openrouter" && (
                <span className="badge badge-accent">Primary</span>
              )}
            </div>

            <div>
              <label style={labelStyle}>OpenRouter API Key</label>
              <input
                type="password"
                value={orKeyInput}
                onChange={(e) => setOrKeyInput(e.target.value)}
                placeholder="sk-or-v1-..."
                style={{ fontSize: 13 }}
              />
            </div>

            <div>
              <label style={labelStyle}>OpenRouter Model</label>
              <input
                type="text"
                value={orModelInput}
                onChange={(e) => setOrModelInput(e.target.value)}
                placeholder="openai/gpt-4o"
                style={{ fontSize: 13, marginBottom: 6 }}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {OPENROUTER_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={() => setOrModelInput(preset)}
                    style={{
                      borderColor:
                        orModelInput === preset ? "var(--accent)" : undefined,
                      color:
                        orModelInput === preset
                          ? "var(--accent-hover)"
                          : undefined,
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Gemini Config */}
          <div
            style={{
              background: "var(--bg-primary)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: 14,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600 }}>Google Gemini</span>
              {provider === "gemini" && (
                <span className="badge badge-accent">Primary</span>
              )}
            </div>

            <div>
              <label style={labelStyle}>Gemini API Key</label>
              <input
                type="password"
                value={geminiKeyInput}
                onChange={(e) => setGeminiKeyInput(e.target.value)}
                placeholder="AIza..."
                style={{ fontSize: 13 }}
              />
            </div>

            <div>
              <label style={labelStyle}>
                Preferred Gemini Model (defaults to lightweight Flash-Lite, auto-falls back on 503/404)
              </label>
              <select
                value={geminiModelInput}
                onChange={(e) => setGeminiModelInput(e.target.value)}
                style={{ fontSize: 13 }}
              >
                {GEMINI_MODEL_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Excluded Domains */}
          <div>
            <label style={labelStyle}>
              Excluded Domains (Skipped by Auto-Capture)
            </label>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <input
                type="text"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddDomain();
                  }
                }}
                placeholder="e.g. mail.google.com, bank.example.com"
                style={{ flex: 1, fontSize: 12, padding: "6px 10px" }}
              />
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={handleAddDomain}
              >
                Exclude
              </button>
            </div>
            {domains.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                No excluded domains configured. Internal chrome:// and incognito tabs are always excluded.
              </div>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {domains.map((d) => (
                  <span key={d} className="badge badge-neutral" style={{ gap: 6 }}>
                    <span>{d}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveDomain(d)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-muted)",
                        padding: 0,
                        fontSize: 13,
                        lineHeight: 1,
                      }}
                      title="Remove domain"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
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
              {isSaving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 11,
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.5px",
  color: "var(--text-secondary)",
  marginBottom: 6,
};
