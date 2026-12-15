// The ORIN desktop licence: `ORIN1.<base64url claims>.<base64url Ed25519 signature>`. The claims name the holder, plan
// and seats, and may bind the licence to one computer's hardware fingerprint (hardware-id.ts). Only the public key is
// kept here; the issuer holds the private half. ORIN_LICENSE_PUBLIC_KEY overrides it (tests, a new issuer key).
//
// Offline clock-backdating protection:
//   1. `now + skew < claims.issued_at` is refused as `clock_tamper`.
//   2. An HMAC-SHA256 authenticated high-water mark (`~/.orin/.clock-state`), keyed by this machine's hardware salt +
//      hardware ID, tracks the latest observed epoch timestamp. Rolling the system clock backwards beyond the skew
//      window (or tampering with `.clock-state`) is refused as `clock_tamper`.
//   3. Even if `.clock-state` is deleted, the `mtime` of `license.key` acts as a secondary monotonic floor.
import { createHmac, createPublicKey, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hardwareId, hardwareSalt, orinHome } from "./hardware-id.ts";

export const ORIN_TOKEN_HEADER = "ORIN1";
export const ORIN_TOKEN_PREFIX = `${ORIN_TOKEN_HEADER}.`;
export const ORIN_LICENSE_FILE = "license.key";
export const ORIN_CLOCK_STATE_FILE = ".clock-state";
export const ORIN_GRACE_SECONDS = 14 * 24 * 60 * 60;
/** Allowed backward clock drift (seconds) for normal NTP adjustments before flagging clock tampering. */
export const ORIN_CLOCK_SKEW_SECONDS = 10 * 60;

/** What a licence says. Times are epoch seconds. `hardware_id` binds it to one computer when present. */
export interface OrinLicenseClaims {
  v: 1;
  holder: string;
  plan: string;
  seats: number;
  issued_at: number;
  expires_at?: number;
  hardware_id?: string;
}

export type OrinLicenseStatus = "active" | "grace";
export type OrinLicenseRefusal = "malformed" | "version" | "signature" | "hardware" | "expired" | "clock_tamper";

export type OrinLicenseVerification =
  | { ok: true; status: OrinLicenseStatus; claims: OrinLicenseClaims }
  | { ok: false; reason: OrinLicenseRefusal; claims: OrinLicenseClaims | null };

export interface ClockHighWaterRead {
  lastSeenAt: number | null;
  tampered: boolean;
}

/**
 * Build-time injected Ed25519 SPKI public key (set by scripts/bundle-server.mjs from
 * ORIN_LICENSE_PUBLIC_KEY or ../orin-issuer-public.b64). Never hardcoded in source.
 */
declare const __ORIN_BUILD_PUBLIC_KEY__: string | undefined;

export function orinPublicKey(env: NodeJS.ProcessEnv = process.env): KeyObject | null {
  const buildKey = typeof __ORIN_BUILD_PUBLIC_KEY__ === "string" ? __ORIN_BUILD_PUBLIC_KEY__.trim() : "";
  const raw = env.ORIN_LICENSE_PUBLIC_KEY?.trim() || buildKey;
  if (!raw) return null;
  try {
    return raw.includes("BEGIN PUBLIC KEY")
      ? createPublicKey(raw)
      : createPublicKey({ key: Buffer.from(raw, "base64"), format: "der", type: "spki" });
  } catch {
    return null;
  }
}

function claimsOf(record: Record<string, unknown>): OrinLicenseClaims | null {
  const { holder, plan, seats, issued_at, expires_at, hardware_id } = record;
  if (record.v !== 1) return null;
  if (typeof holder !== "string" || holder.length === 0) return null;
  if (typeof plan !== "string" || plan.length === 0) return null;
  if (typeof seats !== "number" || !Number.isInteger(seats) || seats < 1) return null;
  if (typeof issued_at !== "number" || !Number.isInteger(issued_at) || issued_at < 0) return null;
  if (expires_at !== undefined && (typeof expires_at !== "number" || !Number.isInteger(expires_at) || expires_at < 0)) return null;
  if (hardware_id !== undefined && (typeof hardware_id !== "string" || hardware_id.length === 0)) return null;
  return {
    v: 1, holder, plan, seats, issued_at,
    ...(expires_at === undefined ? {} : { expires_at }),
    ...(hardware_id === undefined ? {} : { hardware_id }),
  };
}

