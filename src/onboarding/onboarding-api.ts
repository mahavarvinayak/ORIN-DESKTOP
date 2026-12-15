/** The summary step's link to the server's `/api/onboarding/complete`, and the state it reads back. */

import { serverFetch } from "@/lib/relay-server";

export interface OnboardingState {
  completedAt: string;
  version: number;
  hintsSeen: string[];
  icpSummary: string;
}

export interface OnboardingCompleteInput {
  completedAt: string;
  version: number;
  hintsSeen?: string[];
  icpSummary: string;
}

export type OnboardingCompleteResult =
  | { ok: true; state: OnboardingState }
  | { ok: false; error: string };

const UNREACHABLE = "Couldn't reach the server. Check your connection and try again.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function stateOf(body: unknown, fallback: OnboardingCompleteInput): OnboardingState {
  if (!isRecord(body)) return { ...fallback, hintsSeen: fallback.hintsSeen ?? [] };
  return {
    completedAt: typeof body.completedAt === "string" ? body.completedAt : fallback.completedAt,
    version: typeof body.version === "number" ? body.version : fallback.version,
    hintsSeen: Array.isArray(body.hintsSeen)
      ? body.hintsSeen.filter((hint): hint is string => typeof hint === "string")
      : (fallback.hintsSeen ?? []),
    icpSummary: typeof body.icpSummary === "string" ? body.icpSummary : fallback.icpSummary,
  };
}

function detailOf(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const errors = body.errors;
  if (isRecord(errors)) {
    for (const [field, message] of Object.entries(errors)) {
      if (typeof message === "string") return `${field} ${message}`;
    }
  }
  return typeof body.error === "string" ? body.error : null;
}

export async function completeOnboarding(input: OnboardingCompleteInput): Promise<OnboardingCompleteResult> {
  try {
    const response = await serverFetch("/api/onboarding/complete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      return {
        ok: false,
        error: `Couldn't finish onboarding. ${detailOf(body) ?? `The server answered ${response.status}.`}`,
      };
    }
    return { ok: true, state: stateOf(body, input) };
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}
