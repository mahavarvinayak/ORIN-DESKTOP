/**
 * ORIN Cloud Broker (Cloudflare Worker — Free Tier Compatible)
 *
 * 1. Remote License Verification & Revocation (Ed25519 + KV)
 * 2. Managed Composio Email OAuth Broker (holds COMPOSIO_API_KEY secret server-side)
 *
 * Secrets to set via `wrangler secret put`:
 *   - COMPOSIO_API_KEY         Your Composio API key (never shipped in client .exe)
 *   - ORIN_LICENSE_PUBLIC_KEY  Base64 SPKI Ed25519 public key (from orin-issuer-public.b64)
 *   - ORIN_ADMIN_TOKEN         Random secret string for /admin/revoke calls
 */

export interface Env {
  ORIN_LICENSES: KVNamespace;
  COMPOSIO_API_KEY: string;
  ORIN_LICENSE_PUBLIC_KEY: string;
  ORIN_ADMIN_TOKEN: string;
  ALLOWED_REDIRECT_ORIGINS?: string;
}

function isAllowedRedirectUri(raw: string, env: Env): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { return false; }
  if (parsed.username || parsed.password) return false;
  if (parsed.protocol === "orin:") return true;
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  }
  if (parsed.protocol === "https:" && env.ALLOWED_REDIRECT_ORIGINS) {
    const allow = env.ALLOWED_REDIRECT_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
    return allow.includes(parsed.origin);
  }
  return false;
}

const ALLOWED_EMAIL_TOOLKITS = new Set([
  "gmail",
  "outlook",
  "zohomail",
  "zoho_mail",
  "yahoomail",
  "yahoo_mail",
  "protonmail",
  "fastmail",
  "icloud_mail",
  "mailgun",
  "sendgrid",
  "postmark",
  "resend",
]);

const ALLOWED_EMAIL_EXECUTE_TOOLS: Record<string, string> = {
  GMAIL_SEND_EMAIL: "gmail",
  OUTLOOK_OUTLOOK_SEND_EMAIL: "outlook",
};

const PROFILE_LOOKUP_TOOLS: Record<string, string[]> = {
  gmail: ["GMAIL_GET_PROFILE"],
  outlook: ["OUTLOOK_OUTLOOK_GET_PROFILE", "OUTLOOK_GET_PROFILE"],
};

function extractEmailFromObject(input: unknown): string | null {
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u;
  const emailKeys = ["emailAddress", "email", "mail", "userPrincipalName", "address", "username"];
  const queue: Array<{ val: unknown; depth: number }> = [{ val: input, depth: 0 }];
  const seen = new Set<object>();
  while (queue.length > 0) {
    const { val, depth } = queue.shift()!;
    if (!val || typeof val !== "object" || depth > 4 || seen.has(val)) continue;
    seen.add(val);
    const rec = val as Record<string, unknown>;
    for (const k of emailKeys) {
      const candidate = rec[k];
      if (typeof candidate === "string" && emailRe.test(candidate.trim())) return candidate.trim();
    }
    for (const child of Object.values(rec)) {
      if (child && typeof child === "object") queue.push({ val: child, depth: depth + 1 });
    }
  }
  return null;
}

interface ComposioConnectedItem {
  id?: string;
  status?: string;
  toolkit?: { slug?: string } | string;
  appName?: string;
  alias?: string;
  email?: string;
  [key: string]: unknown;
}

async function fetchAllConnectedAccounts(entityId: string, apiKey: string): Promise<{ ok: true; items: ComposioConnectedItem[] } | { ok: false; status: number }> {
  const items: ComposioConnectedItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const qs = new URLSearchParams({ user_ids: entityId, limit: "100" });
    if (cursor) qs.set("cursor", cursor);
    const upstream = await fetch(`${COMPOSIO_API_BASE}/connected_accounts?${qs.toString()}`, {
      headers: { "x-api-key": apiKey },
    });
    if (!upstream.ok) return { ok: false, status: upstream.status };
    const data = (await upstream.json().catch(() => null)) as { items?: ComposioConnectedItem[]; next_cursor?: string | null } | null;
    if (Array.isArray(data?.items)) items.push(...data.items);
    const next = typeof data?.next_cursor === "string" && data.next_cursor.trim() ? data.next_cursor.trim() : undefined;
    if (!next) break;
    cursor = next;
  }
  return { ok: true, items };
}

