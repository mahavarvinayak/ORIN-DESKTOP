import { t } from "./i18n";

export type RemoteAccessStepId = "computer" | "account" | "relay" | "route" | "network" | "reach" | "app" | "signin" | "version";
export type RemoteAccessStepResult = "ok" | "failed" | "unchecked";

export interface RemoteAccessStep {
  id: RemoteAccessStepId;
  label: string;
  result: RemoteAccessStepResult;
  reason: string;
}

export interface RemoteAccessDiagnosis {
  headline: string;
  steps: RemoteAccessStep[];
  next: string[];
  facts: Array<[string, string]>;
  failed: boolean;
}

export interface RemoteAccessFacts {
  account: unknown;
  companion: unknown;
  setupTimedOut?: boolean;
  appVersion?: string | null;
  accountWanted?: boolean;
}

export function diagnoseRemoteAccess(_facts: RemoteAccessFacts): RemoteAccessDiagnosis {
  return {
    headline: t("remote.diagnosis.allClear"),
    steps: [],
    next: [],
    facts: [],
    failed: false,
  };
}

const MARK = { ok: "remote.diagnosis.mark.ok", failed: "remote.diagnosis.mark.failed", unchecked: "remote.diagnosis.mark.unchecked" } as const;

export const remoteAccessStepMark = (result: RemoteAccessStepResult): string => t(MARK[result]);

export function remoteAccessDiagnosisText(diagnosis: RemoteAccessDiagnosis): string {
  return [
    t("remote.diagnosis.copyTitle", { headline: diagnosis.headline }),
    "",
    ...diagnosis.steps.map((step) => `${step.label}: ${remoteAccessStepMark(step.result)} · ${step.reason}`),
    ...(diagnosis.next.length ? ["", ...diagnosis.next.map((line) => `- ${line}`)] : []),
    "",
    ...diagnosis.facts.map(([key, value]) => `${key}: ${value}`),
  ].join("\n");
}
