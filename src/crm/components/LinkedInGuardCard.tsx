import { useCallback, useEffect, useState } from "react";

import { AlertTriangle, Play, RefreshCw, Save, ShieldCheck } from "lucide-react";

import { cn } from "@/lib/cn";

import { crmApiError, crmClient, isAbortError } from "../api/client";
import { formatRelativeTime } from "../lib/format";
import { NUMERIC, SURFACE } from "../lib/ui";
import type { LinkedInCapZone, LinkedInGuardStatus } from "../types";

export interface LinkedInGuardCardProps {
  compact?: boolean;
  className?: string;
  /** Override whether LinkedIn is currently connected (defaults to server-reported status). */
  connected?: boolean;
}

function zoneFor(cap: number): LinkedInCapZone {
  if (cap <= 50) return "green";
  if (cap <= 120) return "amber";
  return "red";
}

function zoneMeta(zone: LinkedInCapZone): { label: string; hint: string; badge: string; bar: string } {
  switch (zone) {
    case "green":
      return {
        label: "Conservative",
        hint: "Recommended range (default 40/day). Keeps automated reads well below typical daily ceilings.",
        badge: "bg-success/15 text-success",
        bar: "bg-success",
      };
    case "amber":
      return {
        label: "Moderate",
        hint: "Higher daily volume. Watch for rate-limit or verification prompts; ORIN auto-pauses if one appears.",
        badge: "bg-warning/15 text-warning",
        bar: "bg-warning",
      };
    case "red":
      return {
        label: "High",
        hint: "Approaches the ~250/day rough ceiling often seen on free accounts. Use with caution.",
        badge: "bg-danger/15 text-danger",
        bar: "bg-danger",
      };
  }
}

