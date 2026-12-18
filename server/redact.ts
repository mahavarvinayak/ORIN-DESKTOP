// Native protocol logs keep the shape of credentials, never their values: they get pasted into issues.

const SECRET_KEY_PARTS = [
  "token", "secret", "password", "passwd", "passphrase", "apikey", "api_key",
  "authorization", "auth_token", "credential", "creds", "cookie", "bearer", "jwt",
];
const CAMEL_SECRET_KEY = /(?:access|private|signing|master|license|api|secret|auth|client|session|encryption|refresh|bearer|webhook)keys?$/i;

export function isSecretName(name: string): boolean {
  const lower = name.toLowerCase();
  if (
    lower === "omb_gate_upstream" || lower === "omb_remote_mcp_server" || lower.startsWith("omb_remote_mcp_config_") || lower.startsWith("omb_gate_config_") ||
    lower === "orin_gate_upstream" || lower === "orin_remote_mcp_server" || lower.startsWith("orin_remote_mcp_config_") || lower.startsWith("orin_gate_config_") ||
    lower === "orin_installation_credential" || lower === "opencode_auth_content"
  ) return true;
  if (SECRET_KEY_PARTS.some((part) => lower.includes(part))) return true;
  if (/(^|[_.-])(?:keys?|pwd|pem)$/.test(lower)) return true;
  return CAMEL_SECRET_KEY.test(name);
}

import { mask, redactSecretsInText } from "../shared/redact.ts";

export { addHeldSecretScrubber, HELD_SECRET_MASK, mask, redactParams, redactSecretsInText, scrubHeldSecrets, setHeldSecretMates } from "../shared/redact.ts";

function maskSecretValue(value: unknown): unknown {
  if (typeof value === "string") return mask(value);
  if (value === null || value === undefined) return value;
  if (ArrayBuffer.isView(value)) return `«redacted ${value.byteLength} bytes»`;
  return "«redacted»";
}

export function redactSecrets(input: unknown, depth = 0, botId?: string): unknown {
  if (typeof input === "string") return redactSecretsInText(input, botId);
  if (input === null || typeof input !== "object") return input;
  if (depth > 12) return "«redacted deep value»";

  if (Array.isArray(input)) {
    return input.map((item) => {
      if (
        item !== null &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        typeof (item as { name?: unknown }).name === "string" &&
        typeof (item as { value?: unknown }).value === "string"
      ) {
        const entry = item as Record<string, unknown> & { name: string; value: string };
        const cleaned: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(entry)) {
          const next = k === "value"
            ? (isSecretName(entry.name) ? mask(entry.value) : redactSecretsInText(entry.value, botId))
            : (isSecretName(k) ? maskSecretValue(v) : redactSecrets(v, depth + 1, botId));
          Object.defineProperty(cleaned, k, { value: next, enumerable: true, writable: true, configurable: true });
        }
        return cleaned;
      }
      return redactSecrets(item, depth + 1, botId);
    });
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const next = isSecretName(key) ? maskSecretValue(value) : redactSecrets(value, depth + 1, botId);
    Object.defineProperty(out, key, { value: next, enumerable: true, writable: true, configurable: true });
  }
  return out;
}
