import { useCallback, useEffect, useState } from "react";

import {
  crmApiError,
  type CrmApiError,
  type CrmOutboxRecord,
} from "../api/client";
import { messageActions } from "../api/messageActions";

export type OutboxRecordStatus = "idle" | "loading" | "ready" | "error";

export interface UseOutboxRecordResult {
  record: CrmOutboxRecord | null;
  status: OutboxRecordStatus;
  error: CrmApiError | null;
  refresh: () => void;
}

interface OutboxRecordState {
  record: CrmOutboxRecord | null;
  status: OutboxRecordStatus;
  error: CrmApiError | null;
}

/** Loads one message's outbox send record; `null` id loads nothing. */
export function useOutboxRecord(messageId: string | null): UseOutboxRecordResult {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<OutboxRecordState>(() => ({
    record: null,
    status: messageId === null ? "idle" : "loading",
    error: null,
  }));

  useEffect(() => {
    if (messageId === null) {
      setState({ record: null, status: "idle", error: null });
      return;
    }
    let active = true;
    setState((previous) =>
      previous.record?.message_id === messageId
        ? { ...previous, status: "ready", error: null }
        : { record: null, status: "loading", error: null },
    );
    void (async () => {
      try {
        const record = await messageActions.outbox(messageId);
        if (!active) return;
        setState({ record, status: "ready", error: null });
      } catch (cause) {
        if (!active) return;
        setState({ record: null, status: "error", error: crmApiError(cause) });
      }
    })();
    return () => {
      active = false;
    };
  }, [messageId, nonce]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  return { record: state.record, status: state.status, error: state.error, refresh };
}
