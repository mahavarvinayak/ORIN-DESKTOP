export type AiProviderCategory = "popular" | "fast" | "asia" | "local";

export interface AiProviderTemplateField {
  token: string;
  label: string;
  placeholder: string;
  hint?: string;
}

export interface AiProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  categories: readonly AiProviderCategory[];
  keyPlaceholder: string;
  defaultModel?: string;
  catalog?: "ollama" | "lmstudio";
  local?: boolean;
  optionalKey?: boolean;
  placeholderKey?: string;
  note?: string;
  templateField?: AiProviderTemplateField;
}

export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    categories: ["popular"],
    keyPlaceholder: "sk-...",
    defaultModel: "gpt-6-luna",
    note: "GPT models direct from OpenAI.",
  },
  {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    categories: ["popular", "fast"],
    keyPlaceholder: "AIza...",
    note: "Paste a Google AI Studio API key.",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    categories: ["popular"],
    keyPlaceholder: "sk-or-v1-...",
    note: "One key for 300+ models from every major lab.",
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    baseUrl: "https://api.anthropic.com/v1/",
    categories: ["popular"],
    keyPlaceholder: "sk-ant-...",
    note: "Claude via Anthropic's OpenAI-compatible API.",
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    categories: ["popular", "fast"],
    keyPlaceholder: "nvapi-...",
    note: "Hosted NIM models with live catalog lookup.",
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    categories: ["popular", "fast"],
    keyPlaceholder: "gsk_...",
    defaultModel: "llama-3.3-70b-versatile",
    note: "Ultra-fast inference on open-weight models.",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    categories: ["popular", "asia"],
    keyPlaceholder: "sk-...",
    defaultModel: "deepseek-flash",
    note: "Low-cost reasoning and chat models.",
  },
  {
    id: "mistral",
    label: "Mistral AI",
    baseUrl: "https://api.mistral.ai/v1",
    categories: ["popular"],
    keyPlaceholder: "Your Mistral API key",
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    baseUrl: "https://api.x.ai/v1",
    categories: ["popular"],
    keyPlaceholder: "xai-...",
  },
  {
    id: "perplexity",
    label: "Perplexity",
    baseUrl: "https://api.perplexity.ai",
    categories: ["popular"],
    keyPlaceholder: "pplx-...",
    defaultModel: "sonar",
    note: "Search-grounded Sonar models.",
  },
  {
    id: "meta",
    label: "Meta Model API",
    baseUrl: "https://api.meta.ai/v1",
    categories: ["popular"],
    keyPlaceholder: "Your Meta API key",
    defaultModel: "muse-spark-1.3",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    categories: ["fast"],
    keyPlaceholder: "csk-...",
    note: "High-speed wafer-scale inference.",
  },
  {
    id: "together",
    label: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    categories: ["fast"],
    keyPlaceholder: "Your Together API key",
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    categories: ["fast"],
    keyPlaceholder: "fw_...",
  },
  {
    id: "sambanova",
    label: "SambaNova",
    baseUrl: "https://api.sambanova.ai/v1",
    categories: ["fast"],
    keyPlaceholder: "Your SambaNova API key",
  },
  {
    id: "deepinfra",
    label: "DeepInfra",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    categories: ["fast"],
    keyPlaceholder: "Your DeepInfra token",
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    baseUrl: "https://router.huggingface.co/v1",
    categories: ["fast"],
    keyPlaceholder: "hf_...",
    note: "Hugging Face Inference Providers router.",
  },
  {
    id: "cohere",
    label: "Cohere",
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    categories: ["popular"],
    keyPlaceholder: "Your Cohere API key",
  },
  {
    id: "sarvam",
    label: "Sarvam AI",
    baseUrl: "https://api.sarvam.ai/v2",
    categories: ["popular", "asia"],
    keyPlaceholder: "Your Sarvam API key",
    defaultModel: "sarvam-105b",
    note: "Sarvam v2 API with Indian language and open-weight models.",
  },
  {
    id: "moonshot",
    label: "Moonshot (Kimi)",
    baseUrl: "https://api.moonshot.ai/v1",
    categories: ["asia"],
    keyPlaceholder: "sk-...",
  },
  {
    id: "zai",
    label: "Z.AI (GLM)",
    baseUrl: "https://api.z.ai/api/paas/v4",
    categories: ["asia"],
    keyPlaceholder: "Your Z.AI API key",
  },
  {
    id: "minimax",
    label: "MiniMax",
    baseUrl: "https://api.minimax.io/v1",
    categories: ["asia"],
    keyPlaceholder: "Your MiniMax API key",
    defaultModel: "minimax-m2.1",
    note: "If model lookup isn't returned, keep or type your model ID.",
  },
  {
    id: "qwen-intl",
    label: "Alibaba Qwen",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    categories: ["asia"],
    keyPlaceholder: "sk-...",
    note: "DashScope international compatible endpoint.",
  },
  {
    id: "qwen-workspace",
    label: "Qwen (Workspace)",
    baseUrl: "https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    categories: ["asia"],
    keyPlaceholder: "sk-...",
    defaultModel: "qwen4-max",
    templateField: {
      token: "{WorkspaceId}",
      label: "Workspace ID",
      placeholder: "e.g. llm-abc123",
      hint: "Singapore region Model Studio workspace ID.",
    },
  },
  {
    id: "stepfun",
    label: "StepFun",
    baseUrl: "https://api.stepfun.ai/v1",
    categories: ["asia"],
    keyPlaceholder: "Your StepFun API key",
    defaultModel: "step-5",
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    baseUrl: "https://api.siliconflow.com/v1",
    categories: ["asia", "fast"],
    keyPlaceholder: "sk-...",
  },
  {
    id: "novita",
    label: "Novita AI",
    baseUrl: "https://api.novita.ai/openai/v1",
    categories: ["asia", "fast"],
    keyPlaceholder: "Your Novita API key",
  },
  {
    id: "hyperbolic",
    label: "Hyperbolic",
    baseUrl: "https://api.hyperbolic.xyz/v1",
    categories: ["fast"],
    keyPlaceholder: "Your Hyperbolic API key",
  },
  {
    id: "nebius",
    label: "Nebius Token Factory",
    baseUrl: "https://api.tokenfactory.nebius.com/v1",
    categories: ["fast"],
    keyPlaceholder: "Your Nebius API key",
  },
  {
    id: "baseten",
    label: "Baseten",
    baseUrl: "https://inference.baseten.co/v1",
    categories: ["fast"],
    keyPlaceholder: "Your Baseten API key",
    defaultModel: "zai-org/GLM-5.3",
  },
  {
    id: "chutes",
    label: "Chutes AI",
    baseUrl: "https://llm.chutes.ai/v1",
    categories: ["fast"],
    keyPlaceholder: "cpk_...",
  },
  {
    id: "cloudflare",
    label: "Cloudflare Workers AI",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1",
    categories: ["fast"],
    keyPlaceholder: "Your Cloudflare API token",
    templateField: {
      token: "ACCOUNT_ID",
      label: "Cloudflare Account ID",
      placeholder: "32-character account ID",
      hint: "Found on the right sidebar of your Cloudflare dashboard.",
    },
  },
  {
    id: "ollama-cloud",
    label: "Ollama Cloud",
    baseUrl: "https://ollama.com/v1",
    categories: ["fast"],
    keyPlaceholder: "Your Ollama API key",
  },
  {
    id: "vercel",
    label: "Vercel AI Gateway",
    baseUrl: "https://ai-gateway.vercel.sh/v1",
    categories: ["fast"],
    keyPlaceholder: "Your Vercel AI Gateway key",
  },
  {
    id: "ollama",
    label: "Ollama (Local)",
    baseUrl: "http://127.0.0.1:11434/v1",
    categories: ["local"],
    keyPlaceholder: "Optional (leave blank for local)",
    catalog: "ollama",
    local: true,
    optionalKey: true,
    placeholderKey: "ollama",
    note: "Runs locally on your PC — no API key needed.",
  },
  {
    id: "lmstudio",
    label: "LM Studio (Local)",
    baseUrl: "http://127.0.0.1:1234/v1",
    categories: ["local"],
    keyPlaceholder: "Optional (leave blank for local)",
    catalog: "lmstudio",
    local: true,
    optionalKey: true,
    placeholderKey: "lm-studio",
    note: "Start the Local Server in LM Studio first.",
  },
  {
    id: "custom",
    label: "Custom API",
    baseUrl: "",
    categories: [],
    keyPlaceholder: "Your API key",
    note: "Paste any OpenAI-compatible URL. Trailing /chat/completions is trimmed automatically.",
  },
] as const;

