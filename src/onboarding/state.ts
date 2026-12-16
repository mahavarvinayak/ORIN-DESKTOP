/** The onboarding draft: where the person is, what each step settled, and the answers so far. */

import { createEmptyIcpProfile, parseIcpProfile, type IcpProfile } from "./icp-types";

export const ONBOARDING_STEPS = ["license", "installer", "welcome", "icp", "agent", "linkedin", "email", "summary"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export type StepOutcome = "todo" | "done" | "skipped" | "error";

export const DRAFT_FIELDS = [
  "icp.summary", "license.key", "agent.name", "agent.provider", "agent.instance",
  "linkedin.profile", "linkedin.status", "email.address", "email.mode", "email.status",
] as const;
export type DraftField = (typeof DRAFT_FIELDS)[number];

export interface OnboardingDraft {
  step: OnboardingStep;
  outcomes: Record<OnboardingStep, StepOutcome>;
  answers: Partial<Record<DraftField, string>>;
  icp: IcpProfile;
  error?: string;
}

export type OnboardingAction =
  | { type: "go"; step: OnboardingStep }
  | { type: "next" }
  | { type: "back" }
  | { type: "skip" }
  | { type: "skipAll" }
  | { type: "complete" }
  | { type: "fail"; message: string }
  | { type: "answer"; field: DraftField; value: string }
  | { type: "icp"; profile: IcpProfile }
  | { type: "reset" };

export const STEP_FIELD: Partial<Record<OnboardingStep, DraftField>> = {
  icp: "icp.summary",
  license: "license.key",
  agent: "agent.name",
  linkedin: "linkedin.profile",
  email: "email.address",
};

export function createInitialDraft(): OnboardingDraft {
  return {
    step: "license",
    outcomes: { license: "todo", installer: "todo", welcome: "todo", icp: "todo", agent: "todo", linkedin: "todo", email: "todo", summary: "todo" },
    answers: {},
    icp: createEmptyIcpProfile(),
  };
}

export function stepIndex(step: OnboardingStep): number {
  return ONBOARDING_STEPS.indexOf(step);
}

/** The first step has nowhere to go back to; the summary has nothing left to skip. */
export function canGoBack(draft: OnboardingDraft): boolean {
  return draft.step !== "license" && draft.step !== "installer";
}

export function canSkip(draft: OnboardingDraft): boolean {
  return draft.step !== "summary" && draft.step !== "license" && draft.step !== "installer";
}

function withOutcome(draft: OnboardingDraft, step: OnboardingStep, outcome: StepOutcome): Record<OnboardingStep, StepOutcome> {
  return { ...draft.outcomes, [step]: outcome };
}

function advance(draft: OnboardingDraft, outcome: Exclude<StepOutcome, "todo" | "error">): OnboardingDraft {
  const index = stepIndex(draft.step);
  const next = ONBOARDING_STEPS[Math.min(index + 1, ONBOARDING_STEPS.length - 1)];
  return { ...draft, step: next, outcomes: withOutcome(draft, draft.step, outcome), error: undefined };
}

export function draftReducer(draft: OnboardingDraft, action: OnboardingAction): OnboardingDraft {
  switch (action.type) {
    case "go": {
      if (action.step === draft.step) return draft;
      const targetIdx = stepIndex(action.step);
      if (draft.outcomes.license !== "done" && targetIdx > stepIndex("license")) return draft;
      if (draft.outcomes.installer !== "done" && targetIdx > stepIndex("installer")) return draft;
      return { ...draft, step: action.step, error: undefined };
    }
    case "next":
      return advance(draft, "done");
    case "back": {
      if (!canGoBack(draft)) return draft;
      const previous = ONBOARDING_STEPS[Math.max(0, stepIndex(draft.step) - 1)];
      return { ...draft, step: previous, error: undefined };
    }
    case "skip":
      if (!canSkip(draft)) return draft;
      return advance(draft, "skipped");
    case "skipAll": {
      if (draft.outcomes.license !== "done" || draft.outcomes.installer !== "done") return draft;
      const outcomes = { ...draft.outcomes };
      for (const step of ONBOARDING_STEPS) {
        if (step !== "summary" && outcomes[step] !== "done") outcomes[step] = "skipped";
      }
      return { ...draft, step: "summary", outcomes, error: undefined };
    }
    case "complete": {
      if (draft.step === "summary") return { ...draft, outcomes: withOutcome(draft, "summary", "done"), error: undefined };
      return advance(draft, "done");
    }
    case "fail":
      return { ...draft, outcomes: withOutcome(draft, draft.step, "error"), error: action.message };
    case "answer":
      return { ...draft, answers: { ...draft.answers, [action.field]: action.value } };
    case "icp":
      return { ...draft, icp: action.profile };
    case "reset":
      return createInitialDraft();
  }
}

export const DRAFT_STORAGE_KEY = "orin.onboarding.draft.v1";

/** The slice of Web Storage the draft needs, so a test can hand in its own. */
export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function createMemoryStorage(): DraftStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

const fallbackStorage = createMemoryStorage();

/** localStorage where it is usable, an in-memory store otherwise (private mode, no window, storage disabled). */
export function defaultDraftStorage(): DraftStorage {
  try {
    if (typeof window === "undefined") return fallbackStorage;
    const storage = window.localStorage;
    const probe = "__orin_storage_probe__";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    return fallbackStorage;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStep(value: unknown): value is OnboardingStep {
  return typeof value === "string" && (ONBOARDING_STEPS as readonly string[]).includes(value);
}

function isOutcome(value: unknown): value is StepOutcome {
  return value === "todo" || value === "done" || value === "skipped" || value === "error";
}

function isField(value: unknown): value is DraftField {
  return typeof value === "string" && (DRAFT_FIELDS as readonly string[]).includes(value);
}

export function parseDraft(raw: string): OnboardingDraft | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || !isStep(value.step)) return null;
  const draft = createInitialDraft();
  draft.step = value.step;
  if (isRecord(value.outcomes)) {
    for (const step of ONBOARDING_STEPS) {
      const outcome = value.outcomes[step];
      if (isOutcome(outcome)) draft.outcomes[step] = outcome;
    }
  }
  if (isRecord(value.answers)) {
    for (const [field, answer] of Object.entries(value.answers)) {
      if (isField(field) && typeof answer === "string") draft.answers[field] = answer;
    }
  }
  const icp = parseIcpProfile(value.icp);
  if (icp) draft.icp = icp;
  if (typeof value.error === "string") draft.error = value.error;
  return draft;
}

export function loadDraft(storage: DraftStorage = defaultDraftStorage()): OnboardingDraft {
  try {
    const raw = storage.getItem(DRAFT_STORAGE_KEY);
    return raw ? parseDraft(raw) ?? createInitialDraft() : createInitialDraft();
  } catch {
    return createInitialDraft();
  }
}

export function saveDraft(draft: OnboardingDraft, storage: DraftStorage = defaultDraftStorage()): void {
  try {
    // Never persist the plaintext license key in browser localStorage.
    const { "license.key": _redacted, ...safeAnswers } = draft.answers;
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ ...draft, answers: safeAnswers }));
  } catch {
    // A full or blocked storage never stops the flow: the reducer keeps the draft in memory.
  }
}

export function clearDraft(storage: DraftStorage = defaultDraftStorage()): void {
  try {
    storage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
