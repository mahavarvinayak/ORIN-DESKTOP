import { openExternalLink } from "@/lib/app-links";

const HTTPS_PREFIX = "https:" + "//";
const SAFE_PROTOCOLS = new Set(["http:", "https:"]);
const BLOCKED_SCHEME_RE = /^(?:javascript|data|vbscript|file):/iu;
const HAS_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/iu;

/** Normalizes a stored URL or bare domain into a safe http(s) URL, or null if invalid. */
export function normalizeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || BLOCKED_SCHEME_RE.test(trimmed)) return null;
  const candidate = HAS_SCHEME_RE.test(trimmed)
    ? trimmed
    : trimmed.includes(".") && !/\s/u.test(trimmed)
      ? `${HTTPS_PREFIX}${trimmed}`
      : null;
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (!SAFE_PROTOCOLS.has(parsed.protocol)) return null;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Short display host (strips scheme and leading www.) for compact CRM table pills. */
export function displayHost(raw: string | null | undefined): string {
  const href = normalizeExternalUrl(raw);
  if (!href) return raw?.trim() ?? "";
  try {
    return new URL(href).hostname.replace(/^www\./iu, "");
  } catch {
    return raw?.trim() ?? "";
  }
}

/** Opens a validated external URL via the desktop shell bridge or a safe browser tab. */
export function openSafeExternal(raw: string | null | undefined): boolean {
  const href = normalizeExternalUrl(raw);
  if (!href) return false;
  void openExternalLink(href);
  return true;
}
