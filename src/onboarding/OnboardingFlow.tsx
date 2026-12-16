import { useEffect, useMemo, useReducer, useRef, useState, type Dispatch } from "react";
import { cn } from "@/lib/cn";
import { PRIMARY_BUTTON, QUIET_BUTTON } from "./steps/step-ui";
import { ProgressRail, RAIL_STEPS, type RailStatus, type RailStepId } from "./ProgressRail";
import {
  clearDraft, defaultDraftStorage, draftReducer, loadDraft, saveDraft,
  type DraftStorage, type OnboardingAction, type OnboardingDraft, type OnboardingStep, type StepOutcome,
} from "./state";
import { WelcomeStep } from "./WelcomeStep";
import { AGENT_PROVIDERS, AgentStep, type AgentProviderId } from "./steps/AgentStep";
import { EmailStep, type EmailMode } from "./steps/EmailStep";
import { IcpStep } from "./steps/IcpStep";
import { InstallerStep } from "./steps/InstallerStep";
import { LicenseStep } from "./steps/LicenseStep";
import { LinkedInStep } from "./steps/LinkedInStep";
import { SummaryStep, type SummaryDestination } from "./steps/SummaryStep";

function railStepFor(step: OnboardingStep): RailStepId {
  if (step === "summary") return "done";
  if (step === "welcome" || step === "installer") return "installer";
  return step;
}

function railStatus(outcome: StepOutcome): RailStatus {
  switch (outcome) {
    case "done": return "done";
    case "skipped": return "skipped";
    case "error": return "error";
    case "todo": return "todo";
  }
}

function railStatuses(draft: OnboardingDraft): Partial<Record<RailStepId, RailStatus>> {
  return {
    license: railStatus(draft.outcomes.license),
    installer: railStatus(draft.outcomes.installer),
    icp: railStatus(draft.outcomes.icp),
    agent: railStatus(draft.outcomes.agent),
    linkedin: railStatus(draft.outcomes.linkedin),
    email: railStatus(draft.outcomes.email),
    done: draft.outcomes.summary === "done" ? "done" : "todo",
  };
}

function agentProvider(value: string | undefined): AgentProviderId | null {
  return AGENT_PROVIDERS.find((provider) => provider.id === value)?.id ?? null;
}

function emailMode(value: string | undefined): EmailMode {
  return value === "smtp" ? "smtp" : "composio";
}

function destinationRoute(destination: SummaryDestination): string {
  return destination === "crm" ? "/crm" : "/";
}

