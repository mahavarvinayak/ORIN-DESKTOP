import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

export interface WelcomeStepProps {
  onPrimary: () => void;
  onSecondary: () => void;
  busy?: boolean;
  error?: string | null;
  className?: string;
}

/** The first screen: one calm promise, one primary action, one way to do it later. */
export function WelcomeStep({ onPrimary, onSecondary, busy = false, error, className }: WelcomeStepProps) {
  return (
    <section aria-labelledby="orin-welcome-title" className={cn("flex w-full flex-col items-start", className)}>
      <h1 id="orin-welcome-title" tabIndex={-1} className="max-w-[520px] text-[32px] font-medium leading-[1.1] tracking-[-0.02em] text-ink outline-none">
        Welcome to ORIN
      </h1>
      <p className="mt-3 max-w-[420px] text-[15px] leading-[22px] text-ink-secondary">
        Set up in a few minutes. Everything stays on this computer.
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-2">
        <button type="button" className="ui-button ui-button-md ui-button-primary" onClick={onPrimary} disabled={busy} aria-busy={busy}>
          {busy ? (
            <span className="flex items-center gap-2">
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Setting up…
            </span>
          ) : (
            "Get started"
          )}
        </button>
        <button type="button" className="ui-button ui-button-md ui-button-ghost" onClick={onSecondary} disabled={busy}>
          Set up later
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 max-w-[420px] text-[13px] leading-[18px] text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