/** The claims a well-formed token carries, or why it cannot be read at all. Never trusts them: verify first. */
export function parseOrinLicense(token: string): { claims: OrinLicenseClaims; payload: string; signature: string } | { claims: null; reason: "malformed" | "version" } {
  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts[0] !== ORIN_TOKEN_HEADER || !parts[1] || !parts[2]) return { claims: null, reason: "malformed" };
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return { claims: null, reason: "malformed" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { claims: null, reason: "malformed" };
  const record = value as Record<string, unknown>;
  if (record.v !== 1) return { claims: null, reason: "version" };
  const claims = claimsOf(record);
  return claims ? { claims, payload: parts[1], signature: parts[2] } : { claims: null, reason: "malformed" };
}

/**
 * Checks the signature, the optional hardware binding, offline clock-backdating guards, and the expiry.
 * `active`: in force; `grace`: expired but inside the grace period; refused as `expired` past it.
 * Refused as `clock_tamper` if `now` was rolled back before `claims.issued_at` or `lastSeenAt` beyond `clockSkewSeconds`.
 */
export function verifyOrinLicense(token: string, options: {
  publicKey?: KeyObject | null;
  hardwareId?: string;
  now?: number;
  graceSeconds?: number;
  lastSeenAt?: number | null;
  clockSkewSeconds?: number;
} = {}): OrinLicenseVerification {
  const parsed = parseOrinLicense(token);
  if (parsed.claims === null) return { ok: false, reason: parsed.reason, claims: null };
  const { claims } = parsed;
  const publicKey = options.publicKey === undefined ? orinPublicKey() : options.publicKey;
  if (publicKey === null) return { ok: false, reason: "signature", claims };
  let signed = false;
  try {
    signed = verify(null, Buffer.from(`${ORIN_TOKEN_HEADER}.${parsed.payload}`), publicKey, Buffer.from(parsed.signature, "base64url"));
  } catch {
    signed = false;
  }
  if (!signed) return { ok: false, reason: "signature", claims };
  if (claims.hardware_id !== undefined) {
    const own = options.hardwareId?.trim().toUpperCase();
    if (!own || own !== claims.hardware_id.toUpperCase()) return { ok: false, reason: "hardware", claims };
  }
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const skew = Math.max(0, options.clockSkewSeconds ?? ORIN_CLOCK_SKEW_SECONDS);
  if (now + skew < claims.issued_at) {
    return { ok: false, reason: "clock_tamper", claims };
  }
  const lastSeen = typeof options.lastSeenAt === "number" && Number.isFinite(options.lastSeenAt) ? options.lastSeenAt : null;
  if (lastSeen !== null && now + skew < lastSeen) {
    return { ok: false, reason: "clock_tamper", claims };
  }
  const effectiveNow = lastSeen !== null ? Math.max(now, lastSeen) : now;
  if (claims.expires_at !== undefined) {
    const grace = options.graceSeconds ?? ORIN_GRACE_SECONDS;
    if (effectiveNow >= claims.expires_at + grace) return { ok: false, reason: "expired", claims };
    if (effectiveNow >= claims.expires_at) return { ok: true, status: "grace", claims };
  }
  return { ok: true, status: "active", claims };
}

/** The claim's expiry as an ISO date, or null for a perpetual licence. */
export function orinExpiresAt(claims: OrinLicenseClaims): string | null {
  return claims.expires_at === undefined ? null : new Date(claims.expires_at * 1000).toISOString();
}

function clockMac(salt: string, hwId: string, lastSeenAt: number): string {
  return createHmac("sha256", `orin-clock-hwm-v1\n${salt}\n${hwId.toUpperCase()}`)
    .update(`v1:${lastSeenAt}`)
    .digest("hex");
}

function safeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

