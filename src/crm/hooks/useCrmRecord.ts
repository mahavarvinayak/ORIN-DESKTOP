import { useCallback, useEffect, useState } from "react";

import {
  crmApiError,
  crmClient,
  isAbortError,
  type CrmApiError,
  type CrmId,
  type CrmObject,
  type CrmRow,
} from "../api/client";
import { crmKeys } from "../lib/queryKeys";

export type CrmRecordStatus = "loading" | "refreshing" | "ready" | "error";

export interface UseCrmRecordResult<T> {
  record: T | null;
  status: CrmRecordStatus;
  error: CrmApiError | null;
  refresh: () => void;
}

interface RecordState<T> {
  record: T | null;
  status: CrmRecordStatus;
  error: CrmApiError | null;
  loadedKey: string | null;
}

/** Loads one CRM row by id; `null` id loads nothing. A reload keeps the last record. */
export function useCrmRecord<K extends CrmObject>(
  object: K,
  id: CrmId<K> | null,
): UseCrmRecordResult<CrmRow<K>> {
  const key = id === null ? null : JSON.stringify(crmKeys.detail(object, id));
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<RecordState<CrmRow<K>>>(() => ({
    record: null,
    status: id === null ? "ready" : "loading",
    error: null,
    loadedKey: null,
  }));

  useEffect(() => {
    if (id === null || key === null) {
      setState((previous) => (
        previous.record === null && previous.status === "ready" && previous.error === null && previous.loadedKey === null
          ? previous
          : { record: null, status: "ready", error: null, loadedKey: null }
      ));
      return;
    }
    const controller = new AbortController();
    let active = true;
    setState((previous) => (
      previous.loadedKey === key
        ? { ...previous, status: "refreshing", error: null }
        : { record: null, status: "loading", error: null, loadedKey: null }
    ));
    void (async () => {
      try {
        const record = await crmClient.get(object, id, { signal: controller.signal });
        if (!active) return;
        setState({ record, status: "ready", error: null, loadedKey: key });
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
  }, [object, id, key, nonce]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  return {
    record: state.record,
    status: state.status,
    error: state.error,
    refresh,
  };
}
