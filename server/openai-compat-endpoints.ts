import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { InstanceConfig, InstanceConfigMap } from "./contracts.ts";
import { customHeadersPatchSchema, decodeCustomHeaders, stripSensitiveCustomHeaders, summarizeCustomHeaders } from "./drivers/openai-compat-headers.ts";
import { isOllamaServer, OLLAMA_PLACEHOLDER_KEY, probeOllama } from "./drivers/ollama.ts";
import { normalizeOpenAiCompatBaseUrl } from "../shared/ai-provider-presets.ts";
import { isChatCapableModel, isOpenAIChatModelId, normalizeGeminiChatModelId, rankChatModels } from "../shared/model-filter.ts";

export { summarizeCustomHeaders };

export const ADDED_ENDPOINT_PREFIX = "openai-compat-";

/** Origin and path only. The driver appends /models and /chat/completions, and fetch refuses URLs with credentials. */
export function endpointBaseUrl(raw: string): string | null {
  const normalized = normalizeOpenAiCompatBaseUrl(raw);
  let url: URL;
  try { url = new URL(normalized); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/** What the instance list shows: never userinfo, query or fragment, even from a hand-edited config.json. */
export function endpointDisplayUrl(config: unknown): string | undefined {
  const raw = (config as { url?: unknown } | undefined)?.url;
  if (typeof raw !== "string") return undefined;
  try {
    const url = new URL(normalizeOpenAiCompatBaseUrl(raw));
    return url.protocol === "https:" || url.protocol === "http:" ? `${url.origin}${url.pathname}`.replace(/\/+$/, "") : undefined;
  } catch {
    return undefined;
  }
}

export const addEndpointSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  url: z.string().max(512),
  key: z.string().trim().min(1).max(4096),
  model: z.string().trim().min(1).max(200).optional(),
  models: z.array(z.string().trim().min(1).max(200)).max(64).optional(),
  catalog: z.enum(["lmstudio", "ollama"]).optional(),
  local: z.boolean().optional(),
  customHeaders: customHeadersPatchSchema.optional(),
}).strict();

export type AddEndpoint = z.infer<typeof addEndpointSchema>;

export function isAddedEndpoint(instanceId: string, entry: InstanceConfig | undefined): boolean {
  return entry?.driver === "openai-compat" && instanceId.startsWith(ADDED_ENDPOINT_PREFIX);
}

/** Ollama and LM Studio are added once per address: a second entry only shows the same engine twice. Returns why, or null. */
export function localServerAlreadyAdded(instances: InstanceConfigMap, rawUrl: string): string | null {
  const url = endpointBaseUrl(rawUrl);
  const existing = url ? Object.entries(instances).find(([instanceId, entry]) => isAddedEndpoint(instanceId, entry) && endpointDisplayUrl(entry.config) === url) : undefined;
  return existing ? `"${existing[1].displayName ?? existing[0]}" at ${url} is already an engine (${existing[0]}). Use that one; do not add it again.` : null;
}