function navigate(route: string): void {
  if (typeof window === "undefined") return;
  window.history.pushState(null, "", route);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function StepBody({ draft, dispatch, onFinish, onNavigate }: {
  draft: OnboardingDraft;
  dispatch: Dispatch<OnboardingAction>;
  onFinish?: (draft: OnboardingDraft, outcome: "done" | "later") => void;
  onNavigate: (route: string) => void;
}) {
  const back = () => dispatch({ type: "back" });
  const next = () => dispatch({ type: "next" });
  const skip = () => dispatch({ type: "skip" });

  switch (draft.step) {
    case "icp":
      return (
        <IcpStep
          profile={draft.icp}
          onChange={(profile) => dispatch({ type: "icp", profile })}
          onNext={next}
          onSkip={skip}
          onBack={back}
        />
      );
    case "license":
      return (
        <LicenseStep
          licenseKey={draft.answers["license.key"] ?? ""}
          onChange={(key) => dispatch({ type: "answer", field: "license.key", value: key })}
          onNext={next}
          onSkip={skip}
        />
      );
    case "installer":
      return null;
    case "agent":
      return (
        <AgentStep
          provider={agentProvider(draft.answers["agent.provider"])}
          instanceId={draft.answers["agent.instance"] ?? null}
          onSelect={(selection) => {
            dispatch({ type: "answer", field: "agent.provider", value: selection.provider });
            dispatch({ type: "answer", field: "agent.instance", value: selection.instanceId });
            dispatch({ type: "answer", field: "agent.name", value: selection.name });
          }}
          onNext={next}
          onSkip={skip}
          onBack={back}
        />
      );
    case "linkedin":
      return <LinkedInStep onNext={next} onSkip={skip} onBack={back} />;
    case "email":
      return (
        <EmailStep
          mode={emailMode(draft.answers["email.mode"])}
          address={draft.answers["email.address"] ?? ""}
          onModeChange={(mode) => dispatch({ type: "answer", field: "email.mode", value: mode })}
          onAddressChange={(address) => dispatch({ type: "answer", field: "email.address", value: address })}
          onNext={next}
          onSkip={skip}
          onBack={back}
        />
      );
    case "summary": {
      const finished = (destination: SummaryDestination) => {
        const completed = draftReducer(draft, { type: "complete" });
        dispatch({ type: "complete" });
        onFinish?.(completed, "done");
        onNavigate(destinationRoute(destination));
      };
      return (
        <SummaryStep
          draft={draft}
          onFinished={finished}
          onBack={back}
          onStartOver={() => dispatch({ type: "reset" })}
        />
      );
    }
    case "welcome":
      return null;
  }
}

export interface OnboardingFlowProps {
  initialDraft?: OnboardingDraft;
  storage?: DraftStorage;
  onFinish?: (draft: OnboardingDraft, outcome: "done" | "later") => void;
  onNavigate?: (route: string) => void;
  className?: string;
}

/** The onboarding shell: step state machine, rail, autosave, and each step's panel. */
export function OnboardingFlow({ initialDraft, storage, onFinish, onNavigate, className }: OnboardingFlowProps) {
  const store = useMemo(() => storage ?? defaultDraftStorage(), [storage]);
  const [draft, dispatch] = useReducer(draftReducer, store, (draftStorage) => initialDraft ?? loadDraft(draftStorage));
  const shell = useRef<HTMLDivElement>(null);
  const previousStep = useRef<OnboardingStep>(draft.step);
  const [confirmExit, setConfirmExit] = useState(false);
  const keepSettingUp = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => { saveDraft(draft, store); }, [draft, store]);

  useEffect(() => {
    if (previousStep.current === draft.step) return;
    previousStep.current = draft.step;
    shell.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [draft.step]);

  const canExitWithEscape = draft.outcomes.license === "done" && draft.outcomes.installer === "done" && draft.step !== "license" && draft.step !== "installer";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!canExitWithEscape) return;
      event.preventDefault();
      setConfirmExit((open) => {
        if (open) return false;
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        return true;
      });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [canExitWithEscape]);

  useEffect(() => {
    if (confirmExit) keepSettingUp.current?.focus();
    else returnFocus.current?.focus();
  }, [confirmExit]);

  const leave = () => {
    setConfirmExit(false);
    onFinish?.(draft, "later");
    (onNavigate ?? navigate)("/");
  };

  return (
    <div ref={shell} className={cn("flex min-h-full w-full bg-app text-ink", className)} data-onboarding-step={draft.step}>
      {draft.step === "installer" ? (
        <InstallerStep
          onComplete={() => dispatch({ type: "next" })}
        />
      ) : draft.step === "welcome" ? (
        <div className="flex min-h-full w-full items-center justify-center px-4 py-10 sm:px-6 sm:py-16">
          <div className="w-full max-w-[560px]">
            <WelcomeStep
              onPrimary={() => dispatch({ type: "next" })}
              onSecondary={() => dispatch({ type: "skipAll" })}
              error={draft.error}
            />
          </div>
        </div>
      ) : (
        <div className="flex min-h-full w-full">
          <aside className="hidden w-[220px] shrink-0 border-e border-hairline px-6 py-10 min-[1100px]:block">
            <p className="text-[13px] font-medium text-ink">Setup</p>
            <ProgressRail current={railStepFor(draft.step)} statuses={railStatuses(draft)} className="mt-6" />
          </aside>
          <main className="flex min-h-full min-w-0 flex-1 items-start justify-center px-4 py-10 sm:px-6 sm:py-16">
            <div className="w-full min-w-0 max-w-[560px] outline-none">
              {draft.step === "summary" ? null : (
                <p className="mb-1 text-[12px] leading-4 text-ink-tertiary">
                  Step {Math.max(1, RAIL_STEPS.findIndex((s) => s.id === railStepFor(draft.step)) + 1)} of {RAIL_STEPS.length}
                </p>
              )}
              {draft.error ? <p role="alert" className="mb-3 text-[13px] leading-[18px] text-danger">{draft.error}</p> : null}
              <StepBody
                draft={draft}
                dispatch={dispatch}
                onFinish={(completed, outcome) => {
                  if (outcome === "done") clearDraft(store);
                  onFinish?.(completed, outcome);
                }}
                onNavigate={onNavigate ?? navigate}
              />
            </div>
          </main>
        </div>
      )}
      {confirmExit ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/20 px-4"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setConfirmExit(false); }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="orin-exit-title"
            aria-describedby="orin-exit-body"
            className="w-full max-w-[400px] rounded-xl border border-hairline bg-app p-5 shadow-lg"
          >
            <h2 id="orin-exit-title" className="text-[16px] font-medium text-ink">Leave setup?</h2>
            <p id="orin-exit-body" className="mt-1.5 text-[13px] leading-[18px] text-ink-secondary">
              Your answers are saved on this computer. You can pick up where you left off.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button ref={keepSettingUp} type="button" className={QUIET_BUTTON} onClick={() => setConfirmExit(false)}>
                Keep setting up
              </button>
              <button type="button" className={PRIMARY_BUTTON} onClick={leave}>
                Exit setup
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
