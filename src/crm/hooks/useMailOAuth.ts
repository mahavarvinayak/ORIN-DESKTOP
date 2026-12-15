import { useCallback, useEffect, useRef, useState } from "react";

import { safeHttpUrl } from "../../lib/app-links";
import { crmApiError, crmClient } from "../api/client";
import type { MailOAuthStatusView } from "../types";

/** The wait before each status poll: it grows, then stays at the last delay. */
export const MAIL_OAUTH_POLL_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;
const MAIL_OAUTH_MAX_POLLS = 6;

export type MailOAuthPhase = "idle" | "starting" | "waiting" | "connected" | "failed";

export interface UseMailOAuthResult {
  phase: MailOAuthPhase;
  /** The service's authorization link, kept so the page can show it when no browser could be opened. */
  url: string | null;
  message: string | null;
  start: () => Promise<void>;
  cancel: () => void;
}

export interface UseMailOAuthOptions {
  onConnected?: (status: MailOAuthStatusView) => void;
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

/** Starts mail OAuth, opens the link when the desktop bridge can, and polls with backoff until it finishes. */
export function useMailOAuth({ onConnected }: UseMailOAuthOptions = {}): UseMailOAuthResult {
  const [phase, setPhase] = useState<MailOAuthPhase>("idle");
  const [url, setUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempts = useRef(0);
  const cancelled = useRef(false);
  const connectedCallback = useRef(onConnected);
  connectedCallback.current = onConnected;

  const stop = useCallback(() => {
    cancelled.current = true;
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => stop, [stop]);

  const poll = useCallback(() => {
    if (cancelled.current) return;
    const index = Math.min(attempts.current, MAIL_OAUTH_POLL_DELAYS_MS.length - 1);
    timer.current = setTimeout(() => {
      timer.current = null;
      void (async () => {
        try {
          const status = await crmClient.connections.mailOAuthStatus();
          if (cancelled.current) return;
          if (!status.ok) {
            setPhase("failed");
            setMessage(status.reason);
            return;
          }
          if (status.state === "connected") {
            setPhase("connected");
            setMessage(`Connected ${status.account || "mail"}.`);
            connectedCallback.current?.(status);
            return;
          }
          attempts.current += 1;
          if (attempts.current >= MAIL_OAUTH_MAX_POLLS) {
            setPhase("failed");
            setMessage("Timed out waiting for the sign-in to finish. Try again.");
            return;
          }
          poll();
        } catch (cause) {
          if (cancelled.current) return;
          setPhase("failed");
          setMessage(crmApiError(cause).message);
        }
      })();
    }, MAIL_OAUTH_POLL_DELAYS_MS[index]!);
  }, []);

  const start = useCallback(async () => {
    stop();
    cancelled.current = false;
    attempts.current = 0;
    setPhase("starting");
    setMessage(null);
    setUrl(null);
    try {
      const started = await crmClient.connections.mailOAuthStart();
      if (cancelled.current) return;
      if (!started.ok) {
        setPhase("failed");
        setMessage(started.reason);
        return;
      }
      const link = safeHttpUrl(started.url);
      if (!link) {
        setPhase("failed");
        setMessage("The server didn't return a usable sign-in link.");
        return;
      }
      setUrl(link);
      setPhase("waiting");
      const opened = await openExternal(link);
      if (!cancelled.current) {
        setMessage(
          opened
            ? "Opened the sign-in page in your browser."
            : "Open the sign-in link to finish connecting.",
        );
      }
      poll();
    } catch (cause) {
      if (cancelled.current) return;
      setPhase("failed");
      setMessage(crmApiError(cause).message);
    }
  }, [poll, stop]);

  const cancel = useCallback(() => {
    stop();
    setPhase("idle");
    setUrl(null);
    setMessage(null);
  }, [stop]);

  return { phase, url, message, start, cancel };
}