export function LinkedInGuardCard({ compact = false, className, connected }: LinkedInGuardCardProps) {
  const [status, setStatus] = useState<LinkedInGuardStatus | null>(null);
  const [draftCap, setDraftCap] = useState(40);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"save" | "resume" | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setFeedback(null);
    try {
      const data = await crmClient.linkedinGuard.get({ signal });
      setStatus(data);
      setDraftCap(data.dailyCap);
    } catch (cause) {
      if (isAbortError(cause)) return;
      setFeedback({ ok: false, text: crmApiError(cause).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const saveCap = async () => {
    setBusy("save");
    setFeedback(null);
    try {
      const updated = await crmClient.linkedinGuard.setCap(draftCap);
      setStatus((prev) => ({ ...updated, connected: updated.connected ?? prev?.connected }));
      setDraftCap(updated.dailyCap);
      setFeedback({ ok: true, text: `Daily LinkedIn read limit set to ${updated.dailyCap}/day.` });
      window.setTimeout(() => setFeedback(null), 2500);
    } catch (cause) {
      setFeedback({ ok: false, text: crmApiError(cause).message });
    } finally {
      setBusy(null);
    }
  };

  const resume = async () => {
    setBusy("resume");
    setFeedback(null);
    try {
      const updated = await crmClient.linkedinGuard.resume();
      setStatus((prev) => ({ ...updated, connected: updated.connected ?? prev?.connected }));
      setFeedback({ ok: true, text: "LinkedIn reads resumed." });
      window.setTimeout(() => setFeedback(null), 2500);
    } catch (cause) {
      setFeedback({ ok: false, text: crmApiError(cause).message });
    } finally {
      setBusy(null);
    }
  };

  const activeZone = zoneFor(draftCap);
  const meta = zoneMeta(activeZone);
  const pct = status && status.dailyCap > 0 ? Math.min(100, Math.round((status.usedToday / status.dailyCap) * 100)) : 0;
  const dirty = status !== null && draftCap !== status.dailyCap;
  const isConnected = connected ?? status?.connected ?? false;

  return (
    <section
      aria-labelledby="linkedin-guard-title"
      className={cn(
        compact ? "mt-3 rounded-xl border border-hairline bg-card/70 p-3.5" : cn(SURFACE, "max-w-[720px] p-4"),
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck size={16} aria-hidden="true" className="text-ink-secondary" />
          <h2 id="linkedin-guard-title" className={cn("font-semibold text-ink", compact ? "text-[13.5px]" : "text-[15px]")}>
            LinkedIn read-only guardrails
          </h2>
          <span className="rounded-full border border-hairline bg-inset px-2 py-0.5 text-[10.5px] font-medium text-ink-secondary">
            Read-only
          </span>
          {status ? (
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                status.paused
                  ? "bg-danger/15 text-danger"
                  : isConnected
                    ? "bg-success/15 text-success"
                    : "bg-ink/10 text-ink-secondary",
              )}
            >
              {status.paused ? "Paused" : isConnected ? "Active" : "Not connected"}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className="ui-button ui-button-sm"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw size={12} aria-hidden="true" className={cn(loading && "animate-spin motion-reduce:animate-none")} />
          Refresh
        </button>
      </div>

      <p className="mt-1 text-[12px] text-ink-secondary">
        Automated connection requests, DMs, comments, likes, and posts are blocked in ORIN v1. Only read-only research
        (profiles, companies, posts, and jobs) is allowed.
      </p>

      {status?.paused ? (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-danger/35 bg-danger/10 p-3"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-danger">
              <AlertTriangle size={14} aria-hidden="true" />
              LinkedIn reads auto-paused
            </p>
            <p className="text-[12px] text-ink">
              {status.pauseReason || "A rate-limit or verification challenge was detected."}
            </p>
            {status.pausedAt ? (
              <p className="text-[11px] text-ink-tertiary">
                Paused {formatRelativeTime(status.pausedAt)}. Check your LinkedIn session before resuming.
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="ui-button ui-button-sm shrink-0"
            disabled={busy !== null}
            onClick={() => void resume()}
          >
            <Play size={12} aria-hidden="true" />
            {busy === "resume" ? "Resuming…" : "Resume reads"}
          </button>
        </div>
      ) : null}

      <div className="mt-3 rounded-lg border border-hairline bg-inset/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <span className={cn("font-medium text-ink", NUMERIC)}>
            Used today: {status ? `${status.usedToday} / ${status.dailyCap}` : "—"}
          </span>
          <span className={cn("text-ink-secondary", NUMERIC)}>
            {status ? `${status.cachedToday} cached · ${status.remainingToday} left` : loading ? "Loading…" : "Unavailable"}
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-ink/[0.08]">
          <div
            className={cn("h-full rounded-full transition-[width] duration-200", status ? zoneMeta(status.zone).bar : "bg-accent")}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-1.5 text-[11px] text-ink-tertiary">
          Resets at local midnight{status ? ` (${status.timezone})` : ""}. Cached reads (7 days) do not count against your limit.
        </p>
      </div>

      <div className="mt-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={compact ? "li-cap-compact" : "li-cap-main"} className="text-[12px] font-medium text-ink">
            Daily live profile-view cap
          </label>
          <div className="flex items-center gap-2">
            <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-medium", meta.badge)}>
              {meta.label}
            </span>
            <span className={cn("min-w-[64px] text-end text-[13px] font-semibold text-ink", NUMERIC)}>
              {draftCap} / day
            </span>
          </div>
        </div>
        <input
          id={compact ? "li-cap-compact" : "li-cap-main"}
          type="range"
          min={status?.minCap ?? 10}
          max={status?.maxCap ?? 200}
          step={5}
          value={draftCap}
          disabled={!status || busy !== null}
          onChange={(event) => {
            setDraftCap(Number(event.target.value));
            setFeedback(null);
          }}
          className="w-full cursor-pointer accent-accent"
        />
        <div className="flex justify-between text-[10.5px] tabular-nums text-ink-tertiary">
          <span>10 (strict)</span>
          <span>40 (default)</span>
          <span>120</span>
          <span>200 (max)</span>
        </div>
        <p className="text-[11.5px] text-ink-secondary">{meta.hint}</p>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="ui-button ui-button-sm"
          disabled={!dirty || busy !== null}
          onClick={() => void saveCap()}
        >
          <Save size={13} aria-hidden="true" />
          {busy === "save" ? "Saving…" : "Save limit"}
        </button>
        {feedback ? (
          <span
            role={feedback.ok ? "status" : "alert"}
            className={cn("text-[12px]", feedback.ok ? "text-success" : "text-danger")}
          >
            {feedback.text}
          </span>
        ) : null}
      </div>

      <p className="mt-3 border-t border-hairline pt-2.5 text-[11px] leading-relaxed text-ink-tertiary">
        Built-in automatic pacing waits {status ? `${status.pacingSeconds[0]}–${status.pacingSeconds[1]}s` : "8–20s"} between
        live uncached reads, deduplicates identical profiles for 7 days, and pauses on 429/999 or verification prompts.
        Conservative limits reduce risk but cannot guarantee zero LinkedIn restrictions.
      </p>
    </section>
  );
}
