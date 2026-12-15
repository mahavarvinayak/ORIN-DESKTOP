import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { crmApiError, crmClient, isAbortError, type CrmApiError } from "../api/client";
import type { ConnectionView } from "../types";
import type { CrmListPatch } from "./useCrmList";

export type ConnectionsStatus = "loading" | "refreshing" | "ready" | "empty" | "error";

export type ConnectionPatch = CrmListPatch<ConnectionView>;

export interface UseConnectionsResult {
  connections: ConnectionView[];
  status: ConnectionsStatus;
  error: CrmApiError | null;
  refresh: () => void;
  patch: ConnectionPatch;
  connected: ConnectionView[];
  needsAttention: ConnectionView[];
}

interface ConnectionsState {
  connections: ConnectionView[];
  status: ConnectionsStatus;
  error: CrmApiError | null;
  loaded: boolean;
}

/** The CRM's mail and LinkedIn connections from `GET /api/crm/connections`. */
export function useConnections(): UseConnectionsResult {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<ConnectionsState>({
    connections: [],
    status: "loading",
    error: null,
    loaded: false,
  });
  const connectionsRef = useRef(state.connections);
  connectionsRef.current = state.connections;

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
        const connections = await crmClient.connections.list({ signal: controller.signal });
        if (!active) return;
        setState({
          connections,
          status: connections.length > 0 ? "ready" : "empty",
          error: null,
          loaded: true,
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
  }, [nonce]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  const patch = useCallback<ConnectionPatch>((updater) => {
    const previous = connectionsRef.current;
    setState((current) => ({ ...current, connections: updater(current.connections) }));
    return () => setState((current) => ({ ...current, connections: previous }));
  }, []);

  const connected = useMemo(
    () => state.connections.filter((connection) => connection.status === "connected"),
    [state.connections],
  );
  const needsAttention = useMemo(
    () => state.connections.filter((connection) => connection.status !== "connected"),
    [state.connections],
  );

  return {
    connections: state.connections,
    status: state.status,
    error: state.error,
    refresh,
    patch,
    connected,
    needsAttention,
  };
}
