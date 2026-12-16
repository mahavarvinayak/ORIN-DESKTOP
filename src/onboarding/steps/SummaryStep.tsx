import { useState, type ReactNode } from "react";
import { WELCOME_VERSION } from "@/lib/onboarding";
import { COMPANY_SIZES, type IcpProfile } from "../icp-types";
import { completeOnboarding } from "../onboarding-api";
import type { OnboardingDraft, StepOutcome } from "../state";
import { agentProviderName } from "./AgentStep";
import { emailModeLabel } from "./EmailStep";
import { PRIMARY_BUTTON, QUIET_BUTTON, Spinner, StepActions } from "./step-ui";

/** Where a finished setup sends the person: home to start with ORIN, or the CRM to work the pipeline. */
export type SummaryDestination = "home" | "crm";

export interface SummaryStepProps {
  draft: OnboardingDraft;
  onFinished: (destination: SummaryDestination) => void;
  onBack?: () => void;
  onStartOver?: () => void;
}

interface FinishFailure {
  destination: SummaryDestination;
  message: string;
}

function maskKey(key: string): string {
  const tail = key.trim().slice(-4);
  return tail ? `•••• ${tail}` : "••••";
}

function companySizeLabel(size: IcpProfile["companySize"]): string | null {
  return COMPANY_SIZES.find((option) => option.value === size)?.label ?? null;
}

function icpSummary(profile: IcpProfile): string {
  const size = companySizeLabel(profile.companySize);
  return [
    ...profile.roles,
    ...profile.industries,
    ...(size ? [size] : []),
    ...profile.geography,
  ].join(", ");
}

function IcpSummary({ profile }: { profile: IcpProfile }) {
  const size = companySizeLabel(profile.companySize);
  const chips = [
    ...profile.roles.map((value) => ({ group: "role", value })),
    ...profile.industries.map((value) => ({ group: "industry", value })),
    ...profile.geography.map((value) => ({ group: "geography", value })),
    ...profile.triggers.map((value) => ({ group: "trigger", value })),
  ];
  if (chips.length === 0 && !size) return <span className="text-ink-tertiary">Not set</span>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {size ? <span className="ui-chip bg-ink/[0.06] text-ink-secondary">{size}</span> : null}
      {chips.map((chip) => (
        <span key={`${chip.group}:${chip.value}`} className="ui-chip border border-hairline text-ink-secondary">{chip.value}</span>
      ))}
    </span>
  );
}

function Row({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  return (
    <li data-summary-row={name} className="flex items-start justify-between gap-4 border-b border-hairline px-4 py-3 text-[13px] last:border-b-0">
      <span className="shrink-0 pt-0.5 text-ink">{label}</span>
      <span className="min-w-0 text-end text-ink-secondary">{children}</span>
    </li>
  );
}

/** A skipped step says so, even when a half-finished answer is still sitting in the draft. */
function settled(outcome: StepOutcome, value: ReactNode): ReactNode {
  return outcome === "skipped" ? "Skipped" : value;
}

export function SummaryStep({ draft, onFinished, onBack, onStartOver }: SummaryStepProps) {
  const [saving, setSaving] = useState<SummaryDestination | null>(null);
  const [failure, setFailure] = useState<FinishFailure | null>(null);
  const agent = draft.answers["agent.name"] ?? agentProviderName(draft.answers["agent.provider"]);
  const licenseKey = draft.answers["license.key"] ?? "";
  const emailAddress = draft.answers["email.address"] ?? "";
  const emailMode = draft.answers["email.mode"];

  const finish = async (destination: SummaryDestination) => {
    if (saving !== null) return;
    setFailure(null);
    setSaving(destination);
    const result = await completeOnboarding({
      completedAt: new Date().toISOString(),
      version: WELCOME_VERSION,
      icpSummary: icpSummary(draft.icp),
    });
    setSaving(null);
    if (result.ok) {
      onFinished(destination);
      return;
    }
    setFailure({ destination, message: result.error });
  };

  const label = (destination: SummaryDestination, idle: string) => (saving === destination ? "Saving…" : idle);

  return (
    <section aria-labelledby="orin-summary-title">
      <h1 id="orin-summary-title" tabIndex={-1} className="text-[24px] font-medium leading-[1.2] tracking-[-0.01em] text-ink outline-none">You&apos;re set</h1>
      <p className="mt-2 max-w-[440px] text-[14px] leading-5 text-ink-secondary">
        Review the setup, then start. You can change any of it later in Settings.
      </p>

      <ul className="mt-6 rounded-xl border border-hairline">
        <Row name="icp" label="Ideal customer">{settled(draft.outcomes.icp, <IcpSummary profile={draft.icp} />)}</Row>
        <Row name="license" label="License">
          {settled(draft.outcomes.license,
            licenseKey ? <span className="font-mono">{maskKey(licenseKey)}</span>
              : draft.outcomes.license === "done" ? "Activated" : "Not activated")}
        </Row>
        <Row name="agent" label="Agent">{settled(draft.outcomes.agent, agent ?? "Not chosen")}</Row>
        <Row name="linkedin" label="LinkedIn">
          {settled(draft.outcomes.linkedin, draft.outcomes.linkedin === "done" ? "Connected" : "Not connected")}
        </Row>
        <Row name="email" label="Email">
          {settled(draft.outcomes.email,
            emailAddress ? `${emailModeLabel(emailMode)} · ${emailAddress}` : "Not connected")}
        </Row>
      </ul>

      <StepActions>
        {onBack ? <button type="button" className={QUIET_BUTTON} onClick={onBack} disabled={saving !== null}>Back</button> : null}
        <button
          type="button"
          className={PRIMARY_BUTTON}
          onClick={() => { void finish("home"); }}
          disabled={saving !== null}
          aria-busy={saving === "home"}
        >
          {saving === "home" ? <span className="flex items-center gap-2"><Spinner />{label("home", "Start with ORIN")}</span> : "Start with ORIN"}
        </button>
        <button
          type="button"
          className={QUIET_BUTTON}
          onClick={() => { void finish("crm"); }}
          disabled={saving !== null}
          aria-busy={saving === "crm"}
        >
          {saving === "crm" ? <span className="flex items-center gap-2"><Spinner />{label("crm", "Open CRM")}</span> : "Open CRM"}
        </button>
      </StepActions>

      {failure ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-2 text-[13px] leading-[18px] text-danger">
          <span>{failure.message}</span>
          <button type="button" className={QUIET_BUTTON} onClick={() => { void finish(failure.destination); }} disabled={saving !== null}>
            Retry
          </button>
        </div>
      ) : null}

      {onStartOver ? (
        <button
          type="button"
          onClick={onStartOver}
          disabled={saving !== null}
          className="mt-6 rounded text-[13px] text-ink-tertiary transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus disabled:opacity-50"
        >
          Start over
        </button>
      ) : null}
    </section>
  );
}
