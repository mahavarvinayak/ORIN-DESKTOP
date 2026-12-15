import { useCallback, useEffect, useRef, useState } from "react";

import {
  crmApiError,
  crmClient,
  isAbortError,
  type CrmApiError,
  type CrmObject,
  type CrmRow,
} from "../api/client";
import { crmKeys } from "../lib/queryKeys";

export type CrmListStatus = "loading" | "refreshing" | "ready" | "empty" | "error";

export interface UseCrmListOptions {
  limit?: number;
  offset?: number;
  enabled?: boolean;
}

/** Applies an optimistic change to the rows on screen; the returned undo restores them. */
export type CrmListPatch<T> = (updater: (items: T[]) => T[]) => () => void;

export interface UseCrmListResult<T> {
  items: T[];
  status: CrmListStatus;
  error: CrmApiError | null;
  refresh: () => void;
  patch: CrmListPatch<T>;
}

interface ListState<T> {
  items: T[];
  status: CrmListStatus;
  error: CrmApiError | null;
  loadedKey: string | null;
}

/**
 * Lists one CRM collection. A new page or object keeps the previous rows on
 * screen (`refreshing`) until the next answer arrives; unmounting aborts it.
 */
export function useCrmList<K extends CrmObject>(
  object: K,
  options: UseCrmListOptions = {},
): UseCrmListResult<CrmRow<K>> {
  const { limit, offset, enabled = true } = options;
  const key = JSON.stringify(crmKeys.list(object, { limit, offset }));
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<ListState<CrmRow<K>>>(() => ({
    items: [],
    status: enabled ? "loading" : "ready",
    error: null,
    loadedKey: null,
  }));
  const itemsRef = useRef(state.items);
  itemsRef.current = state.items;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let active = true;
    setState((previous) => ({
      ...previous,
      status: previous.loadedKey === null ? "loading" : "refreshing",
      error: null,
    }));
    void (async () => {
      try {
        const items = await crmClient.list(object, {
          limit,
          offset,
          signal: controller.signal,
        });
        if (!active) return;
        setState({
          items,
          status: items.length > 0 ? "ready" : "empty",
          error: null,
          loadedKey: key,
        });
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
  }, [object, limit, offset, enabled, key, nonce]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  const patch = useCallback<CrmListPatch<CrmRow<K>>>((updater) => {
    const previous = itemsRef.current;
    setState((current) => ({ ...current, items: updater(current.items) }));
    return () => setState((current) => ({ ...current, items: previous }));
  }, []);

  return { items: state.items, status: state.status, error: state.error, refresh, patch };
}
