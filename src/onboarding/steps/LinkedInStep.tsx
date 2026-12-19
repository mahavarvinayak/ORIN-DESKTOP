import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, ShieldCheck, Wifi } from "lucide-react";
import { LinkedInLogo } from "@/components/BrandLogos";
import { crmClient } from "@/crm/api/client";
import type { ConnectionView } from "@/crm/types";
import { PRIMARY_BUTTON, QUIET_BUTTON, StepActions, StepHeading } from "./step-ui";

type LinkedInPhase =
  | { kind: "loading" }
  | { kind: "disconnected"; needsMcp?: boolean; detail?: string }
  | { kind: "connecting" }
  | { kind: "pending"; message: string }
  | { kind: "connected"; account?: string; detail?: string }
  | { kind: "error"; message: string };

export interface LinkedInStepProps {
  onNext?: () => void;
  onSkip: () => void;
  onBack?: () => void;
}

export function LinkedInStep({ onNext, onSkip, onBack }: LinkedInStepProps) {
  const [phase, setPhase] = useState<LinkedInPhase>({ kind: "loading" });

  const refresh = useCallback(async () => {
    try {
      const list = await crmClient.connections.list();
      const li: ConnectionView | undefined = list.find((c) => c.kind === "linkedin");
      if (!li) {
        setPhase({ kind: "disconnected", detail: "LinkedIn Connector is ready. Click Connect LinkedIn to sign in." });
        return;
      }
      if (li.status === "connected") {
        setPhase({ kind: "connected", account: li.account || "Local browser session" });
        return;
      }
      setPhase({
        kind: "disconnected",
        needsMcp: li.needs === "linkedin-mcp",
        detail:
          li.needs === "linkedin-mcp"
            ? "LinkedIn Connector is still installing. You can continue and connect it anytime from Connect Apps."
            : "Not connected yet. Click Connect LinkedIn to open the local sign-in browser.",
      });
    } catch (err) {
      setPhase({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not check LinkedIn Connector status.",
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (phase.kind !== "pending") return;
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks += 1;
      if (ticks > 100) {
        window.clearInterval(timer);
        void crmClient.connections.list().then((list) => {
          const li = list.find((c) => c.kind === "linkedin");
          if (li?.status === "connected") {
            setPhase({ kind: "connected", detail: "LinkedIn session verified and connected." });
          } else {
            setPhase({ kind: "error", message: "Sign-in check timed out. If you finished signing in, click Check status." });
          }
        }).catch(() => {
          setPhase({ kind: "error", message: "Sign-in check timed out. Click Check status to refresh." });
        });
        return;
      }
      void crmClient.connections.list().then((list) => {
        const li = list.find((c) => c.kind === "linkedin");
        if (li?.status === "connected") {
          setPhase({ kind: "connected", detail: "LinkedIn session verified and connected." });
          window.clearInterval(timer);
        }
      }).catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [phase.kind]);

  const connect = async () => {
    if (phase.kind === "connecting") return;
    setPhase({ kind: "connecting" });
    try {
      const result = await crmClient.connections.connect("linkedin");
      if (result.ok && result.status === "connected") {
        setPhase({ kind: "connected", detail: result.reason || "LinkedIn connected and ready." });
        return;
      }
      if (result.pending) {
        setPhase({
          kind: "pending",
          message: result.reason || "A LinkedIn sign-in browser window is opening. Finish signing in there to connect.",
        });
        return;
      }
      setPhase({
        kind: "error",
        message:
          result.reason ||
          (result.needs === "linkedin-mcp"
            ? "LinkedIn Connector is still finishing setup. You can continue and connect it anytime from Connect Apps."
            : "LinkedIn did not connect yet. Try again or continue and finish later."),
      });
    } catch (err) {
      setPhase({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not connect LinkedIn Connector.",
      });
    }
  };

  const testConnection = async () => {
    setPhase({ kind: "connecting" });
    try {
      const result = await crmClient.connections.test("linkedin");
      if (result.ok) {
        setPhase({ kind: "connected", detail: result.reason || "LinkedIn session verified." });
      } else {
        setPhase({ kind: "error", message: result.reason || "LinkedIn session test did not pass yet." });
      }
    } catch (err) {
      setPhase({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not test LinkedIn Connector.",
      });
    }
  };

  const statusText = (() => {
    switch (phase.kind) {
      case "loading":
        return "Checking LinkedIn Connector…";
      case "disconnected":
        return phase.detail ?? "Not connected";
      case "connecting":
        return "Opening LinkedIn sign-in…";
      case "pending":
        return phase.message;
      case "connected":
        return phase.detail ?? phase.account ?? "Connected via LinkedIn Connector";
      case "error":
        return phase.message;
    }
  })();

  return (
    <section
      aria-labelledby="orin-step-linkedin-title"
      aria-busy={phase.kind === "loading" || phase.kind === "connecting"}
      data-linkedin-state={phase.kind}
    >
      <StepHeading
        id="orin-step-linkedin-title"
        title="LinkedIn Connector (Read-Only)"
        body="Connect LinkedIn locally to research profiles, companies, posts, and jobs. Automated sending is disabled."
      />

      <div className="mt-6 rounded-xl border border-hairline bg-card p-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-panel">
            <LinkedInLogo size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="text-[14px] font-semibold text-ink">LinkedIn Connector (Read-Only)</p>
              {phase.kind === "connected" ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                  <CheckCircle2 size={12} aria-hidden="true" />
                  Connected
                </span>
              ) : null}
            </div>
            <p
              role={phase.kind === "error" ? "alert" : "status"}
              aria-live={phase.kind === "error" ? "assertive" : "polite"}
              className={`mt-1 text-[13px] leading-[18px] ${phase.kind === "error" ? "text-danger" : "text-ink-secondary"}`}
            >
              {statusText}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {phase.kind === "connected" ? (
              <button
                type="button"
                className={QUIET_BUTTON}
                onClick={() => void testConnection()}
              >
                <Wifi className="size-3.5" aria-hidden="true" />
                Test
              </button>
            ) : (
              <button
                type="button"
                className={PRIMARY_BUTTON}
                onClick={() => void connect()}
                disabled={phase.kind === "loading" || phase.kind === "connecting"}
              >
                {phase.kind === "connecting" ? (
                  <>
                    <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    Connecting…
                  </>
                ) : (
                  "Connect LinkedIn"
                )}
              </button>
            )}
          </div>
        </div>

        <p className="mt-3 flex items-start gap-2 border-t border-hairline pt-3 text-[12px] leading-4 text-ink-tertiary">
          <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          Runs locally in read-only mode (default 40 profile views/day cap, 8–20s pacing, 7-day cache). ORIN never sends connection requests, DMs, comments, or posts in v1.
        </p>
      </div>

      <StepActions>
        {onBack ? <button type="button" className={QUIET_BUTTON} onClick={onBack}>Back</button> : null}
        {phase.kind === "connected" && onNext ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={onNext}>Continue</button>
        ) : null}
        <button type="button" className={QUIET_BUTTON} onClick={onSkip}>
          {phase.kind === "connected" ? "Skip" : "Skip for now"}
        </button>
      </StepActions>
    </section>
  );
}
