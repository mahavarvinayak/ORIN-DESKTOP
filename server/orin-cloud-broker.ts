// Client for the ORIN Cloud Broker (Cloudflare Worker).
// Handles remote Ed25519 + KV license verification and authenticated Composio Email OAuth
// without shipping COMPOSIO_API_KEY inside the desktop executable.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { hardwareId, orinHome } from "./hardware-id.ts";
import { ORIN_LICENSE_FILE } from "./orin-license.ts";

declare const __ORIN_CLOUD_BROKER_URL__: string | undefined;

const BROKER_TIMEOUT_MS = 10_000;

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0:0:0:0:0:0:0:1" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

export function orinCloudBrokerUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env.ORIN_CLOUD_BROKER_URL?.trim();
  const fromBuild = typeof __ORIN_CLOUD_BROKER_URL__ === "string" ? __ORIN_CLOUD_BROKER_URL__.trim() : "";
  const raw = fromEnv || fromBuild;
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.protocol === "http:" && !isLoopbackHostname(parsed.hostname)) return null;
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export async function readActiveOrinLicenseKey(home: string = orinHome()): Promise<string | null> {
  try {
    const raw = (await readFile(join(home, ORIN_LICENSE_FILE), "utf8")).trim();
    return raw.startsWith("ORIN1.") ? raw : null;
  } catch {
    return null;
  }
}

async function currentHardwareId(): Promise<string | null> {
  try {
    return (await hardwareId(orinHome())).trim().toUpperCase() || null;
  } catch {
    return null;
  }
}

async function brokerHeaders(licenseKey?: string, includeJson = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (includeJson) headers["content-type"] = "application/json";
  if (licenseKey) headers["x-orin-license"] = licenseKey;
  const hwId = await currentHardwareId();
  if (hwId) headers["x-orin-hardware-id"] = hwId;
  return headers;
}

