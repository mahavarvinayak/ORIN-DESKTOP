import type { InstanceInfo } from "@/state/store";
import { normalizeOpenAiCompatBaseUrl } from "../../shared/ai-provider-presets";

/** A server added from Settings → API keys → Other; matches the server's ADDED_ENDPOINT_PREFIX. */
export function isAddedServer(instance: InstanceInfo): boolean {
  return instance.driverKind === "openai-compat" && instance.instanceId.startsWith("openai-compat-");
}

export function addedServers(instances: readonly InstanceInfo[]): Array<InstanceInfo & {
  url?: string; managedModels?: string[]; keyHint?: string;
  /** Its saved key is Ollama's placeholder, which the server keeps on any address. */
  placeholderKey?: boolean;
}> {
  return instances.filter(isAddedServer);
}

/** True when two OpenAI-compatible base URLs resolve to the same origin and path. */
export function sameEndpointUrl(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  try {
    const left = new URL(normalizeOpenAiCompatBaseUrl(a));
    const right = new URL(normalizeOpenAiCompatBaseUrl(b));
    return left.origin.toLowerCase() === right.origin.toLowerCase()
      && left.pathname.replace(/\/+$/, "") === right.pathname.replace(/\/+$/, "");
  } catch {
    return false;
  }
}

/** True when an endpoint URL targets localhost / loopback (local Ollama or LM Studio). */
export function isLoopbackEndpoint(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(normalizeOpenAiCompatBaseUrl(url)).hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

/** Returns a distinct label for an additional API key of the same provider (e.g. "NVIDIA NIM · Key 2"). */
export function nextKeyDisplayName(baseLabel: string, existingNames: Iterable<string>, forceNumber = false): string {
  const root = baseLabel.trim().replace(/\s*·\s*Key\s+\d+$/i, "").trim() || "API";
  const taken = new Set(Array.from(existingNames, (item) => item.trim().toLowerCase()).filter(Boolean));
  if (!forceNumber && !taken.has(root.toLowerCase())) return root;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${root} · Key ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${root} · Key ${Date.now().toString().slice(-4)}`;
}
