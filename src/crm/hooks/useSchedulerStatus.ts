import { useCallback, useEffect, useState } from "react";

import { serverFetch } from "../../lib/relay-server";
import { CrmApiError, crmApiError, isAbortError, type CrmOutboxState } from "../api/client";

const SCHEDULER_STATUS_PATH = "/api/crm/scheduler/status";

/** Why a scheduler pass stopped early, as `server/crm/caps.ts` names it. */
export type SchedulerBlockReason = "CAP" | "DRIP" | "OFF_HOURS";

export interface SchedulerCapsStatus {
  daily_cap: number;
  sent_today: number;
  remaining: number | null;
  drip_min: number;
  drip_max: number;
  timezone: string;
  workday_open: boolean | null;
}

export interface SchedulerTickSummary {
  recovered: number;
  due: number;
  sent: number;
  failed: number;
  unknown: number;
  skipped: number;
  blocked: SchedulerBlockReason | null;
}

/** The CRM outbox scheduler's status, as `/api/crm/scheduler/status` serves it. */
export interface SchedulerStatus {
  outbox: Record<CrmOutboxState, number>;
  caps: SchedulerCapsStatus;
  last_tick: SchedulerTickSummary | null;
}

export type SchedulerStatusState = "loading" | "refreshing" | "ready" | "error";

export interface UseSchedulerStatusResult {
  data: SchedulerStatus | null;
  status: SchedulerStatusState;
  error: CrmApiError | null;
  refresh: () => void;
}

interface SchedulerStatusDataState {
  data: SchedulerStatus | null;
  status: SchedulerStatusState;
  error: CrmApiError | null;
  loaded: boolean;
}

async function schedulerError(response: Response): Promise<CrmApiError> {
  const fallback = `${response.status} ${response.statusText}`.trim() || `HTTP ${response.status}`;
  try {
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string" &&
      body.error.length > 0
    ) {
      return new CrmApiError(body.error, response.status);
    }
  } catch {
    // Not every error response carries a JSON body.
  }
  return new CrmApiError(fallback, response.status);
}

async function fetchSchedulerStatus(signal: AbortSignal): Promise<SchedulerStatus> {
  const response = await serverFetch(SCHEDULER_STATUS_PATH, {
    method: "GET",
    headers: { accept: "application/json" },
    signal,
  });
  if (!response.ok) throw await schedulerError(response);
  return (await response.json()) as SchedulerStatus;
}

/**
 * Reads the outbox scheduler's status. A refresh keeps the previous answer on
 * screen (`refreshing`) until the next one arrives; unmounting aborts.
 */
export function useSchedulerStatus(): UseSchedulerStatusResult {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<SchedulerStatusDataState>(() => ({
    data: null,
    status: "loading",
    error: null,
    loaded: false,
  }));

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState((previous) => ({
      ...previous,
      status: previous.loaded ? "refreshing" : "loading",
      error: null,
    }));
    void (async () => {
      try {
        const data = await fetchSchedulerStatus(controller.signal);
        if (!active) return;
        setState({ data, status: "ready", error: null, loaded: true });
      } catch (cause) {
        if (!active || isAbortError(cause)) return;
        setState((previous) => ({
          ...previous,
          status: "error",
          error: crmApiError(cause),
        }));
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [nonce]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  return { data: state.data, status: state.status, error: state.error, refresh };
}