export async function verifyLicenseWithCloudBroker(
  licenseKey: string,
): Promise<{ ok: true; offline?: boolean } | { ok: false; error: string }> {
  const baseUrl = orinCloudBrokerUrl();
  if (!baseUrl) return { ok: true, offline: true };
  try {
    const hwId = await currentHardwareId();
    const res = await fetch(`${baseUrl}/license/verify`, {
      method: "POST",
      headers: await brokerHeaders(undefined, true),
      body: JSON.stringify({
        licenseKey: licenseKey.trim(),
        ...(hwId ? { hardwareId: hwId } : {}),
      }),
      signal: AbortSignal.timeout(4_500),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (res.status === 400 || res.status === 401 || res.status === 403 || body?.ok === false) {
      return { ok: false, error: body?.error ?? "This ORIN license is not valid or has been revoked." };
    }
    if (!res.ok) {
      // Transient 5xx from the broker: do not falsely claim online verification succeeded.
      return { ok: true, offline: true };
    }
    return { ok: true };
  } catch {
    // Offline-first fallback: local Ed25519 signature already verified.
    return { ok: true, offline: true };
  }
}

export interface BrokerConnectedAccount {
  id: string;
  status: string;
  alias?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u;
const OPAQUE_ID_RE = /^(?:[0-9a-f]{8}-[0-9a-f-]{27}|ca_[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{20,})$/u;
const LABEL_KEYS = ["email", "member_email", "memberEmail", "accountEmail", "account_email", "userEmail", "user_email", "alias", "username", "displayName", "display_name", "name"] as const;
const NESTED_KEYS = ["state", "val", "data", "connectionParams", "connection_params", "metadata", "user", "account", "profile"] as const;

/** Extracts the best human-readable label (preferring an email address) from a connected-account payload. */
export function extractConnectedAccountLabel(item: Record<string, unknown>): string {
  const queue: Array<{ obj: Record<string, unknown>; depth: number }> = [{ obj: item, depth: 0 }];
  const seen = new Set<object>();
  let fallback = "";
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current.obj) || current.depth > 3) continue;
    seen.add(current.obj);
    for (const key of LABEL_KEYS) {
      const raw = current.obj[key];
      if (typeof raw !== "string") continue;
      const val = raw.trim();
      if (!val || OPAQUE_ID_RE.test(val)) continue;
      if (EMAIL_RE.test(val)) return val;
      if (!fallback && val.length <= 80 && !/^(?:active|initiated|initializing|pending|gmail|outlook|composio|default)$/iu.test(val)) {
        fallback = val;
      }
    }
    for (const key of NESTED_KEYS) {
      const child = current.obj[key];
      if (child && typeof child === "object" && !Array.isArray(child)) {
        queue.push({ obj: child as Record<string, unknown>, depth: current.depth + 1 });
      }
    }
  }
  return fallback;
}

export type BrokerServicesMap = Record<string, {
  connected: boolean;
  pending: boolean;
  status: string;
  accounts: BrokerConnectedAccount[];
}>;

export async function listConnectedEmailViaCloudBroker(
  licenseKey?: string | null,
): Promise<{ configured: boolean; services: BrokerServicesMap; error?: string }> {
  const baseUrl = orinCloudBrokerUrl();
  if (!baseUrl) return { configured: false, services: {} };
  const key = licenseKey?.trim() || (await readActiveOrinLicenseKey());
  if (!key) return { configured: true, services: {} };
  try {
    const res = await fetch(`${baseUrl}/composio/connected`, {
      method: "GET",
      headers: await brokerHeaders(key, false),
      signal: AbortSignal.timeout(BROKER_TIMEOUT_MS),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
      return { configured: true, services: {}, error: errBody?.error ?? `Cloud broker returned HTTP ${res.status}.` };
    }
    const body = (await res.json().catch(() => null)) as {
      items?: Array<Record<string, unknown> & {
        id?: string;
        status?: string;
        toolkit?: { slug?: string } | string;
        appName?: string;
        alias?: string;
        email?: string;
      }>;
      pendingItems?: Array<Record<string, unknown> & {
        id?: string;
        status?: string;
        toolkit?: { slug?: string } | string;
        appName?: string;
      }>;
    } | null;
    const services: BrokerServicesMap = {};
    for (const item of body?.items ?? []) {
      const slug = (
        typeof item.toolkit === "string"
          ? item.toolkit
          : item.toolkit?.slug ?? item.appName ?? ""
      ).toLowerCase();
      if (!slug) continue;
      const status = String(item.status ?? "ACTIVE").toUpperCase();
      if (status !== "ACTIVE") continue;
      const label = (typeof item.email === "string" && EMAIL_RE.test(item.email.trim()) ? item.email.trim() : "") || extractConnectedAccountLabel(item);
      const entry = services[slug] ?? { connected: false, pending: false, status: "not_connected", accounts: [] };
      entry.accounts.push({
        id: String(item.id ?? slug),
        status: "ACTIVE",
        ...(label ? { alias: label } : {}),
      });
      entry.connected = true;
      entry.pending = false;
      entry.status = "ACTIVE";
      services[slug] = entry;
    }
    for (const item of body?.pendingItems ?? []) {
      const slug = (
        typeof item.toolkit === "string"
          ? item.toolkit
          : item.toolkit?.slug ?? item.appName ?? ""
      ).toLowerCase();
      if (!slug || services[slug]?.connected) continue;
      const status = String(item.status ?? "PENDING").toUpperCase();
      services[slug] = { connected: false, pending: true, status, accounts: [] };
    }
    return { configured: true, services };
  } catch (err) {
    return { configured: true, services: {}, error: err instanceof Error ? err.message : "Could not reach ORIN Cloud Broker." };
  }
}

export async function authorizeEmailViaCloudBroker(
  slug: string,
  licenseKey?: string | null,
  alias?: string,
): Promise<{ url?: string; redirectUrl?: string; error?: string; status: number }> {
  const baseUrl = orinCloudBrokerUrl();
  if (!baseUrl) return { status: 503, error: "ORIN Cloud Broker URL is not configured." };
  const key = licenseKey?.trim() || (await readActiveOrinLicenseKey());
  if (!key) return { status: 403, error: "Activate your ORIN license before connecting OAuth email." };
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/composio/authorize`, {
      method: "POST",
      headers: await brokerHeaders(key, true),
      body: JSON.stringify({
        toolkit: slug.trim().toLowerCase(),
        ...(alias?.trim() ? { alias: alias.trim() } : {}),
      }),
      signal: AbortSignal.timeout(BROKER_TIMEOUT_MS),
    });
  } catch {
    return { status: 503, error: "Could not reach ORIN Cloud Broker. Check your internet connection." };
  }
  const body = (await res.json().catch(() => null)) as {
    redirect_url?: string;
    redirectUrl?: string;
    url?: string;
    error?: string;
    message?: string;
  } | null;
  if (!res.ok) {
    return {
      status: res.status,
      error: body?.error ?? body?.message ?? `Cloud broker returned HTTP ${res.status}.`,
    };
  }
  const authUrl = body?.redirect_url ?? body?.redirectUrl ?? body?.url;
  if (!authUrl) {
    return { status: 502, error: "Cloud broker did not return an OAuth sign-in URL." };
  }
  return { status: 200, url: authUrl, redirectUrl: authUrl };
}

export async function removeEmailViaCloudBroker(
  slug: string,
  accountId?: string,
  licenseKey?: string | null,
): Promise<{ status: number; removed: string[]; error?: string }> {
  const baseUrl = orinCloudBrokerUrl();
  if (!baseUrl) return { status: 503, removed: [], error: "ORIN Cloud Broker URL is not configured." };
  const key = licenseKey?.trim() || (await readActiveOrinLicenseKey());
  if (!key) return { status: 403, removed: [], error: "Activate your ORIN license before managing OAuth email." };
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/composio/disconnect`, {
      method: "POST",
      headers: await brokerHeaders(key, true),
      body: JSON.stringify({
        toolkit: slug.trim().toLowerCase(),
        ...(accountId?.trim() ? { accountId: accountId.trim() } : {}),
      }),
      signal: AbortSignal.timeout(BROKER_TIMEOUT_MS),
    });
  } catch {
    return { status: 503, removed: [], error: "Could not reach ORIN Cloud Broker. Check your internet connection." };
  }
  const body = (await res.json().catch(() => null)) as { removed?: string[]; error?: string } | null;
  if (!res.ok) {
    return { status: res.status, removed: [], error: body?.error ?? `Cloud broker returned HTTP ${res.status}.` };
  }
  return { status: 200, removed: Array.isArray(body?.removed) ? body.removed : [] };
}

