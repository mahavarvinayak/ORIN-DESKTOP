// Shared LinkedIn v1 read-only guardrails used by both mcp-gate.ts (child process
// per agent turn) and the main CRM server routes. State lives in <DATA_DIR>/crm.sqlite
// with WAL + busy_timeout so live daily counts, 7-day read cache, and auto-pause
// status stay synchronized across processes.
import { createHash, randomInt } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { defaultDataDir } from "./data-dir.ts";

export const LINKEDIN_DAILY_CAP_KEY = "crm.linkedin.daily_view_cap";
export const LINKEDIN_MIN_DAILY_CAP = 10;
export const LINKEDIN_MAX_DAILY_CAP = 200;
export const LINKEDIN_DEFAULT_DAILY_CAP = 40;
export const LINKEDIN_CACHE_TTL_DAYS = 7;
export const LINKEDIN_CACHE_TTL_MS = LINKEDIN_CACHE_TTL_DAYS * 24 * 60 * 60_000;
export const LINKEDIN_PACING_MIN_MS = 8_000;
export const LINKEDIN_PACING_MAX_MS = 20_000;

export const LINKEDIN_SEND_DISABLED_MESSAGE =
  "Automated LinkedIn sending is disabled in ORIN v1. Copy the drafted connection note from the CRM and open LinkedIn manually.";

export const LINKEDIN_WRITE_BLOCKED_MESSAGE =
  "LinkedIn is read-only in ORIN v1. Automated messages, connection requests, comments, likes, and posts are disabled. Save a draft note to the CRM and send it manually.";

export type LinkedInCapZone = "green" | "amber" | "red";

export interface LinkedInGuardStatus {
  readonly readOnly: true;
  readonly dailyCap: number;
  readonly minCap: number;
  readonly maxCap: number;
  readonly defaultCap: number;
  readonly zone: LinkedInCapZone;
  readonly dayKey: string;
  readonly timezone: string;
  readonly usedToday: number;
  readonly cachedToday: number;
  readonly remainingToday: number;
  readonly paused: boolean;
  readonly pauseReason: string;
  readonly pausedAt: string | null;
  readonly lastLiveAt: number;
  readonly cacheTtlDays: number;
  readonly pacingSeconds: readonly [number, number];
  readonly connected?: boolean;
}

export type PrepareLinkedInReadResult =
  | { readonly kind: "blocked"; readonly message: string }
  | { readonly kind: "bypass" }
  | { readonly kind: "cached"; readonly result: unknown; readonly status: LinkedInGuardStatus }
  | { readonly kind: "paused"; readonly message: string; readonly status: LinkedInGuardStatus }
  | { readonly kind: "cap_reached"; readonly message: string; readonly status: LinkedInGuardStatus }
  | { readonly kind: "allow"; readonly cacheKey: string; readonly waitMs: number; readonly status: LinkedInGuardStatus };

export interface PrepareLinkedInReadOptions {
  readonly now?: Date;
  readonly pacingRangeMs?: readonly [number, number];
}

export interface RecordLinkedInResultInput {
  readonly cacheKey: string;
  readonly tool: string;
  readonly result?: unknown;
  readonly isError?: boolean;
  readonly rpcErrorMessage?: string;
  /** Roll back the reserved daily live_count slot when a call errors before completing (default true). */
  readonly rollbackOnError?: boolean;
  readonly now?: Date;
}

const LINKEDIN_NAME_RE = /linkedin/iu;

const WRITE_ACTION_RE =
  /(?:^|[_-])(send|publish|create|write|edit|update|delete|remove|drop|connect|invite|withdraw|accept|ignore|decline|reject|like|unlike|react|unreact|repost|share|follow|unfollow|endorse|recommend|apply|submit|save|bookmark|block|unblock|report|archive|mark|upload|login|signin|logout|signout|set|put|patch|mutate|add|new|start|compose|schedule|unschedule)(?:[_-]|$)/iu;

