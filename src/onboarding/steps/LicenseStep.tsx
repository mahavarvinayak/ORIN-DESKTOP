import { useState, useEffect, useRef } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { cn } from "@/lib/cn";
import { serverFetch } from "@/lib/relay-server";
import {
  FIELD_CLASS, PRIMARY_BUTTON, QUIET_BUTTON, FieldError, Spinner, StepActions, StepHeading,
} from "./step-ui";

export interface LicenseStepProps {
  licenseKey: string;
  onChange: (key: string) => void;
  onNext: () => void;
  onSkip?: () => void;
  onBack?: () => void;
}

type ActivationState = "idle" | "checking" | "active" | "grace" | "expired" | "invalid" | "error";

interface ActivationResult {
  status: "active" | "grace" | "expired" | "invalid" | "error";
  plan: string | null;
  seats: number | null;
  expiresAt: string | null;
  hardwareId: string | null;
}

const ACTIVATE_PATH = "/api/license/activate";

const text = (value: unknown): string | null => typeof value === "string" ? value : null;
const count = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

/** `HW-AB12-CD34-EF56-7890` as `HW-AB12-…-7890`: enough to recognize the computer, not the whole fingerprint. */
function maskHardwareId(id: string): string {
  const groups = id.split("-");
  return groups.length <= 2 ? id : `${groups[0]}-${groups[1]}-…-${groups[groups.length - 1]}`;
}

/** The server's answer, kept only when it has the shape this step knows how to show. */
function parseActivation(value: unknown): ActivationResult | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const status = record.status;
  if (status !== "active" && status !== "grace" && status !== "expired" && status !== "invalid" && status !== "error") return null;
  return { status, plan: text(record.plan), seats: count(record.seats), expiresAt: text(record.expiresAt), hardwareId: text(record.hardwareId) };
}

function detailsLine(result: ActivationResult | null): string | null {
  if (!result) return null;
  const parts = [
    result.plan,
    result.seats === null ? null : result.seats === 1 ? "1 seat" : `${result.seats} seats`,
    result.expiresAt === null ? null : `expires ${result.expiresAt}`,
    result.hardwareId === null ? null : `computer ${maskHardwareId(result.hardwareId)}`,
  ].filter((part): part is string => part !== null);
  return parts.length ? parts.join(" · ") : null;
}

function statusNote(state: ActivationState, result: ActivationResult | null): { tone: "status" | "alert" | "ok"; message: string; details: string | null } | null {
  switch (state) {
    case "idle":
      return null;
    case "checking":
      return { tone: "status", message: "Checking your license…", details: null };
    case "active":
      return { tone: "ok", message: "License active. This computer is licensed.", details: detailsLine(result) };
    case "grace":
      return { tone: "status", message: "Your license has expired, but it keeps working during the grace period. Renew it soon.", details: detailsLine(result) };
    case "expired":
      return { tone: "alert", message: "This license has expired. Renew it and enter your updated key to continue.", details: detailsLine(result) };
    case "invalid":
      return { tone: "alert", message: "This license isn't valid for this computer. Check the key and try again.", details: detailsLine(result) };
    case "error":
      return { tone: "alert", message: "Couldn't check the license on the server. Check your connection and try again.", details: detailsLine(result) };
  }
}

export function LicenseStep({ licenseKey, onChange, onNext, onBack }: LicenseStepProps) {
  const [revealed, setRevealed] = useState(false);
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<ActivationState>("idle");
  const [result, setResult] = useState<ActivationResult | null>(null);
  const runIdRef = useRef(0);
  const empty = licenseKey.trim().length === 0;
  const checking = state === "checking";
  const settled = state === "active" || state === "grace";

  useEffect(() => {
    runIdRef.current += 1;
    setState("idle");
    setResult(null);
    return () => {
      runIdRef.current += 1;
    };
  }, [licenseKey]);

  const activate = async () => {
    setTouched(true);
    if (empty || checking) return;
    const runId = ++runIdRef.current;
    setState("checking");
    setResult(null);
    try {
      const response = await serverFetch(ACTIVATE_PATH, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: licenseKey.trim() }),
      });
      const answer = parseActivation(await response.json().catch(() => null));
      if (runIdRef.current !== runId) return;
      setResult(answer);
      setState(answer?.status ?? "error");
    } catch {
      if (runIdRef.current !== runId) return;
      setResult(null);
      setState("error");
    }
  };

  const note = statusNote(state, result);

  return (
    <section aria-labelledby="orin-step-license-title" aria-busy={checking}>
      <StepHeading
        id="orin-step-license-title"
        title="Your license"
        body="Paste the key you were sent. ORIN checks it on this computer."
      />

      <div className="mt-6">
        <label htmlFor="orin-license-key" className="text-[13px] font-medium text-ink">License key</label>
        <div className="relative">
          <KeyRound className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-tertiary" aria-hidden="true" />
          <input
            id="orin-license-key"
            type={revealed ? "text" : "password"}
            value={licenseKey}
            autoComplete="off"
            spellCheck={false}
            placeholder="ORIN1.eyJ..."
            aria-invalid={touched && empty ? true : undefined}
            aria-describedby={touched && empty ? "orin-license-key-error" : undefined}
            disabled={checking}
            onChange={(event) => onChange(event.target.value)}
            onBlur={() => setTouched(true)}
            className={cn(FIELD_CLASS, "ps-9 pe-10 font-mono")}
          />
          <button
            type="button"
            onClick={() => setRevealed((current) => !current)}
            disabled={checking}
            aria-label={revealed ? "Hide license key" : "Show license key"}
            className="absolute inset-y-0 end-1 my-auto flex size-7 items-center justify-center rounded-md text-ink-secondary hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
          >
            {revealed ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          </button>
        </div>
        <FieldError id="orin-license-key-error" message={touched && empty ? "Enter your license key to activate ORIN." : undefined} />
      </div>

      {note ? (
        <div role={note.tone === "alert" ? "alert" : "status"} className={cn(
          "mt-3 rounded-lg border px-3 py-2 text-[13px] leading-[18px]",
          note.tone === "alert" ? "border-danger/40 bg-danger/[0.04] text-danger"
            : note.tone === "ok" ? "border-accent/40 bg-accent/[0.04] text-ink"
              : "border-hairline bg-panel text-ink-secondary",
        )}>
          <p>{note.message}</p>
          {note.details ? <p className="mt-1 text-ink-tertiary">{note.details}</p> : null}
        </div>
      ) : null}

      <StepActions>
        {onBack ? <button type="button" className={QUIET_BUTTON} onClick={onBack} disabled={checking}>Back</button> : null}
        {settled ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={onNext}>Go to Install</button>
        ) : (
          <button
            type="button"
            className={PRIMARY_BUTTON}
            onClick={() => void activate()}
            disabled={empty || checking}
            aria-busy={checking}
          >
            {checking ? <span className="flex items-center gap-2"><Spinner />Checking…</span> : "Activate"}
          </button>
        )}
      </StepActions>
    </section>
  );
}