export interface BrokerExecuteResult {
  status: number;
  ok: boolean;
  resultType?: string;
  data?: unknown;
  error?: string;
  logId?: string;
}

const BROKER_EXECUTE_TIMEOUT_MS = 30_000;

export async function executeEmailToolViaCloudBroker(
  toolSlug: string,
  args: Record<string, unknown>,
  opts?: { account?: string; licenseKey?: string | null },
): Promise<BrokerExecuteResult> {
  const baseUrl = orinCloudBrokerUrl();
  if (!baseUrl) return { status: 503, ok: false, error: "ORIN Cloud Broker URL is not configured." };
  const key = opts?.licenseKey?.trim() || (await readActiveOrinLicenseKey());
  if (!key) return { status: 403, ok: false, error: "Activate your ORIN license before sending OAuth email." };
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/composio/execute`, {
      method: "POST",
      headers: await brokerHeaders(key, true),
      body: JSON.stringify({
        toolSlug: toolSlug.trim(),
        arguments: args,
        ...(opts?.account?.trim() ? { account: opts.account.trim() } : {}),
      }),
      signal: AbortSignal.timeout(BROKER_EXECUTE_TIMEOUT_MS),
    });
  } catch {
    return { status: 503, ok: false, error: "Could not reach ORIN Cloud Broker." };
  }
  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result_type?: string;
    data?: unknown;
    error?: unknown;
    message?: string;
    log_id?: string;
  } | null;
  const errText =
    typeof body?.error === "string" && body.error.trim()
      ? body.error.trim()
      : typeof body?.message === "string" && body.message.trim()
        ? body.message.trim()
        : undefined;
  const resultType = typeof body?.result_type === "string" ? body.result_type : undefined;
  const logId = typeof body?.log_id === "string" ? body.log_id : undefined;
  if (!res.ok) {
    return {
      status: res.status,
      ok: false,
      ...(resultType ? { resultType } : {}),
      error: errText ?? `Cloud broker returned HTTP ${res.status}.`,
      ...(logId ? { logId } : {}),
    };
  }
  const ok = body?.ok === true && resultType === "completed" && !errText;
  return {
    status: res.status,
    ok,
    ...(resultType ? { resultType } : {}),
    ...(body && "data" in body ? { data: body.data } : {}),
    ...(errText ? { error: errText } : {}),
    ...(logId ? { logId } : {}),
  };
}

/** Converts a cloud-broker /composio/execute result into a JSON-RPC RelayReply matching createComposioSender's contract. */
export function cloudBrokerEmailRelayReply(
  id: unknown,
  result: BrokerExecuteResult,
): { status: number; bytes: Uint8Array; contentType: string } {
  const encode = (body: unknown) => new TextEncoder().encode(JSON.stringify(body));
  if (result.status >= 500) {
    return {
      status: result.status,
      bytes: encode({ jsonrpc: "2.0", id, error: { code: -32000, message: result.error ?? `Cloud broker returned HTTP ${result.status}.` } }),
      contentType: "application/json",
    };
  }
  if (result.ok) {
    return {
      status: 200,
      bytes: encode({ jsonrpc: "2.0", id, result: result.data ?? null }),
      contentType: "application/json",
    };
  }
  if (result.status >= 400 || result.error || result.resultType === "failed") {
    return {
      status: 200,
      bytes: encode({
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: result.error ?? `Email send failed (${result.resultType ?? `HTTP ${result.status}`}).` },
      }),
      contentType: "application/json",
    };
  }
  return {
    status: 502,
    bytes: encode({
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: `Ambiguous email send result (${result.resultType ?? "unknown"}).${result.logId ? ` (log ${result.logId})` : ""}` },
    }),
    contentType: "application/json",
  };
}
