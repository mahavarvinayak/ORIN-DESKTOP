import { useState } from "react";
import { CheckCircle2, KeyRound, Loader2, Plus, Sparkles } from "lucide-react";

import { cn } from "@/lib/cn";
import { serverFetch } from "@/lib/relay-server";
import { useStoreActions } from "@/state/store-select";

const UNIVERSAL_PRESETS = [
  { id: "openai", label: "OpenAI", url: "https://api.openai.com/v1", defaultModel: "gpt-4o", placeholder: "sk-..." },
  { id: "anthropic", label: "Anthropic (via OpenRouter / Proxy)", url: "https://openrouter.ai/api/v1", defaultModel: "anthropic/claude-sonnet-4", placeholder: "sk-or-v1-..." },
  { id: "gemini", label: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", defaultModel: "gemini-2.5-pro", placeholder: "AIza..." },
  { id: "openrouter", label: "OpenRouter (Any Model)", url: "https://openrouter.ai/api/v1", defaultModel: "openai/gpt-4o", placeholder: "sk-or-v1-..." },
  { id: "groq", label: "Groq", url: "https://api.groq.com/openai/v1", defaultModel: "llama-3.3-70b-versatile", placeholder: "gsk_..." },
  { id: "deepseek", label: "DeepSeek", url: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", placeholder: "sk-..." },
  { id: "mistral", label: "Mistral AI", url: "https://api.mistral.ai/v1", defaultModel: "mistral-large-latest", placeholder: "mistral-..." },
  { id: "xai", label: "xAI (Grok)", url: "https://api.x.ai/v1", defaultModel: "grok-3", placeholder: "xai-..." },
  { id: "custom", label: "Any Custom OpenAI-Compat API", url: "", defaultModel: "", placeholder: "Your API key" },
] as const;

type PresetId = (typeof UNIVERSAL_PRESETS)[number]["id"];

export function UniversalApiConnectCard({
  compact = false,
  onConnected,
}: {
  compact?: boolean;
  onConnected?: () => void;
}) {
  const { refreshInstances } = useStoreActions();
  const [presetId, setPresetId] = useState<PresetId>("openai");
  const [displayName, setDisplayName] = useState("OpenAI");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [modelId, setModelId] = useState("gpt-4o");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const pickPreset = (id: PresetId) => {
    setPresetId(id);
    const p = UNIVERSAL_PRESETS.find((item) => item.id === id);
    if (p) {
      setDisplayName(p.id === "custom" ? "Custom API" : p.label);
      setBaseUrl(p.url);
      setModelId(p.defaultModel);
    }
    setError(null);
    setSuccess(null);
  };

  const activePreset = UNIVERSAL_PRESETS.find((p) => p.id === presetId) ?? UNIVERSAL_PRESETS[0];

  const handleConnect = async () => {
    const trimmedName = displayName.trim();
    const trimmedUrl = baseUrl.trim();
    const trimmedKey = apiKey.trim();
    const trimmedModel = modelId.trim();
    if (!trimmedName || !trimmedUrl || !trimmedKey) {
      setError("Enter provider name, Base URL, and API key.");
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const response = await serverFetch("/api/instances/openai-compat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          displayName: trimmedName,
          url: trimmedUrl,
          key: trimmedKey,
          ...(trimmedModel ? { models: [trimmedModel] } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setError(body?.error ?? `Could not connect provider (HTTP ${response.status}).`);
        return;
      }
      setApiKey("");
      setSuccess(`Connected ${trimmedName}${trimmedModel ? ` (${trimmedModel})` : ""}. You can now assign it to any agent.`);
      await refreshInstances().catch(() => {});
      onConnected?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to reach local ORIN server.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn("overflow-hidden rounded-2xl border border-hairline/60 bg-card", compact ? "p-4" : "p-5")}>
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
          <Sparkles size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[14.5px] font-semibold text-ink">
            Connect Any AI API in the World
          </h3>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-secondary">
            Plug in OpenAI, Gemini, OpenRouter, Groq, DeepSeek, Mistral, xAI, or any custom OpenAI-compatible endpoint &amp; model ID.
          </p>
        </div>
      </div>

      {/* Provider Presets */}
      <div className="mt-3.5 flex flex-wrap gap-1.5">
        {UNIVERSAL_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => pickPreset(preset.id)}
            className={cn(
              "rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
              presetId === preset.id
                ? "border-accent bg-accent/15 text-ink"
                : "border-hairline/60 bg-inset/60 text-ink-secondary hover:border-hairline hover:text-ink",
            )}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Form Fields */}
      <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="min-w-0">
          <label className="mb-1 block text-[11px] font-medium text-ink-secondary">Provider Name</label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="e.g. OpenAI, DeepSeek, Local vLLM"
            className="w-full min-w-0 rounded-lg border border-hairline bg-inset px-3 py-1.5 text-[12.5px] text-ink outline-none focus:border-accent"
          />
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-[11px] font-medium text-ink-secondary">Model ID</label>
          <input
            type="text"
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            placeholder="e.g. gpt-4o, gemini-2.5-pro, deepseek-chat"
            className="w-full min-w-0 rounded-lg border border-hairline bg-inset px-3 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-accent"
          />
        </div>
        <div className="min-w-0 sm:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-ink-secondary">Base URL (OpenAI-Compatible)</label>
          <input
            type="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.example.com/v1"
            className="w-full min-w-0 rounded-lg border border-hairline bg-inset px-3 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-accent"
          />
        </div>
        <div className="min-w-0 sm:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-ink-secondary">API Key</label>
          <div className="flex gap-2">
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={activePreset.placeholder}
              className="min-w-0 flex-1 rounded-lg border border-hairline bg-inset px-3 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-accent"
            />
            <button
              type="button"
              disabled={busy || !displayName.trim() || !baseUrl.trim() || !apiKey.trim()}
              onClick={() => void handleConnect()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-[12.5px] font-medium text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              Connect API
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="mt-2.5 flex items-center gap-1.5 text-[12px] text-danger">
          <KeyRound size={13} className="shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}
      {success && (
        <div className="mt-2.5 flex items-center gap-1.5 text-[12px] text-success">
          <CheckCircle2 size={13} className="shrink-0" />
          <span className="min-w-0 break-words">{success}</span>
        </div>
      )}
    </div>
  );
}