/** Reads and authenticates `~/.orin/.clock-state`. Flags `tampered: true` if the file was modified or corrupted. */
export async function readClockHighWaterMark(home: string = orinHome(), hwId?: string): Promise<ClockHighWaterRead> {
  const path = join(home, ORIN_CLOCK_STATE_FILE);
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { lastSeenAt: null, tampered: false };
    return { lastSeenAt: null, tampered: true };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { lastSeenAt: null, tampered: true };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { lastSeenAt: null, tampered: true };
  }
  const { v, last_seen_at, mac } = parsed as Record<string, unknown>;
  if (v !== 1 || typeof last_seen_at !== "number" || !Number.isInteger(last_seen_at) || last_seen_at < 0 || typeof mac !== "string") {
    return { lastSeenAt: null, tampered: true };
  }
  try {
    const salt = await hardwareSalt(home);
    const id = hwId || await hardwareId(home);
    const expected = clockMac(salt, id, last_seen_at);
    if (!safeHexEqual(mac, expected)) return { lastSeenAt: null, tampered: true };
    return { lastSeenAt: last_seen_at, tampered: false };
  } catch {
    return { lastSeenAt: null, tampered: true };
  }
}

/** Atomically advances `~/.orin/.clock-state` to `max(existing, epochSeconds)` signed with this machine's hardware salt. */
export async function recordClockHighWaterMark(
  home: string = orinHome(),
  epochSeconds: number = Math.floor(Date.now() / 1000),
  hwId?: string,
): Promise<number> {
  const current = await readClockHighWaterMark(home, hwId);
  const next = current.lastSeenAt !== null && !current.tampered
    ? Math.max(current.lastSeenAt, Math.floor(epochSeconds))
    : Math.floor(epochSeconds);
  const salt = await hardwareSalt(home);
  const id = hwId || await hardwareId(home);
  const payload = JSON.stringify({ v: 1, last_seen_at: next, mac: clockMac(salt, id, next) });
  await mkdir(home, { recursive: true, mode: 0o700 });
  const path = join(home, ORIN_CLOCK_STATE_FILE);
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, `${payload}\n`, { mode: 0o600 });
    await rename(temporary, path);
    return next;
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

/** Saves the licence in one step (a temporary file, then a rename), readable by this user only. */
export async function writeOrinLicense(home: string, token: string): Promise<string> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const path = join(home, ORIN_LICENSE_FILE);
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, `${token.trim()}\n`, { mode: 0o600 });
    await rename(temporary, path);
    return path;
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

/** Removes `~/.orin/license.key` when deactivating or switching keys. */
export async function removeOrinLicense(home: string = orinHome()): Promise<void> {
  try {
    await unlink(join(home, ORIN_LICENSE_FILE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** Reads and verifies `~/.orin/license.key` against this computer's hardware fingerprint, ORIN public key, and monotonic clock state. */
export async function readOrinLicenseState(
  home: string = orinHome(),
  env: NodeJS.ProcessEnv = process.env,
  now?: number,
): Promise<OrinLicenseVerification | { ok: false; reason: "absent"; claims: null }> {
  const licensePath = join(home, ORIN_LICENSE_FILE);
  let token: string;
  try {
    token = await readFile(licensePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: false, reason: "absent", claims: null };
    return { ok: false, reason: "malformed", claims: null };
  }
  const id = await hardwareId(home).catch(() => "");
  const clockState = id ? await readClockHighWaterMark(home, id) : { lastSeenAt: null, tampered: false };
  if (clockState.tampered) {
    const parsed = parseOrinLicense(token);
    return { ok: false, reason: "clock_tamper", claims: parsed.claims };
  }
  // Secondary monotonic floor if `.clock-state` was manually deleted: `license.key` mtime.
  let fileFloor: number | null = null;
  try {
    const info = await stat(licensePath);
    if (Number.isFinite(info.mtimeMs) && info.mtimeMs > 0) {
      fileFloor = Math.floor(info.mtimeMs / 1000);
    }
  } catch {
    // ignore stat failure
  }
  const lastSeenAt = clockState.lastSeenAt !== null && fileFloor !== null
    ? Math.max(clockState.lastSeenAt, fileFloor)
    : (clockState.lastSeenAt ?? fileFloor);
  const currentNow = now ?? Math.floor(Date.now() / 1000);
  const result = verifyOrinLicense(token, {
    publicKey: orinPublicKey(env),
    ...(id ? { hardwareId: id } : {}),
    now: currentNow,
    lastSeenAt,
  });
  if (result.ok && id) {
    const nextMark = Math.max(currentNow, lastSeenAt ?? 0, result.claims.issued_at);
    await recordClockHighWaterMark(home, nextMark, id).catch(() => {});
  }
  return result;
}
