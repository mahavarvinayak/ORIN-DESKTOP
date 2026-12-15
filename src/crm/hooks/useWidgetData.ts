import { useCallback, useEffect, useState } from "react";

import { serverFetch } from "../../lib/relay-server";
import { CrmApiError, crmApiError, isAbortError } from "../api/client";
import type { WidgetKey, WidgetRange, WidgetResults } from "../lib/widgetTypes";

const WIDGETS_BASE = "/api/crm/widgets";

export type WidgetDataStatus = "loading" | "refreshing" | "ready" | "error";

export interface UseWidgetDataResult<K extends WidgetKey> {
  data: WidgetResults[K] | null;
  status: WidgetDataStatus;
  error: CrmApiError | null;
  refresh: () => void;
}

interface WidgetDataState<K extends WidgetKey> {
  data: WidgetResults[K] | null;
  status: WidgetDataStatus;
  error: CrmApiError | null;
  loadedKey: string | null;
}

function widgetPath(key: WidgetKey, range: WidgetRange): string {
  const params = new URLSearchParams();
  if (range.from !== undefined) params.set("from", range.from);
  if (range.to !== undefined) params.set("to", range.to);
  const search = params.toString();
  return `${WIDGETS_BASE}/${encodeURIComponent(key)}${search.length > 0 ? `?${search}` : ""}`;
}

async function widgetError(response: Response): Promise<CrmApiError> {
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

async function fetchWidget<K extends WidgetKey>(
  key: K,
  range: WidgetRange,
  signal: AbortSignal,
): Promise<WidgetResults[K]> {
  const response = await serverFetch(widgetPath(key, range), {
    method: "GET",
    headers: { accept: "application/json" },
    signal,
  });
  if (!response.ok) throw await widgetError(response);
  return (await response.json()) as WidgetResults[K];
}

/**
 * Reads one dashboard widget for a range. A range change keeps the previous
 * answer on screen (`refreshing`) until the next one arrives; unmounting aborts.
 */
export function useWidgetData<K extends WidgetKey>(
  key: K,
  range: WidgetRange = {},
): UseWidgetDataResult<K> {
  const from = range.from;
  const to = range.to;
  const rangeKey = JSON.stringify([key, from ?? null, to ?? null]);
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<WidgetDataState<K>>(() => ({
    data: null,
    status: "loading",
    error: null,
    loadedKey: null,
  }));

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState((previous) => ({
      ...previous,
      status: previous.loadedKey === null ? "loading" : "refreshing",
      error: null,
    }));
    void (async () => {
      try {
        const data = await fetchWidget(
          key,
          from === undefined && to === undefined ? {} : { from, to },
          controller.signal,
        );
        if (!active) return;
        setState({ data, status: "ready", error: null, loadedKey: rangeKey });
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
  }, [key, from, to, rangeKey, nonce]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  return { data: state.data, status: state.status, error: state.error, refresh };
}