async function resolveAccountEmail(env: Env, entityId: string, accountId: string, toolkit: string): Promise<string | null> {
  const cacheKey = `profile:${entityId}:${accountId}`;
  if (env.ORIN_LICENSES) {
    const cached = await env.ORIN_LICENSES.get(cacheKey).catch(() => null);
    if (cached && cached !== "__none__") return cached;
    if (cached === "__none__") return null;
  }
  const candidates = PROFILE_LOOKUP_TOOLS[toolkit];
  if (!candidates?.length) return null;
  for (const toolSlug of candidates) {
    try {
      const sessionRes = await fetch(`${COMPOSIO_API_BASE}/tool_router/session`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": env.COMPOSIO_API_KEY },
        body: JSON.stringify({ user_id: entityId, toolkits: { enable: [toolkit] }, tools: { [toolkit]: { enable: [toolSlug] } } }),
      });
      if (!sessionRes.ok) continue;
      const sessionData = (await sessionRes.json().catch(() => null)) as { session_id?: string } | null;
      if (!sessionData?.session_id) continue;
      const execRes = await fetch(`${COMPOSIO_API_BASE}/tool_router/session/${encodeURIComponent(sessionData.session_id)}/execute`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": env.COMPOSIO_API_KEY },
        body: JSON.stringify({ tool_slug: toolSlug, arguments: {}, account: accountId }),
      });
      if (!execRes.ok) continue;
      const execData = (await execRes.json().catch(() => null)) as { data?: unknown } | null;
      const email = extractEmailFromObject(execData?.data);
      if (email) {
        if (env.ORIN_LICENSES) await env.ORIN_LICENSES.put(cacheKey, email, { expirationTtl: 86_400 }).catch(() => {});
        return email;
      }
    } catch {
      // Try next candidate tool silently.
    }
  }
  if (env.ORIN_LICENSES) await env.ORIN_LICENSES.put(cacheKey, "__none__", { expirationTtl: 1_800 }).catch(() => {});
  return null;
}

const MAX_EXECUTE_BODY_BYTES = 256 * 1024;

const COMPOSIO_API_BASE = "https://backend.composio.dev/api/v3";

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, x-orin-license, x-orin-hardware-id",
  "cache-control": "no-store",
};

