// Client for the ORIN Cloud Broker (Cloudflare Worker).
// Handles remote Ed25519 + KV license verification and authenticated Composio Email OAuth
// without shipping COMPOSIO_API_KEY inside the desktop executable.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { orinHome } from "./hardware-id.ts";
import { ORIN_LICENSE_FILE } from "./orin-license.ts";

declare const __ORIN_CLOUD_BROKER_URL__: string | undefined;

const BROKER_TIMEOUT_MS = 10_000;

export function orinCloudBrokerUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env.ORIN_CLOUD_BROKER_URL?.trim();
  const fromBuild = typeof __ORIN_CLOUD_BROKER_URL__ === "string" ? __ORIN_CLOUD_BROKER_URL__.trim() : "";
  const raw = fromEnv || fromBuild;
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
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

export async function verifyLicenseWithCloudBroker(
  licenseKey: string,
): Promise<{ ok: true; offline?: boolean } | { ok: false; error: string }> {
  const baseUrl = orinCloudBrokerUrl();
  if (!baseUrl) return { ok: true, offline: true };
  try {
    const res = await fetch(`${baseUrl}/license/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ licenseKey: licenseKey.trim() }),
      signal: AbortSignal.timeout(4_500),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (res.status === 403 || body?.ok === false) {
      return { ok: false, error: body?.error ?? "This ORIN license is not valid or has been revoked." };
    }
    return { ok: true };
  } catch {
    // Offline-first fallback: local Ed25519 signature already verified.
    return { ok: true, offline: true };
  }
}

export interface BrokerConnectedAccount {
  id: string;
  status?: string;
  alias?: string;
}

export type BrokerServicesMap = Record<string, {
  connected: boolean;
  pending: boolean;
  status: string;
  accounts: BrokerConnectedAccount[];
}>;

export async function listConnectedEmailViaCloudBroker(
  licenseKey?: string | null,
): Promise<{ configured: boolean; services: BrokerServicesMap }> {
  const baseUrl = orinCloudBrokerUrl();
  if (!baseUrl) return { configured: false, services: {} };
  const key = licenseKey?.trim() || (await readActiveOrinLicenseKey());
  if (!key) return { configured: true, services: {} };
  try {
    const res = await fetch(`${baseUrl}/composio/connected`, {
      method: "GET",
      headers: { "x-orin-license": key },
      signal: AbortSignal.timeout(BROKER_TIMEOUT_MS),
    });
    if (!res.ok) return { configured: true, services: {} };
    const body = (await res.json().catch(() => null)) as {
      items?: Array<{
        id?: string;
        status?: string;
        toolkit?: { slug?: string } | string;
        appName?: string;
        alias?: string;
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
      const entry = services[slug] ?? { connected: false, pending: false, status: "not_connected", accounts: [] };
      entry.accounts.push({
        id: String(item.id ?? slug),
        status,
        ...(item.alias ? { alias: item.alias } : {}),
      });
      if (status === "ACTIVE") {
        entry.connected = true;
        entry.status = "ACTIVE";
      } else if (!entry.connected && /^(INITIATED|INITIALIZING|PENDING)$/.test(status)) {
        entry.pending = true;
        entry.status = status;
      }
      services[slug] = entry;
    }
    return { configured: true, services };
  } catch {
    return { configured: true, services: {} };
  }
}

export async function authorizeEmailViaCloudBroker(
  slug: string,
  licenseKey?: string | null,
): Promise<{ url?: string; redirectUrl?: string; error?: string; status: number }> {
  const baseUrl = orinCloudBrokerUrl();
  if (!baseUrl) return { status: 503, error: "ORIN Cloud Broker URL is not configured." };
  const key = licenseKey?.trim() || (await readActiveOrinLicenseKey());
  if (!key) return { status: 403, error: "Activate your ORIN license before connecting OAuth email." };
  const res = await fetch(`${baseUrl}/composio/authorize`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-orin-license": key,
    },
    body: JSON.stringify({ toolkit: slug.trim().toLowerCase() }),
    signal: AbortSignal.timeout(BROKER_TIMEOUT_MS),
  });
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
