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

const COMPOSIO_API_BASE = "https://backend.composio.dev/api/v3";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
      "access-control-allow-headers": "content-type, authorization, x-orin-license",
      "cache-control": "no-store",
    },
  });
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
  sub?: string;
  plan?: string;
  seats?: number;
  iat?: number;
  exp?: number | null;
  jti?: string;
}

async function verifyLicenseKey(
  rawKey: string,
  env: Env,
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

  const verified = await crypto.subtle.verify(
    "Ed25519",
    pubKey,
    base64UrlToBytes(sigB64),
    new TextEncoder().encode(`ORIN1.${payloadB64}`),
  );
  if (!verified) {
    return { ok: false, error: "License signature verification failed." };
  }

  let payload: LicensePayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadB64))) as LicensePayload;
  } catch {
    return { ok: false, error: "License payload is malformed." };
  }

  if (typeof payload.exp === "number" && Date.now() > payload.exp * 1000) {
    return { ok: false, error: "This ORIN license has expired." };
  }

  const fingerprint = (await sha256Hex(key)).slice(0, 24);
  if (env.ORIN_LICENSES) {
    const [byFp, byJti] = await Promise.all([
      env.ORIN_LICENSES.get(`revoked:${fingerprint}`),
      payload.jti ? env.ORIN_LICENSES.get(`revoked:${payload.jti}`) : Promise.resolve(null),
    ]);
    if (byFp || byJti) {
      return { ok: false, error: "This ORIN license has been revoked." };
    }
  }

  return { ok: true, payload, fingerprint };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return jsonResponse({ ok: true }, 204);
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
      const body = (await request.json().catch(() => null)) as { licenseKey?: string } | null;
      const key = body?.licenseKey ?? request.headers.get("x-orin-license") ?? "";
      const result = await verifyLicenseKey(key, env);
      return jsonResponse(result, result.ok ? 200 : 403);
    }

    // 2. Admin Revocation Endpoints (protected by ORIN_ADMIN_TOKEN)
    if (path.startsWith("/admin/revoke")) {
      const auth = request.headers.get("authorization") ?? "";
      if (!env.ORIN_ADMIN_TOKEN || auth !== `Bearer ${env.ORIN_ADMIN_TOKEN}`) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      }
      if (request.method === "POST" && path === "/admin/revoke") {
        const body = (await request.json().catch(() => null)) as { id?: string; reason?: string } | null;
        const id = body?.id?.trim();
        if (!id) return jsonResponse({ ok: false, error: "Missing license id or fingerprint." }, 400);
        await env.ORIN_LICENSES.put(`revoked:${id}`, JSON.stringify({ revokedAt: new Date().toISOString(), reason: body?.reason ?? "revoked" }));
        return jsonResponse({ ok: true, revoked: id });
      }
      if (request.method === "DELETE" && path.startsWith("/admin/revoke/")) {
        const id = decodeURIComponent(path.slice("/admin/revoke/".length));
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
      const check = await verifyLicenseKey(licenseHeader, env);
      if (!check.ok) {
        return jsonResponse({ ok: false, error: check.error }, 403);
      }

      const entityId = `orin_${check.fingerprint}`;

      if (request.method === "POST" && path === "/composio/authorize") {
        const body = (await request.json().catch(() => null)) as { toolkit?: string; redirectUri?: string; alias?: string } | null;
        const toolkit = (body?.toolkit ?? "").trim().toLowerCase();
        if (!ALLOWED_EMAIL_TOOLKITS.has(toolkit)) {
          return jsonResponse({ ok: false, error: `Toolkit "${toolkit}" is not an allowed email provider.` }, 403);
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

      if (request.method === "GET" && path === "/composio/connected") {
        const upstream = await fetch(
          `${COMPOSIO_API_BASE}/connected_accounts?user_ids=${encodeURIComponent(entityId)}`,
          {
            headers: { "x-api-key": env.COMPOSIO_API_KEY },
          },
        );
        const data = await upstream.json().catch(() => ({ items: [] }));
        return jsonResponse(data, upstream.status);
      }
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
