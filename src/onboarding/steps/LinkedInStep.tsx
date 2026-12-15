import { useEffect, useState } from "react";
import { Linkedin, Loader2, ShieldCheck } from "lucide-react";
import { safeHttpUrl } from "@/lib/app-links";
import { serverFetch } from "@/lib/relay-server";
import { PRIMARY_BUTTON, QUIET_BUTTON, StepActions, StepHeading } from "./step-ui";

const SERVICE = "linkedin";
const POLL_CAP_MS = 2 * 60_000;
const POLL_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const FAILED_STATUS = /failed|expired|revoked|error/i;
const UNREACHABLE = "Couldn't reach the server. Check your connection and try again.";

type LinkedInPhase =
  | { kind: "loading" }
  | { kind: "unavailable"; reason: string }
  | { kind: "disconnected" }
  | { kind: "authorizing"; link?: string }
  | { kind: "connected" }
  | { kind: "error"; message: string };

interface ServiceState {
  connected: boolean;
  pending: boolean;
  status: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function configuredOf(body: unknown): boolean {
  return isRecord(body) && body.configured === true;
}

function serviceStateOf(body: unknown): ServiceState | null {
  if (!isRecord(body) || !isRecord(body.services)) return null;
  const service = body.services[SERVICE];
  if (!isRecord(service)) return null;
  return {
    connected: service.connected === true,
    pending: service.pending === true,
    status: typeof service.status === "string" ? service.status : "",
  };
}

function detailOf(body: unknown): string | null {
  return isRecord(body) && typeof body.error === "string" ? body.error : null;
}

function urlOf(body: unknown): string | null {
  return isRecord(body) && typeof body.url === "string" ? safeHttpUrl(body.url) : null;
}

async function openExternal(url: string): Promise<boolean> {
  const bridge = typeof window === "undefined" ? undefined : window.ogb?.openExternal;
  if (!bridge) return false;
  try {
    return await bridge(url);
  } catch {
    return false;
  }
}

export interface LinkedInStepProps {
  onSkip: () => void;
  onBack?: () => void;
}

export function LinkedInStep({ onSkip, onBack }: LinkedInStepProps) {
  const [phase, setPhase] = useState<LinkedInPhase>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await serverFetch(`/api/connectors?services=${SERVICE}`);
        const body = await readJson(response);
        if (cancelled) return;
        if (!response.ok) {
          setPhase({ kind: "error", message: detailOf(body) ?? `The server answered ${response.status}.` });
          return;
        }
        const service = serviceStateOf(body);
        if (!configuredOf(body) || !service) {
          setPhase({ kind: "unavailable", reason: "LinkedIn isn't available on this server." });
          return;
        }
        if (service.connected) setPhase({ kind: "connected" });
        else if (service.pending) setPhase({ kind: "authorizing" });
        else setPhase({ kind: "disconnected" });
      } catch {
        if (!cancelled) setPhase({ kind: "error", message: UNREACHABLE });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (phase.kind !== "authorizing") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    let attempt = 0;
    const check = async () => {
      let next: LinkedInPhase | null = null;
      try {
        const response = await serverFetch(`/api/connectors?services=${SERVICE}`);
        const body = await readJson(response);
        if (cancelled) return;
        const service = serviceStateOf(body);
        if (response.ok && service?.connected) next = { kind: "connected" };
        else if (response.ok && service && FAILED_STATUS.test(service.status)) {
          next = { kind: "error", message: `LinkedIn connection ${service.status}.` };
        }
      } catch {
        // A dropped poll may be the network, not the connection: keep checking until the cap.
      }
      if (cancelled) return;
      if (next) {
        setPhase(next);
        return;
      }
      if (Date.now() - startedAt >= POLL_CAP_MS) {
        setPhase({ kind: "error", message: "LinkedIn didn't finish connecting in time. Try again." });
        return;
      }
      const delay = POLL_DELAYS_MS[Math.min(attempt, POLL_DELAYS_MS.length - 1)]!;
      attempt += 1;
      timer = setTimeout(() => { void check(); }, delay);
    };
    timer = setTimeout(() => { void check(); }, POLL_DELAYS_MS[0]!);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [phase.kind]);

  const connect = async () => {
    if (phase.kind === "authorizing" || phase.kind === "connected") return;
    setPhase({ kind: "authorizing" });
    try {
      const response = await serverFetch(`/api/connectors/${SERVICE}/authorize`, { method: "POST" });
      const body = await readJson(response);
      if (!response.ok) {
        setPhase({ kind: "error", message: detailOf(body) ?? `The server answered ${response.status}.` });
        return;
      }
      const url = urlOf(body);
      if (!url) {
        setPhase({ kind: "error", message: "The server didn't return a sign-in link." });
        return;
      }
      const opened = await openExternal(url);
      setPhase(opened ? { kind: "authorizing" } : { kind: "authorizing", link: url });
    } catch {
      setPhase({ kind: "error", message: UNREACHABLE });
    }
  };

  const status = (() => {
    switch (phase.kind) {
      case "loading": return "Checking LinkedIn…";
      case "unavailable": return phase.reason;
      case "disconnected": return "Not connected";
      case "authorizing": return "Waiting for LinkedIn to finish connecting.";
      case "connected": return "Connected";
      case "error": return phase.message;
    }
  })();

  const canConnect = phase.kind === "disconnected" || phase.kind === "error";

  return (
    <section aria-labelledby="orin-step-linkedin-title" aria-busy={phase.kind === "loading" || phase.kind === "authorizing"} data-linkedin-state={phase.kind}>
      <StepHeading
        id="orin-step-linkedin-title"
        title="LinkedIn"
        body="Connect LinkedIn so ORIN can draft outreach and keep profiles in reach."
      />

      <div className="mt-6 rounded-xl border border-hairline p-4">
        <div className="flex items-start gap-3">
          <Linkedin className="mt-0.5 size-5 shrink-0 text-ink-secondary" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-medium text-ink">LinkedIn account</p>
            <p
              role={phase.kind === "error" ? "alert" : "status"}
              aria-live={phase.kind === "error" ? "assertive" : "polite"}
              className="mt-0.5 text-[13px] leading-[18px] text-ink-secondary"
            >
              {status}
            </p>
          </div>
          {phase.kind === "connected" ? null : (
            <button
              type="button"
              className={PRIMARY_BUTTON}
              onClick={() => void connect()}
              disabled={!canConnect}
            >
              {phase.kind === "authorizing" ? <><Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />Connecting…</> : "Connect"}
            </button>
          )}
        </div>

        {phase.kind === "authorizing" && phase.link ? (
          <p className="mt-3 border-t border-hairline pt-3 text-[12px] leading-4 text-ink-secondary">
            Open this link to finish:{" "}
            <a href={phase.link} target="_blank" rel="noopener noreferrer" className="break-all rounded underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus">
              {phase.link}
            </a>
          </p>
        ) : null}

        <p className="mt-3 flex items-start gap-2 border-t border-hairline pt-3 text-[12px] leading-4 text-ink-tertiary">
          <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          Nothing is posted or messaged without your approval. Your profile stays on this computer.
        </p>
      </div>

      <StepActions>
        {onBack ? <button type="button" className={QUIET_BUTTON} onClick={onBack}>Back</button> : null}
        <button type="button" className={QUIET_BUTTON} onClick={onSkip}>Skip for now</button>
      </StepActions>
    </section>
  );
}
