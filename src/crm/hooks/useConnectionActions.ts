import { useCallback, useEffect, useRef, useState } from "react";

import { crmApiError, crmClient, type CrmApiError } from "../api/client";
import type { ConnectResult, ConnectionKind, ConnectionStatus } from "../types";
import type { ConnectionPatch } from "./useConnections";

export type ConnectionAction = "connect" | "disconnect" | "test";

export interface UseConnectionActionsOptions {
  patch: ConnectionPatch;
}

export interface UseConnectionActionsResult {
  pending: boolean;
  action: ConnectionAction | null;
  kind: ConnectionKind | null;
  error: CrmApiError | null;
  result: ConnectResult | null;
  connect: (kind: ConnectionKind) => Promise<ConnectResult | null>;
  disconnect: (kind: ConnectionKind) => Promise<ConnectResult | null>;
  test: (kind: ConnectionKind) => Promise<ConnectResult | null>;
  reset: () => void;
}

interface ActionState {
  pending: boolean;
  action: ConnectionAction | null;
  kind: ConnectionKind | null;
  error: CrmApiError | null;
  result: ConnectResult | null;
}

const IDLE: ActionState = { pending: false, action: null, kind: null, error: null, result: null };

function request(kind: ConnectionKind, action: ConnectionAction): Promise<ConnectResult> {
  if (action === "connect") return crmClient.connections.connect(kind);
  if (action === "disconnect") return crmClient.connections.disconnect(kind);
  return crmClient.connections.test(kind);
}

function optimisticStatus(kind: ConnectionKind, action: ConnectionAction): ConnectionStatus | null {
  if (action === "connect") return kind === "linkedin" ? null : "connected";
  if (action === "disconnect") return "disconnected";
  return null;
}

/**
 * Connect, disconnect and test one connection. The status changes before the
 * request and is put back if it fails; the server's answer then replaces it.
 */
export function useConnectionActions({
  patch,
}: UseConnectionActionsOptions): UseConnectionActionsResult {
  const [state, setState] = useState<ActionState>(IDLE);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (kind: ConnectionKind, action: ConnectionAction): Promise<ConnectResult | null> => {
      const nextStatus = optimisticStatus(kind, action);
      const undo =
        nextStatus === null
          ? undefined
          : patch((connections) =>
              connections.map((connection) =>
                connection.kind === kind ? { ...connection, status: nextStatus } : connection,
              ),
            );
      setState({ pending: true, action, kind, error: null, result: null });
      try {
        const result = await request(kind, action);
        if (!mounted.current) return result;
        patch((connections) =>
          connections.map((connection) =>
            connection.kind === kind
              ? {
                  ...connection,
                  status: result.status,
                  needs: result.needs,
                  configured: result.needs === null,
                }
              : connection,
          ),
        );
        setState({ pending: false, action, kind, error: null, result });
        return result;
      } catch (cause) {
        if (!mounted.current) return null;
        undo?.();
        setState({ pending: false, action, kind, error: crmApiError(cause), result: null });
        return null;
      }
    },
    [patch],
  );

  const connect = useCallback((kind: ConnectionKind) => run(kind, "connect"), [run]);
  const disconnect = useCallback((kind: ConnectionKind) => run(kind, "disconnect"), [run]);
  const test = useCallback((kind: ConnectionKind) => run(kind, "test"), [run]);
  const reset = useCallback(() => setState(IDLE), []);

  return { ...state, connect, disconnect, test, reset };
}
