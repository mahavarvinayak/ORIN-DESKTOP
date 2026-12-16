// Owner/admin API for finishing ORIN onboarding. A client session never reaches this: request-auth denies any route
// not on its allow-list.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getCrmService } from "../crm/service.ts";
import { editionStatus } from "../enterprise.ts";
import { orinHome } from "../hardware-id.ts";
import { ownerOrAdmin } from "../request-auth.ts";
import { PASS, type RouteHandler } from "./pass.ts";

function touchOnboardingMarker(completedAt: string): void {
  try {
    const home = orinHome();
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, ".onboarding-complete"), `${completedAt}\n`, "utf8");
  } catch {
    // Marker is only a splash-screen hint; SQLite remains the source of truth.
  }
}

const PATH = "/api/onboarding/complete";
const STATUS_PATH = "/api/onboarding/status";
const SETTING_KEY = "onboarding_state";
const MAX_BODY_BYTES = 16_000;
const MAX_HINTS = 100;
const MAX_HINT_LENGTH = 60;
const MAX_ICP_SUMMARY = 2_000;
const MAX_TIMESTAMP = 40;

export interface OnboardingState {
  completedAt: string;
  version: number;
  hintsSeen: string[];
  icpSummary: string;
}

type ParsedState =
  | { ok: true; value: OnboardingState }
  | { ok: false; errors: Record<string, string> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The state saved by an earlier call, so a later call can fill what its body leaves out. */
function storedState(value: string | undefined): OnboardingState | null {
  if (value === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const completedAt = typeof parsed.completedAt === "string" ? parsed.completedAt : "";
  const version = typeof parsed.version === "number" && Number.isInteger(parsed.version) ? parsed.version : 0;
  const hintsSeen = Array.isArray(parsed.hintsSeen)
    ? parsed.hintsSeen.filter((hint): hint is string => typeof hint === "string")
    : [];
  const icpSummary = typeof parsed.icpSummary === "string" ? parsed.icpSummary : "";
  return { completedAt, version, hintsSeen, icpSummary };
}

function stringList(value: unknown, field: string, errors: Record<string, string>): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_HINTS) {
    errors[field] = `must be an array of at most ${MAX_HINTS} hints`;
    return null;
  }
  const hints: string[] = [];
  for (const item of value) {
    const hint = typeof item === "string" ? item.trim() : "";
    if (!hint || hint.length > MAX_HINT_LENGTH) {
      errors[field] = `each hint must be 1 to ${MAX_HINT_LENGTH} characters`;
      return null;
    }
    hints.push(hint);
  }
  return [...new Set(hints)];
}

function parseState(body: unknown, previous: OnboardingState | null, now: string): ParsedState {
  if (!isRecord(body)) return { ok: false, errors: { body: "must be a JSON object" } };
  const errors: Record<string, string> = {};

  let version = previous?.version ?? 0;
  if ("version" in body) {
    const value = body.version;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1000) {
      errors.version = "must be an integer from 0 to 1000";
    } else {
      version = value;
    }
  }

  let hintsSeen = previous?.hintsSeen ?? [];
  if ("hintsSeen" in body) {
    const parsed = stringList(body.hintsSeen, "hintsSeen", errors);
    if (parsed !== null) hintsSeen = parsed;
  }

  let icpSummary = previous?.icpSummary ?? "";
  if ("icpSummary" in body) {
    const value = body.icpSummary;
    if (typeof value !== "string" || value.length > MAX_ICP_SUMMARY) {
      errors.icpSummary = `must be a string of at most ${MAX_ICP_SUMMARY} characters`;
    } else {
      icpSummary = value;
    }
  }

  let completedAt = previous?.completedAt || now;
  if ("completedAt" in body) {
    const value = typeof body.completedAt === "string" ? body.completedAt.trim() : "";
    if (!value || value.length > MAX_TIMESTAMP) {
      errors.completedAt = `must be a 1 to ${MAX_TIMESTAMP} character timestamp`;
    } else {
      completedAt = value;
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { completedAt, version, hintsSeen, icpSummary } };
}

export const onboardingRoutes: RouteHandler = async ({ req, res, path, method, auth, json, readBody }) => {
  if (path !== PATH && path !== STATUS_PATH) return PASS;
  if (!ownerOrAdmin(auth)) return json(res, 403, { error: "forbidden" });
  // callRoute's fake res has no setHeader; the real ServerResponse always does.
  if (typeof res.setHeader === "function") res.setHeader("Cache-Control", "no-store");

  if (path === STATUS_PATH) {
    if (method !== "GET") return json(res, 405, { error: "method not allowed" });
    const settings = getCrmService().repositories.settings;
    const state = storedState(settings.get(SETTING_KEY)?.value);
    const licensed = editionStatus().edition === "enterprise";
    const onboardingCompleted = Boolean(state?.completedAt);
    if (onboardingCompleted && state?.completedAt) touchOnboardingMarker(state.completedAt);
    return json(res, 200, { licensed, onboardingCompleted, state });
  }

  if (method !== "POST") return json(res, 405, { error: "method not allowed" });
  if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return json(res, 415, { error: "content-type must be application/json" });
  }

  const settings = getCrmService().repositories.settings;
  const previous = storedState(settings.get(SETTING_KEY)?.value);
  const parsed = parseState(await readBody(req, MAX_BODY_BYTES), previous, new Date().toISOString());
  if (!parsed.ok) return json(res, 400, { error: "invalid onboarding state", errors: parsed.errors });
  settings.set(SETTING_KEY, JSON.stringify(parsed.value));
  if (parsed.value.completedAt) touchOnboardingMarker(parsed.value.completedAt);
  return json(res, 200, parsed.value);
};