function jsonResponse(body: unknown, status = 200): Response {
  if (status === 204 || status === 304) {
    return new Response(null, { status, headers: CORS_HEADERS });
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64ToBytes(input: string): Uint8Array {
  const binary = atob(input.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface LicensePayload {
  v?: number;
  holder?: string;
  sub?: string;
  plan?: string;
  seats?: number;
  issued_at?: number;
  iat?: number;
  expires_at?: number | null;
  exp?: number | null;
  hardware_id?: string;
  jti?: string;
}

const CLOCK_SKEW_MS = 5 * 60_000;

async function verifyLicenseKey(
  rawKey: string,
  env: Env,
  hardwareId?: string | null,
): Promise<{ ok: true; payload: LicensePayload; fingerprint: string } | { ok: false; error: string }> {
  const key = rawKey.trim();
  const parts = key.split(".");
  if (parts.length !== 3 || parts[0] !== "ORIN1") {
    return { ok: false, error: "Invalid ORIN license format." };
  }
  if (!env.ORIN_LICENSE_PUBLIC_KEY) {
    return { ok: false, error: "Server public key is not configured." };
  }

  const [, payloadB64, sigB64] = parts;
  let pubKey: CryptoKey;
  try {
    pubKey = await crypto.subtle.importKey(
      "spki",
      base64ToBytes(env.ORIN_LICENSE_PUBLIC_KEY),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
  } catch {
    return { ok: false, error: "Invalid server public key." };
  }

  let verified = false;
  try {
    verified = await crypto.subtle.verify(
      "Ed25519",
      pubKey,
      base64UrlToBytes(sigB64),
      new TextEncoder().encode(`ORIN1.${payloadB64}`),
    );
  } catch {
    return { ok: false, error: "License signature verification failed." };
  }
  if (!verified) {
    return { ok: false, error: "License signature verification failed." };
  }

  let payload: LicensePayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadB64))) as LicensePayload;
  } catch {
    return { ok: false, error: "License payload is malformed." };
  }

  const issuedAt = typeof payload.issued_at === "number" ? payload.issued_at : typeof payload.iat === "number" ? payload.iat : null;
  if (issuedAt !== null && Date.now() + CLOCK_SKEW_MS < issuedAt * 1000) {
    return { ok: false, error: "This ORIN license is not valid yet." };
  }

  const expiresAt = typeof payload.expires_at === "number" ? payload.expires_at : typeof payload.exp === "number" ? payload.exp : null;
  if (expiresAt !== null && Date.now() > expiresAt * 1000) {
    return { ok: false, error: "This ORIN license has expired." };
  }

  if (typeof payload.hardware_id === "string" && payload.hardware_id.trim()) {
    const presented = (hardwareId ?? "").trim().toUpperCase();
    if (!presented || presented !== payload.hardware_id.trim().toUpperCase()) {
      return { ok: false, error: "This ORIN license is bound to a different computer." };
    }
  }

  const fingerprint = (await sha256Hex(key)).slice(0, 24);
  if (env.ORIN_LICENSES) {
    const keys = new Set<string>([`revoked:${fingerprint}`]);
    if (payload.jti) keys.add(`revoked:${payload.jti}`);
    const hwTrim = payload.hardware_id?.trim();
    if (hwTrim) {
      keys.add(`revoked:${hwTrim}`);
      keys.add(`revoked:${hwTrim.toUpperCase()}`);
      keys.add(`revoked:${hwTrim.toLowerCase()}`);
    }
    const presentedHwTrim = hardwareId?.trim();
    if (presentedHwTrim) {
      keys.add(`revoked:${presentedHwTrim}`);
      keys.add(`revoked:${presentedHwTrim.toUpperCase()}`);
      keys.add(`revoked:${presentedHwTrim.toLowerCase()}`);
    }
    const results = await Promise.all([...keys].map((k) => env.ORIN_LICENSES.get(k)));
    if (results.some(Boolean)) {
      return { ok: false, error: "This ORIN license has been revoked." };
    }
  }

  return { ok: true, payload, fingerprint };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && path === "/health") {
      return jsonResponse({
        ok: true,
        service: "orin-cloud-broker",
        composioConfigured: Boolean(env.COMPOSIO_API_KEY),
        licenseKeyConfigured: Boolean(env.ORIN_LICENSE_PUBLIC_KEY),
      });
    }

    // 1. Remote License Verification
    if (request.method === "POST" && path === "/license/verify") {
      const body = (await request.json().catch(() => null)) as { licenseKey?: string; hardwareId?: string } | null;
      const key = body?.licenseKey ?? request.headers.get("x-orin-license") ?? "";
      const hwId = body?.hardwareId ?? request.headers.get("x-orin-hardware-id") ?? "";
      const result = await verifyLicenseKey(key, env, hwId);
      return jsonResponse(result, result.ok ? 200 : 403);
    }

    // 2. Admin Revocation Endpoints (protected by ORIN_ADMIN_TOKEN)
    if (path.startsWith("/admin/revoke")) {
      const auth = request.headers.get("authorization") ?? "";
      if (!env.ORIN_ADMIN_TOKEN || !timingSafeEqual(auth, `Bearer ${env.ORIN_ADMIN_TOKEN}`)) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      }
      if (!env.ORIN_LICENSES) {
        return jsonResponse({ ok: false, error: "License store is not configured." }, 503);
      }
      if (request.method === "POST" && path === "/admin/revoke") {
        const body = (await request.json().catch(() => null)) as { id?: string; reason?: string } | null;
        const id = body?.id?.trim();
        if (!id) return jsonResponse({ ok: false, error: "Missing license id or fingerprint." }, 400);
        await env.ORIN_LICENSES.put(`revoked:${id}`, JSON.stringify({ revokedAt: new Date().toISOString(), reason: body?.reason ?? "revoked" }));
        return jsonResponse({ ok: true, revoked: id });
      }
      if (request.method === "DELETE" && path.startsWith("/admin/revoke/")) {
        let id: string;
        try {
          id = decodeURIComponent(path.slice("/admin/revoke/".length));
        } catch {
          return jsonResponse({ ok: false, error: "Invalid identifier encoding." }, 400);
        }
        await env.ORIN_LICENSES.delete(`revoked:${id}`);
        return jsonResponse({ ok: true, restored: id });
      }
      return jsonResponse({ ok: false, error: "Not found" }, 404);
    }

    // 3. Authenticated Composio Email OAuth Broker (restricted strictly to Email toolkits)
    if (path.startsWith("/composio/")) {
      if (!env.COMPOSIO_API_KEY) {
        return jsonResponse({ ok: false, error: "Composio API key is not configured on the broker." }, 503);
      }
      const licenseHeader = request.headers.get("x-orin-license") ?? "";
      const hwHeader = request.headers.get("x-orin-hardware-id") ?? "";
      const check = await verifyLicenseKey(licenseHeader, env, hwHeader);
      if (!check.ok) {
        return jsonResponse({ ok: false, error: check.error }, 403);
      }

      const hwNorm = hwHeader.trim().toUpperCase();
      const entityId = hwNorm
        ? `orin_${(await sha256Hex(`${check.fingerprint}:${hwNorm}`)).slice(0, 24)}`
        : `orin_${check.fingerprint}`;

      if (request.method === "POST" && path === "/composio/authorize") {
        const body = (await request.json().catch(() => null)) as { toolkit?: string; redirectUri?: string; alias?: string } | null;
        const toolkit = (body?.toolkit ?? "").trim().toLowerCase();
        if (!ALLOWED_EMAIL_TOOLKITS.has(toolkit)) {
          return jsonResponse({ ok: false, error: `Toolkit "${toolkit}" is not an allowed email provider.` }, 403);
        }
        if (body?.redirectUri !== undefined && body.redirectUri !== "") {
          if (typeof body.redirectUri !== "string" || !isAllowedRedirectUri(body.redirectUri, env)) {
            return jsonResponse({ ok: false, error: "Invalid redirectUri." }, 400);
          }
        }

        // Composio v3 requires creating a tool_router session first, then calling /tool_router/session/{id}/link
        const sessionRes = await fetch(`${COMPOSIO_API_BASE}/tool_router/session`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": env.COMPOSIO_API_KEY,
          },
          body: JSON.stringify({
            user_id: entityId,
            toolkits: { enable: [toolkit] },
          }),
        });
        const sessionData = (await sessionRes.json().catch(() => null)) as { session_id?: string; error?: unknown; message?: string } | null;
        if (!sessionRes.ok || !sessionData?.session_id) {
          return jsonResponse(
            {
              ok: false,
              error: sessionData?.message ?? (typeof sessionData?.error === "string" ? sessionData.error : `Composio session failed (HTTP ${sessionRes.status})`),
              detail: sessionData,
            },
            sessionRes.ok ? 502 : sessionRes.status,
          );
        }

        const linkBody: Record<string, unknown> = {
          toolkit,
          ...(body?.alias ? { alias: body.alias } : {}),
          ...(body?.redirectUri ? { callback_url: body.redirectUri } : {}),
        };
        const linkRes = await fetch(`${COMPOSIO_API_BASE}/tool_router/session/${encodeURIComponent(sessionData.session_id)}/link`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": env.COMPOSIO_API_KEY,
          },
          body: JSON.stringify(linkBody),
        });
        const linkData = (await linkRes.json().catch(() => ({ error: "Invalid response from Composio" }))) as {
          redirect_url?: string;
          redirectUrl?: string;
          url?: string;
          error?: unknown;
          message?: string;
        };
        const redirectUrl = linkData.redirect_url ?? linkData.redirectUrl ?? linkData.url;
        if (!linkRes.ok || !redirectUrl) {
          return jsonResponse(
            {
              ok: false,
              error: linkData.message ?? (typeof linkData.error === "string" ? linkData.error : `Composio link failed (HTTP ${linkRes.status})`),
              detail: linkData,
            },
            linkRes.ok ? 502 : linkRes.status,
          );
        }
        return jsonResponse({ ok: true, url: redirectUrl, redirectUrl, redirect_url: redirectUrl }, 200);
      }

      if (request.method === "POST" && path === "/composio/execute") {
        const declaredLen = Number(request.headers.get("content-length") ?? "0");
        if (Number.isFinite(declaredLen) && declaredLen > MAX_EXECUTE_BODY_BYTES) {
          return jsonResponse({ ok: false, error: "Request body is too large." }, 413);
        }
        const rawText = await request.text();
        if (new TextEncoder().encode(rawText).byteLength > MAX_EXECUTE_BODY_BYTES) {
          return jsonResponse({ ok: false, error: "Request body is too large." }, 413);
        }
        let body: { toolSlug?: unknown; tool_slug?: unknown; arguments?: unknown; account?: unknown } | null = null;
        try {
          const parsed: unknown = JSON.parse(rawText);
          if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
            return jsonResponse({ ok: false, error: "Request body must be a JSON object." }, 400);
          }
          body = parsed as { toolSlug?: unknown; tool_slug?: unknown; arguments?: unknown; account?: unknown };
        } catch {
          return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
        }
        const toolSlugRaw = body.toolSlug ?? body.tool_slug;
        const toolSlug = typeof toolSlugRaw === "string" ? toolSlugRaw.trim() : "";
        const toolkit = Object.prototype.hasOwnProperty.call(ALLOWED_EMAIL_EXECUTE_TOOLS, toolSlug)
          ? ALLOWED_EMAIL_EXECUTE_TOOLS[toolSlug]
          : undefined;
        if (!toolkit) {
          return jsonResponse({ ok: false, error: `Tool "${toolSlug}" is not allowed on this broker.` }, 403);
        }
        if (body.arguments === null || typeof body.arguments !== "object" || Array.isArray(body.arguments)) {
          return jsonResponse({ ok: false, error: "arguments must be a JSON object." }, 400);
        }
        let account: string | undefined;
        if (body.account !== undefined && body.account !== "") {
          if (typeof body.account !== "string" || body.account.trim().length > 320) {
            return jsonResponse({ ok: false, error: "Invalid account selector." }, 400);
          }
          account = body.account.trim() || undefined;
        }

        let sessionRes: Response;
        try {
          sessionRes = await fetch(`${COMPOSIO_API_BASE}/tool_router/session`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-api-key": env.COMPOSIO_API_KEY,
            },
            body: JSON.stringify({
              user_id: entityId,
              toolkits: { enable: [toolkit] },
              tools: { [toolkit]: { enable: [toolSlug] } },
            }),
          });
        } catch {
          return jsonResponse({ ok: false, error: "Could not reach Composio session service." }, 502);
        }
        const sessionData = (await sessionRes.json().catch(() => null)) as { session_id?: string; error?: unknown; message?: string } | null;
        if (!sessionRes.ok || !sessionData?.session_id) {
          return jsonResponse(
            {
              ok: false,
              error: sessionData?.message ?? (typeof sessionData?.error === "string" ? sessionData.error : `Composio session failed (HTTP ${sessionRes.status})`),
            },
            sessionRes.ok ? 502 : sessionRes.status,
          );
        }

        let execRes: Response;
        try {
          execRes = await fetch(`${COMPOSIO_API_BASE}/tool_router/session/${encodeURIComponent(sessionData.session_id)}/execute`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-api-key": env.COMPOSIO_API_KEY,
            },
            body: JSON.stringify({
              tool_slug: toolSlug,
              arguments: body.arguments,
              ...(account ? { account } : {}),
            }),
          });
        } catch {
          return jsonResponse({ ok: false, error: "Composio execute request failed before returning a response." }, 502);
        }
        const execData = (await execRes.json().catch(() => null)) as {
          result_type?: string;
          data?: unknown;
          error?: unknown;
          message?: string;
          log_id?: string;
        } | null;
        const formatError = (val: unknown): string | undefined => {
          if (typeof val === "string" && val.trim()) return val.trim();
          if (val && typeof val === "object") {
            const msg = (val as { message?: unknown }).message;
            if (typeof msg === "string" && msg.trim()) return msg.trim();
            try { return JSON.stringify(val).slice(0, 500); } catch { return "Execution error."; }
          }
          return undefined;
        };
        const errorText = formatError(execData?.error) ?? (!execRes.ok ? formatError(execData?.message) : undefined);
        if (!execRes.ok) {
          return jsonResponse(
            {
              ok: false,
              ...(typeof execData?.result_type === "string" ? { result_type: execData.result_type } : {}),
              error: errorText ?? `Composio execute failed (HTTP ${execRes.status})`,
              ...(typeof execData?.log_id === "string" ? { log_id: execData.log_id } : {}),
            },
            execRes.status,
          );
        }
        const completed = execData?.result_type === "completed" && !errorText;
        return jsonResponse(
          {
            ok: completed,
            ...(typeof execData?.result_type === "string" ? { result_type: execData.result_type } : {}),
            ...(execData && "data" in execData ? { data: execData.data } : {}),
            ...(errorText ? { error: errorText } : {}),
            ...(typeof execData?.log_id === "string" ? { log_id: execData.log_id } : {}),
          },
          200,
        );
      }

      if (request.method === "GET" && path === "/composio/connected") {
        const listed = await fetchAllConnectedAccounts(entityId, env.COMPOSIO_API_KEY);
        if (!listed.ok) {
          return jsonResponse({ ok: false, error: `Could not fetch connected accounts (HTTP ${listed.status}).` }, listed.status);
        }
        const activeItems: ComposioConnectedItem[] = [];
        const pendingItems: ComposioConnectedItem[] = [];
        for (const item of listed.items) {
          const status = String(item.status ?? "").toUpperCase();
          const slug = (typeof item.toolkit === "string" ? item.toolkit : item.toolkit?.slug ?? item.appName ?? "").toLowerCase();
          if (!ALLOWED_EMAIL_TOOLKITS.has(slug)) continue;
          if (status === "ACTIVE") {
            let enriched = item;
            if (!extractEmailFromObject(item) && item.id) {
              const resolved = await resolveAccountEmail(env, entityId, String(item.id), slug);
              if (resolved) enriched = { ...item, email: resolved, alias: item.alias || resolved };
            }
            activeItems.push(enriched);
          } else if (/^(INITIATED|INITIALIZING|PENDING)$/.test(status)) {
            pendingItems.push(item);
          }
        }
        return jsonResponse({ ok: true, items: activeItems, pendingItems }, 200);
      }

      if ((request.method === "POST" && path === "/composio/disconnect") || (request.method === "DELETE" && path.startsWith("/composio/connected/"))) {
        const body = request.method === "POST"
          ? (await request.json().catch(() => null)) as { accountId?: string; toolkit?: string } | null
          : null;
        let requestedId = (body?.accountId ?? "").trim();
        if (request.method === "DELETE") {
          try {
            requestedId = decodeURIComponent(path.slice("/composio/connected/".length)).trim();
          } catch {
            return jsonResponse({ ok: false, error: "Invalid accountId encoding." }, 400);
          }
        }
        const requestedToolkit = (body?.toolkit ?? "").trim().toLowerCase();
        if (!requestedId && !requestedToolkit) {
          return jsonResponse({ ok: false, error: "Provide accountId or toolkit to disconnect." }, 400);
        }
        // Verify ownership before deleting so a license holder can only remove their own accounts.
        const listed = await fetchAllConnectedAccounts(entityId, env.COMPOSIO_API_KEY);
        if (!listed.ok) {
          return jsonResponse({ ok: false, error: `Could not verify connected accounts (HTTP ${listed.status})` }, 502);
        }
        const matches = listed.items.filter((item) => {
          const id = String(item.id ?? "");
          const slug = (typeof item.toolkit === "string" ? item.toolkit : item.toolkit?.slug ?? item.appName ?? "").toLowerCase();
          if (!ALLOWED_EMAIL_TOOLKITS.has(slug)) return false;
          if (requestedId) return id === requestedId;
          return slug === requestedToolkit;
        });
        const removed: string[] = [];
        const failed: Array<{ id: string; status: number }> = [];
        for (const item of matches) {
          if (!item.id) continue;
          const accId = String(item.id);
          const delRes = await fetch(
            `${COMPOSIO_API_BASE}/connected_accounts/${encodeURIComponent(accId)}?revoke_on_delete=true`,
            { method: "DELETE", headers: { "x-api-key": env.COMPOSIO_API_KEY } },
          );
          if (delRes.ok || delRes.status === 404) {
            removed.push(accId);
            if (env.ORIN_LICENSES) await env.ORIN_LICENSES.delete(`profile:${entityId}:${accId}`).catch(() => {});
          } else {
            failed.push({ id: accId, status: delRes.status });
          }
        }
        if (failed.length > 0 && removed.length === 0) {
          return jsonResponse({ ok: false, removed, failed, error: "Could not disconnect account from mail provider." }, 502);
        }
        return jsonResponse({ ok: failed.length === 0, removed, ...(failed.length ? { failed } : {}) }, failed.length ? 207 : 200);
      }
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