const STANDALONE_WRITE_PREFIX_RE =
  /^(?:linkedin[_-])?(?:post|comment|reply|message|dm|chat|react|like|follow|connect|invite|share|repost|endorse|apply|send|create|update|delete|remove|edit|write|publish|sign[_-]?in|sign[_-]?out)(?:[_-]|$)/iu;

const READ_PREFIX_RE =
  /^(?:linkedin[_-])?(?:get|list|search|read|fetch|find|view|lookup|check|describe|inspect|show|browse|status|ping|health|verify|close[_-]?session)(?:[_-]|$)/iu;

const UTILITY_TOOL_RE =
  /^(?:linkedin[_-])?(?:close[_-]?session|ping|health|status|check[_-]?session|get[_-]?session[_-]?status)$/iu;

const ERROR_SIGNAL_RE =
  /status(?:\s*code)?[:=\s]+(?:429|999)|http[:/\s]+(?:429|999)|rate[\s_-]*limit|too many requests|checkpoint|security[\s_-]*(?:challenge|verification)|authwall|captcha|unusual[\s_-]*activity|temporarily[\s_-]*restricted|account[\s_-]*restricted|login[\s_-]*required|session[\s_-]*expired|please[\s_-]*log[\s_-]*in|sign[\s_-]*in[\s_-]*required|cookie[\s_-]*expired/iu;

const STRICT_SIGNAL_RE =
  /checkpoint\/challenge|\/checkpoint(?:\/|$)|\/authwall(?:[/?#]|$)|security verification|too many requests|rate limit exceeded|temporarily restricted|account restricted|session expired|login required|sign in required|cookie expired/iu;

const LONG_BODY_SIGNAL_RE =
  /checkpoint\/challenge|\/checkpoint(?:\/|$)|\/authwall(?:[/?#]|$)/iu;

const RATE_LIMIT_OR_BLOCK_RE =
  /429|999|rate[\s_-]*limit|too many requests|checkpoint|restricted|captcha/iu;

function stringField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  return typeof value === "string" ? value : "";
}

/** True when an MCP mount name or stdio/remote spec targets LinkedIn. */
export function isLinkedInServer(name: string, server?: unknown): boolean {
  if (LINKEDIN_NAME_RE.test(name)) return true;
  if (!server || typeof server !== "object" || Array.isArray(server)) return false;
  const rec = server as Record<string, unknown>;
  if (LINKEDIN_NAME_RE.test(stringField(rec, "command"))) return true;
  if (LINKEDIN_NAME_RE.test(stringField(rec, "url"))) return true;
  if (Array.isArray(rec.args)) {
    for (const arg of rec.args) {
      if (typeof arg === "string" && LINKEDIN_NAME_RE.test(arg)) return true;
    }
  }
  return false;
}

/** Default-deny filter: only read-only and session-utility LinkedIn tools are allowed in v1. */
export function isLinkedInToolAllowed(toolName: string): boolean {
  const trimmed = toolName.trim();
  if (!trimmed) return false;
  if (STANDALONE_WRITE_PREFIX_RE.test(trimmed)) return false;
  if (WRITE_ACTION_RE.test(trimmed)) return false;
  return READ_PREFIX_RE.test(trimmed);
}

export function isLinkedInUtilityTool(toolName: string): boolean {
  return UTILITY_TOOL_RE.test(toolName.trim());
}

export function capZoneFor(cap: number): LinkedInCapZone {
  if (cap <= 50) return "green";
  if (cap <= 120) return "amber";
  return "red";
}

export function clampDailyCap(value: number): number {
  if (!Number.isFinite(value)) return LINKEDIN_DEFAULT_DAILY_CAP;
  const rounded = Math.round(value);
  if (rounded < LINKEDIN_MIN_DAILY_CAP) return LINKEDIN_MIN_DAILY_CAP;
  if (rounded > LINKEDIN_MAX_DAILY_CAP) return LINKEDIN_MAX_DAILY_CAP;
  return rounded;
}

export function parseDailyCap(raw: string | null | undefined): number {
  if (raw === null || raw === undefined) return LINKEDIN_DEFAULT_DAILY_CAP;
  const trimmed = raw.trim();
  if (!/^\d+$/u.test(trimmed)) return LINKEDIN_DEFAULT_DAILY_CAP;
  return clampDailyCap(Number.parseInt(trimmed, 10));
}

function normalizeUrlString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith("http://") && !trimmed.toLowerCase().startsWith("https://")) {
    return trimmed.toLowerCase();
  }
  try {
    const parsed = new URL(trimmed);
    parsed.hostname = parsed.hostname.toLowerCase();
    parsed.hash = "";
    const keep = new URLSearchParams();
    for (const [k, v] of [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (/^(utm_|trk|originalSubdomain|lipi|licu|miniProfileUrn)/iu.test(k)) continue;
      keep.append(k, v);
    }
    const qs = keep.toString();
    const pathname = parsed.pathname.replace(/\/+$/u, "").toLowerCase() || "/";
    return `${parsed.protocol}//${parsed.hostname}${pathname}${qs ? `?${qs}` : ""}`;
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/u, "");
  }
}

function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return normalizeUrlString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonicalize(v);
    }
    return out;
  }
  return String(value);
}