const TRAILING_ENDPOINT_RE = /\/(?:chat\/completions|completions|responses|models)$/i;

/** Trims accidental endpoint suffixes like /chat/completions and trailing slashes while preserving query/hash/userinfo so strict URL validators still reject them. */
export function normalizeOpenAiCompatBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return trimmed;
    if (parsed.username || parsed.password) return trimmed;
    let pathname = parsed.pathname.replace(/\/+$/, "");
    let prev = "";
    while (pathname && pathname !== prev) {
      prev = pathname;
      pathname = pathname.replace(TRAILING_ENDPOINT_RE, "").replace(/\/+$/, "");
    }
    const cleanPath = pathname === "/" ? "" : pathname;
    return `${parsed.origin}${cleanPath}${parsed.search}${parsed.hash}`;
  } catch {
    return trimmed.replace(/\/+$/, "").replace(TRAILING_ENDPOINT_RE, "").replace(/\/+$/, "");
  }
}

export function resolvePresetBaseUrl(preset: AiProviderPreset, templateValue?: string): string {
  if (!preset.baseUrl) return "";
  let url = preset.baseUrl;
  if (preset.templateField) {
    const value = (templateValue ?? "").trim();
    if (!value) return "";
    url = url.replace(preset.templateField.token, encodeURIComponent(value));
  }
  return normalizeOpenAiCompatBaseUrl(url);
}

/** Drivers kept registered for legacy config compatibility but hidden from UI pickers and listings. */
export const HIDDEN_DISABLED_DRIVERS: ReadonlySet<string> = new Set([
  "freebuff",
  "grokAgent",
  "grokBuild",
]);

export function isHiddenDisabledDriver(driverKind: string | undefined | null): boolean {
  return typeof driverKind === "string" && HIDDEN_DISABLED_DRIVERS.has(driverKind);
}

/** Niche developer CLI / specialized drivers tucked behind "More developer tools" unless already configured/ready. */
export const NICHE_DEV_DRIVER_KINDS: ReadonlySet<string> = new Set([
  "ompAgent",
  "qoderAgent",
  "kiroAgent",
  "commandCodeAgent",
  "devinAgent",
  "droidAgent",
  "hermesAgent",
  "clineAgent",
  "greenference",
  "modelgo",
]);

export function isNicheDevDriver(
  driverOrInstance: string | { driverKind?: string } | undefined | null,
): boolean {
  if (!driverOrInstance) return false;
  const kind = typeof driverOrInstance === "string" ? driverOrInstance : driverOrInstance.driverKind;
  return typeof kind === "string" && NICHE_DEV_DRIVER_KINDS.has(kind);
}
