import { useState, useEffect } from "react";
import { normalizeDomainPattern } from "../shared/capture";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  geminiApiKey: string | null;
  excludedDomains: string[];
  autoCaptureEnabled: boolean;
  onToggleAutoCapture: (enabled: boolean) => Promise<void>;
  onSaveSettings: (
    apiKey: string | null,
    excludedDomains: string[],
  ) => Promise<void>;
}

export function SettingsModal({
  isOpen,
  onClose,
  geminiApiKey,
  excludedDomains,
  autoCaptureEnabled,
  onToggleAutoCapture,
  onSaveSettings,
}: SettingsModalProps) {
  const [apiKeyInput, setApiKeyInput] = useState(geminiApiKey || "");
  const [domains, setDomains] = useState<string[]>(excludedDomains);
  const [newDomain, setNewDomain] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setApiKeyInput(geminiApiKey || "");
    setDomains(excludedDomains);
    setNewDomain("");
  }, [isOpen, geminiApiKey, excludedDomains]);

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
      const cleanedKey = apiKeyInput.trim() || null;
      await onSaveSettings(cleanedKey, domains);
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
          maxWidth: 520,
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
            <p style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
              Configure Gemini Intelligence, Auto-Capture, and privacy exclusions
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
          style={{ padding: 20, display: "flex", flexDirection: "column", gap: 18 }}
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
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                Automatically log visited http(s) tabs into a daily group without closing them
              </div>
            </div>
            <button
              type="button"
              className={`toggle-pill ${autoCaptureEnabled ? "active" : ""}`}
              onClick={() => onToggleAutoCapture(!autoCaptureEnabled)}
            >
              <span className={`status-dot ${autoCaptureEnabled ? "active" : ""}`} />
              {autoCaptureEnabled ? "ON" : "OFF"}
            </button>
          </div>

          {/* Gemini API Key */}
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
              Gemini API Key (Intelligence Layer)
            </label>
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="AIza..."
              style={{ fontSize: 13 }}
            />
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
              Stored locally in chrome.storage.local. Required to run Gemini queries over your knowledge base.
            </div>
          </div>

          {/* Excluded Domains */}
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