export function normalizeLinkedInCacheKey(tool: string, args: unknown): string {
  const normalized = JSON.stringify(canonicalize(args ?? {}));
  const digest = createHash("sha256").update(normalized).digest("hex");
  return `${tool.trim().toLowerCase()}:${digest}`;
}

export function ensureLinkedInGuardTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS linkedin_read_cache (
      cache_key  TEXT PRIMARY KEY,
      tool       TEXT NOT NULL,
      payload    TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS linkedin_read_cache_expires
      ON linkedin_read_cache(expires_at);
    CREATE TABLE IF NOT EXISTS linkedin_guard_state (
      id           INTEGER PRIMARY KEY CHECK (id = 1),
      day_key      TEXT NOT NULL,
      live_count   INTEGER NOT NULL DEFAULT 0,
      cached_count INTEGER NOT NULL DEFAULT 0,
      last_live_at INTEGER NOT NULL DEFAULT 0,
      paused       INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
      pause_reason TEXT NOT NULL DEFAULT '',
      paused_at    TEXT,
      updated_at   TEXT NOT NULL
    );
  `);
}

export function openLinkedInGuardDb(dataDir?: string): DatabaseSync {
  const dir = dataDir && dataDir.trim() ? dataDir.trim() : defaultDataDir();
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "crm.sqlite"));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 5000");
  ensureLinkedInGuardTables(db);
  return db;
}

function readSetting(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value?: string } | undefined;
  return typeof row?.value === "string" ? row.value : null;
}

function resolveTimezone(db: DatabaseSync): string {
  const saved = readSetting(db, "crm.send.timezone")?.trim();
  const candidate = saved || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

export function localDayKey(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

interface StateRow {
  day_key: string;
  live_count: number;
  cached_count: number;
  last_live_at: number;
  paused: number;
  pause_reason: string;
  paused_at: string | null;
}

function readOrInitState(db: DatabaseSync, dayKey: string, nowIso: string): StateRow {
  const existing = db
    .prepare("SELECT day_key, live_count, cached_count, last_live_at, paused, pause_reason, paused_at FROM linkedin_guard_state WHERE id = 1")
    .get() as StateRow | undefined;
  if (!existing) {
    db.prepare(
      `INSERT INTO linkedin_guard_state (id, day_key, live_count, cached_count, last_live_at, paused, pause_reason, paused_at, updated_at)
       VALUES (1, ?, 0, 0, 0, 0, '', NULL, ?)`,
    ).run(dayKey, nowIso);
    return { day_key: dayKey, live_count: 0, cached_count: 0, last_live_at: 0, paused: 0, pause_reason: "", paused_at: null };
  }
  if (existing.day_key !== dayKey) {
    db.prepare(
      `UPDATE linkedin_guard_state
         SET day_key = ?, live_count = 0, cached_count = 0, updated_at = ?
       WHERE id = 1`,
    ).run(dayKey, nowIso);
    return { ...existing, day_key: dayKey, live_count: 0, cached_count: 0 };
  }
  return existing;
}

function buildStatus(db: DatabaseSync, state: StateRow, timezone: string): LinkedInGuardStatus {
  const dailyCap = parseDailyCap(readSetting(db, LINKEDIN_DAILY_CAP_KEY));
  const usedToday = Number(state.live_count) || 0;
  const cachedToday = Number(state.cached_count) || 0;
  return {
    readOnly: true,
    dailyCap,
    minCap: LINKEDIN_MIN_DAILY_CAP,
    maxCap: LINKEDIN_MAX_DAILY_CAP,
    defaultCap: LINKEDIN_DEFAULT_DAILY_CAP,
    zone: capZoneFor(dailyCap),
    dayKey: state.day_key,
    timezone,
    usedToday,
    cachedToday,
    remainingToday: Math.max(0, dailyCap - usedToday),
    paused: state.paused === 1,
    pauseReason: state.pause_reason || "",
    pausedAt: state.paused_at ?? null,
    lastLiveAt: Number(state.last_live_at) || 0,
    cacheTtlDays: LINKEDIN_CACHE_TTL_DAYS,
    pacingSeconds: [Math.round(LINKEDIN_PACING_MIN_MS / 1000), Math.round(LINKEDIN_PACING_MAX_MS / 1000)],
  };
}

function inImmediateTx<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function getLinkedInGuardStatus(db: DatabaseSync, now: Date = new Date()): LinkedInGuardStatus {
  ensureLinkedInGuardTables(db);
  const timezone = resolveTimezone(db);
  const dayKey = localDayKey(now, timezone);
  const existing = db
    .prepare("SELECT day_key, live_count, cached_count, last_live_at, paused, pause_reason, paused_at FROM linkedin_guard_state WHERE id = 1")
    .get() as StateRow | undefined;
  const state: StateRow =
    existing && existing.day_key === dayKey
      ? existing
      : {
          day_key: dayKey,
          live_count: 0,
          cached_count: 0,
          last_live_at: existing?.last_live_at ?? 0,
          paused: existing?.paused ?? 0,
          pause_reason: existing?.pause_reason ?? "",
          paused_at: existing?.paused_at ?? null,
        };
  return buildStatus(db, state, timezone);
}

export function setLinkedInDailyCap(db: DatabaseSync, rawCap: unknown, now: Date = new Date()): LinkedInGuardStatus | null {
  const num = typeof rawCap === "number" ? rawCap : typeof rawCap === "string" && /^\d+$/u.test(rawCap.trim()) ? Number.parseInt(rawCap.trim(), 10) : Number.NaN;
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < LINKEDIN_MIN_DAILY_CAP || num > LINKEDIN_MAX_DAILY_CAP) {
    return null;
  }
  ensureLinkedInGuardTables(db);
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(LINKEDIN_DAILY_CAP_KEY, String(num), now.toISOString());
  return getLinkedInGuardStatus(db, now);
}

export function resumeLinkedInGuard(db: DatabaseSync, now: Date = new Date()): LinkedInGuardStatus {
  ensureLinkedInGuardTables(db);
  const timezone = resolveTimezone(db);
  const dayKey = localDayKey(now, timezone);
  const nowIso = now.toISOString();
  const state = inImmediateTx(db, () => {
    const current = readOrInitState(db, dayKey, nowIso);
    db.prepare(
      `UPDATE linkedin_guard_state
         SET paused = 0, pause_reason = '', paused_at = NULL, updated_at = ?
       WHERE id = 1`,
    ).run(nowIso);
    return { ...current, paused: 0, pause_reason: "", paused_at: null };
  });
  return buildStatus(db, state, timezone);
}

/** Releases a single previously reserved live_count slot (never below 0) after a failed/aborted call. */
export function releaseLinkedInSlot(db: DatabaseSync, now: Date = new Date()): LinkedInGuardStatus {
  ensureLinkedInGuardTables(db);
  const timezone = resolveTimezone(db);
  const dayKey = localDayKey(now, timezone);
  const nowIso = now.toISOString();
  const state = inImmediateTx(db, () => {
    const current = readOrInitState(db, dayKey, nowIso);
    const nextCount = Math.max(0, (Number(current.live_count) || 0) - 1);
    db.prepare(
      `UPDATE linkedin_guard_state
          SET live_count = ?, updated_at = ?
        WHERE id = 1 AND day_key = ?`,
    ).run(nextCount, nowIso, dayKey);
    return { ...current, live_count: nextCount };
  });
  return buildStatus(db, state, timezone);
}

export function pauseLinkedInGuard(db: DatabaseSync, reason: string, now: Date = new Date()): LinkedInGuardStatus {
  ensureLinkedInGuardTables(db);
  const timezone = resolveTimezone(db);
  const dayKey = localDayKey(now, timezone);
  const nowIso = now.toISOString();
  const cleanReason = reason.trim().slice(0, 240) || "Rate limit or verification challenge detected";
  const state = inImmediateTx(db, () => {
    const current = readOrInitState(db, dayKey, nowIso);
    db.prepare(
      `UPDATE linkedin_guard_state
         SET paused = 1, pause_reason = ?, paused_at = ?, updated_at = ?
       WHERE id = 1`,
    ).run(cleanReason, nowIso, nowIso);
    return { ...current, paused: 1, pause_reason: cleanReason, paused_at: nowIso };
  });
  return buildStatus(db, state, timezone);
}

function pickSpacingMs(range?: readonly [number, number]): number {
  const min = Math.max(0, Math.floor(range ? range[0] : LINKEDIN_PACING_MIN_MS));
  const max = Math.max(min, Math.floor(range ? range[1] : LINKEDIN_PACING_MAX_MS));
  if (min === max) return min;
  return randomInt(min, max + 1);
}

/**
 * Checks read-only policy, 7-day local cache, pause state, daily cap, and
 * atomically reserves a paced slot for a live LinkedIn MCP read.
 */
export function prepareLinkedInRead(
  db: DatabaseSync,
  tool: string,
  args: unknown,
  options: PrepareLinkedInReadOptions = {},
): PrepareLinkedInReadResult {
  if (!isLinkedInToolAllowed(tool)) {
    return { kind: "blocked", message: LINKEDIN_WRITE_BLOCKED_MESSAGE };
  }
  if (isLinkedInUtilityTool(tool)) {
    return { kind: "bypass" };
  }

  ensureLinkedInGuardTables(db);
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const timezone = resolveTimezone(db);
  const dayKey = localDayKey(now, timezone);
  const cacheKey = normalizeLinkedInCacheKey(tool, args);

  return inImmediateTx(db, (): PrepareLinkedInReadResult => {
    const state = readOrInitState(db, dayKey, nowIso);

    db.prepare("DELETE FROM linkedin_read_cache WHERE expires_at <= ?").run(nowMs);

    const cached = db
      .prepare("SELECT payload FROM linkedin_read_cache WHERE cache_key = ? AND expires_at > ?")
      .get(cacheKey, nowMs) as { payload?: string } | undefined;
    if (typeof cached?.payload === "string") {
      try {
        const parsed = JSON.parse(cached.payload) as unknown;
        db.prepare(
          `UPDATE linkedin_guard_state
             SET cached_count = cached_count + 1, updated_at = ?
           WHERE id = 1`,
        ).run(nowIso);
        const nextState = { ...state, cached_count: state.cached_count + 1 };
        return { kind: "cached", result: parsed, status: buildStatus(db, nextState, timezone) };
      } catch {
        db.prepare("DELETE FROM linkedin_read_cache WHERE cache_key = ?").run(cacheKey);
      }
    }

    if (state.paused === 1) {
      const status = buildStatus(db, state, timezone);
      const detail = state.pause_reason ? ` (${state.pause_reason})` : "";
      return {
        kind: "paused",
        message: `LinkedIn reads are auto-paused${detail}. Check your LinkedIn session and click Resume in ORIN Settings before continuing.`,
        status,
      };
    }

    const dailyCap = parseDailyCap(readSetting(db, LINKEDIN_DAILY_CAP_KEY));
    if (state.live_count >= dailyCap) {
      const status = buildStatus(db, state, timezone);
      return {
        kind: "cap_reached",
        message: `Daily LinkedIn read limit reached (${state.live_count}/${dailyCap}). Wait until tomorrow or raise the slider (max ${LINKEDIN_MAX_DAILY_CAP}/day) in ORIN Settings.`,
        status,
      };
    }

    const spacing = pickSpacingMs(options.pacingRangeMs);
    const waitMs = state.last_live_at > 0 ? Math.max(0, state.last_live_at + spacing - nowMs) : 0;
    const scheduledLiveAt = nowMs + waitMs;

    db.prepare(
      `UPDATE linkedin_guard_state
         SET live_count = live_count + 1, last_live_at = ?, updated_at = ?
       WHERE id = 1`,
    ).run(scheduledLiveAt, nowIso);

    const nextState = {
      ...state,
      live_count: state.live_count + 1,
      last_live_at: scheduledLiveAt,
    };
    return { kind: "allow", cacheKey, waitMs, status: buildStatus(db, nextState, timezone) };
  });
}

function extractResultText(result: unknown): string {
  if (typeof result === "string") return result;
  if (!result || typeof result !== "object") return "";
  const rec = result as Record<string, unknown>;
  const parts: string[] = [];
  if (Array.isArray(rec.content)) {
    for (const block of rec.content) {
      if (block && typeof block === "object" && typeof (block as Record<string, unknown>).text === "string") {
        parts.push((block as Record<string, unknown>).text as string);
      }
    }
  }
  if (typeof rec.message === "string") parts.push(rec.message);
  if (typeof rec.error === "string") parts.push(rec.error);
  return parts.join("\n");
}

export function detectLinkedInChallenge(text: string, isError: boolean): string | null {
  const sample = text.trim();
  if (!sample) return null;
  if (isError) {
    const match = ERROR_SIGNAL_RE.exec(sample);
    return match ? `LinkedIn returned a protection/auth signal ("${match[0]}")` : null;
  }
  if (sample.length <= 2000) {
    const match = STRICT_SIGNAL_RE.exec(sample);
    return match ? `LinkedIn returned a protection/auth signal ("${match[0]}")` : null;
  }
  const headMatch = LONG_BODY_SIGNAL_RE.exec(sample.slice(0, 1500));
  return headMatch ? `LinkedIn returned a protection/auth signal ("${headMatch[0]}")` : null;
}

/**
 * Inspects an upstream LinkedIn MCP response: trips auto-pause on rate-limit,
 * checkpoint, or expired-session signals, and otherwise caches successful reads for 7 days.
 */
export function recordLinkedInResult(
  db: DatabaseSync,
  input: RecordLinkedInResultInput,
): { readonly paused: boolean; readonly reason?: string } {
  ensureLinkedInGuardTables(db);
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const hasError = Boolean(input.isError || input.rpcErrorMessage);
  const combinedText = [input.rpcErrorMessage ?? "", extractResultText(input.result)].filter(Boolean).join("\n");
  const signal = detectLinkedInChallenge(combinedText, hasError);

  const shouldRollback = hasError && input.rollbackOnError !== false;
  if (signal !== null) {
    if (shouldRollback && !RATE_LIMIT_OR_BLOCK_RE.test(signal)) {
      releaseLinkedInSlot(db, now);
    }
    pauseLinkedInGuard(db, signal, now);
    return { paused: true, reason: signal };
  }

  if (shouldRollback) {
    releaseLinkedInSlot(db, now);
    return { paused: false };
  }

  if (!hasError && input.cacheKey && input.result !== undefined) {
    try {
      const payload = JSON.stringify(input.result);
      db.prepare(
        `INSERT INTO linkedin_read_cache (cache_key, tool, payload, fetched_at, expires_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE
           SET tool = excluded.tool,
               payload = excluded.payload,
               fetched_at = excluded.fetched_at,
               expires_at = excluded.expires_at`,
      ).run(input.cacheKey, input.tool.trim().toLowerCase(), payload, nowMs, nowMs + LINKEDIN_CACHE_TTL_MS);
    } catch {
      // Cache persistence failure should never break returning a valid read result.
    }
  }

  return { paused: false };
}