export function addEndpoint(instances: InstanceConfigMap, body: AddEndpoint): { instanceId: string } | { error: string } {
  const url = endpointBaseUrl(body.url);
  if (!url) return { error: "Enter an http or https base URL without a user name, password or query string." };
  if (/^https?:\/\//i.test(body.key)) return { error: "That API key looks like a URL. Paste the secret key itself, not a web address." };
  const instanceId = `${ADDED_ENDPOINT_PREFIX}${randomUUID()}`;
  const models = [...new Set(body.models ?? [])];
  const customHeaders = body.customHeaders !== undefined ? decodeCustomHeaders(body.customHeaders) : undefined;
  instances[instanceId] = {
    driver: "openai-compat", displayName: body.displayName, access: "api",
    config: { key: body.key, url, ...(body.model ? { model: body.model } : {}), ...(models.length ? { managedModels: models } : {}), ...(body.catalog ? { catalog: body.catalog } : {}), ...(body.local === true ? { local: true } : {}), ...(customHeaders ? { customHeaders } : {}) },
  };
  return { instanceId };
}

/** A new base URL and, optionally, a new key for an added server, in place: its id, models and bots stay. A saved key is
 * only sent on to the origin (scheme, host and port) it was entered for, so a move to another origin, or from https to
 * http, needs the key again. Ollama's placeholder key is no secret and moves with it. */
export function changeEndpointAddress(
  instances: InstanceConfigMap, instanceId: string, change: { url?: string; apiKey?: string },
): { addressChanged: boolean } | { error: string; status: 400 | 409 } {
  const entry = instances[instanceId];
  const config = (entry.config ?? {}) as Record<string, unknown>;
  const saved = typeof config.url === "string" ? endpointBaseUrl(config.url) : null;
  const url = change.url === undefined ? saved : endpointBaseUrl(change.url);
  if (!url) return { status: 400, error: "Enter an http or https base URL without a user name, password or query string." };
  if (change.apiKey !== undefined && /^https?:\/\//i.test(change.apiKey)) {
    return { status: 400, error: "That API key looks like a URL. Paste the secret key itself, not a web address." };
  }
  const originChanged = !saved || new URL(url).origin !== new URL(saved).origin;
  if (change.apiKey === undefined && config.key !== OLLAMA_PLACEHOLDER_KEY && originChanged) {
    return { status: 400, error: "Enter the API key again: a saved key is only sent to the server it was entered for." };
  }
  if (config.catalog && url !== saved) {
    const others = Object.fromEntries(Object.entries(instances).filter(([id]) => id !== instanceId));
    const duplicate = localServerAlreadyAdded(others, url);
    if (duplicate) return { status: 409, error: duplicate };
  }
  const { customHeaders: priorHeaders, ...restConfig } = config;
  const nextHeaders = originChanged && priorHeaders !== undefined ? stripSensitiveCustomHeaders(priorHeaders) : priorHeaders;
  entry.config = { ...restConfig, url, ...(change.apiKey !== undefined ? { key: change.apiKey } : {}), ...(nextHeaders !== undefined ? { customHeaders: nextHeaders } : {}) };
  return { addressChanged: url !== saved };
}

/** Whether the server at `url` lists its models with `key`: Ollama's own list for an Ollama server, else /models. */
export async function endpointModelsReadable(config: { url: string; key: string; catalog?: unknown }, timeoutMs = 8_000): Promise<boolean> {
  if (isOllamaServer(config)) return ["ready", "no-models"].includes((await probeOllama(config.url, { key: config.key, timeoutMs })).state);
  try {
    const response = await fetch(`${config.url}/models`, {
      headers: { authorization: `Bearer ${config.key}` }, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return false;
    const body = await response.json() as { data?: unknown } | unknown[];
    return Array.isArray(body) || Array.isArray((body as { data?: unknown }).data);
  } catch {
    return false;
  }
}

export const previewEndpointModelsSchema = z.object({
  url: z.string().max(512),
  key: z.string().trim().max(4096).optional().default(""),
  catalog: z.enum(["lmstudio", "ollama"]).optional(),
}).strict();

export interface PreviewModelOption {
  id: string;
  label: string;
}

/** Fetches live model IDs from an OpenAI-compatible (or Ollama) endpoint without saving it. */
export async function fetchEndpointModels(
  config: { url: string; key: string; catalog?: "lmstudio" | "ollama" },
  timeoutMs = 8_000,
): Promise<{ ok: true; models: PreviewModelOption[] } | { ok: false; error: string }> {
  if (isOllamaServer(config)) {
    const status = await probeOllama(config.url, { key: config.key || OLLAMA_PLACEHOLDER_KEY, timeoutMs });
    if (status.state === "ready" || status.state === "no-models") {
      const chatModels = status.models
        .filter((m) => isChatCapableModel(m.name))
        .map((m) => ({ id: m.name, label: m.name }));
      return { ok: true, models: rankChatModels(chatModels) };
    }
    return { ok: false, error: "Could not reach Ollama at that address. Make sure Ollama is running." };
  }
  let host = "";
  try { host = new URL(config.url).hostname.toLowerCase(); } catch { host = ""; }
  const headers: Record<string, string> = {};
  if (config.key) headers.authorization = `Bearer ${config.key}`;
  if (host === "api.anthropic.com") {
    if (config.key) headers["x-api-key"] = config.key;
    headers["anthropic-version"] = "2023-06-01";
  }
  try {
    const response = await fetch(`${config.url}/models`, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        return { ok: false, error: "API key was rejected by the provider. Double-check your key and try again." };
      }
      if (response.status === 404) {
        return { ok: false, error: "This provider doesn't expose a model list — enter a model ID manually." };
      }
      return { ok: false, error: `Provider returned HTTP ${response.status} while listing models.` };
    }
    const body = await response.json() as { data?: unknown } | unknown[];
    const rows = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
    const seen = new Set<string>();
    const models: PreviewModelOption[] = [];
    for (const item of rows) {
      if (!item || typeof item !== "object") continue;
      const row = item as { id?: unknown; name?: unknown; display_name?: unknown; type?: unknown; architecture?: unknown; task?: unknown; deprecated?: unknown; status?: unknown; active?: unknown; archived?: unknown; sunset?: unknown; deprecation_date?: unknown };
      if (typeof row.id !== "string" || !row.id.trim()) continue;
      let id = row.id.trim();
      if (host === "generativelanguage.googleapis.com") {
        const normalized = normalizeGeminiChatModelId(id);
        if (!normalized) continue;
        id = normalized;
      }
      if (host === "api.openai.com" && !isOpenAIChatModelId(id)) {
        continue;
      }
      if (!isChatCapableModel(id, row)) {
        continue;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      const label = typeof row.display_name === "string" && row.display_name.trim()
        ? row.display_name.trim()
        : typeof row.name === "string" && row.name.trim()
          ? row.name.trim()
          : id;
      models.push({ id, label });
    }
    return { ok: true, models: rankChatModels(models) };
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      ok: false,
      error: isTimeout
        ? "Timed out waiting for the provider's model list."
        : "Could not reach the provider. Check the URL and your connection.",
    };
  }
}

export function openAiCompatSummaryFields(entry: InstanceConfig | undefined): Record<string, unknown> {
  if (!entry || entry.driver !== "openai-compat") return {};
  const config = entry.config as { replyWaitMinutes?: unknown; customHeaders?: unknown } | undefined;
  const replyWaitMinutes = typeof config?.replyWaitMinutes === "number" ? config.replyWaitMinutes : undefined;
  const customHeaders = config?.customHeaders !== undefined ? summarizeCustomHeaders(config.customHeaders) : undefined;
  return {
    ...(replyWaitMinutes !== undefined ? { replyWaitMinutes } : {}),
    ...(customHeaders ? { customHeaders } : {}),
  };
}

const PLACEHOLDER_KEY_RE = /^(?:ollama|lm-studio|lmstudio|none|not-needed|placeholder|dummy|local)$/i;

/** Safe trailing-4-character suffix to distinguish multiple API keys for the same provider without exposing the secret. */
export function maskApiKeyHint(key: unknown): string | undefined {
  if (typeof key !== "string") return undefined;
  const trimmed = key.trim();
  if (trimmed.length < 6 || trimmed === OLLAMA_PLACEHOLDER_KEY || PLACEHOLDER_KEY_RE.test(trimmed)) return undefined;
  return `…${trimmed.slice(-4)}`;
}

export function withEndpointUrls(described: unknown, configs: InstanceConfigMap): unknown {
  if (!Array.isArray(described)) return described;
  return described.map((instance: { instanceId?: string }) => {
    const entry = instance.instanceId ? configs[instance.instanceId] : undefined;
    if (!entry) return instance;
    const compat = openAiCompatSummaryFields(entry);
    if (!isAddedEndpoint(instance.instanceId!, entry)) {
      return Object.keys(compat).length ? { ...instance, ...compat } : instance;
    }
    const url = endpointDisplayUrl(entry.config);
    const managedModels = (entry.config as { managedModels?: unknown } | undefined)?.managedModels;
    const rawKey = (entry.config as { key?: unknown } | undefined)?.key;
    const placeholderKey = rawKey === OLLAMA_PLACEHOLDER_KEY;
    const keyHint = placeholderKey ? undefined : maskApiKeyHint(rawKey);
    return { ...instance, ...compat, ...(url ? { url } : {}), ...(Array.isArray(managedModels) ? { managedModels } : {}), ...(placeholderKey ? { placeholderKey } : {}), ...(keyHint ? { keyHint } : {}) };
  });
}
