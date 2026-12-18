import { useCallback, useEffect, useRef, useState } from "react";

import { crmApiError, type CrmApiError } from "../api/client";

export interface CrmToast {
  tone: "success" | "error";
  message: string;
}

export interface CrmMutationOutcome<T> {
  ok: boolean;
  data: T | null;
  error: CrmApiError | null;
  toast: CrmToast;
}

export interface UseCrmMutationOptions<TVariables, TData> {
  mutationFn: (variables: TVariables) => Promise<TData>;
  /** Applies the optimistic change and returns what undoes it on failure. */
  optimistic?: (variables: TVariables) => (() => void) | undefined;
  onSuccess?: (data: TData, variables: TVariables) => void;
  onError?: (error: CrmApiError, variables: TVariables) => void;
  successToast?: (data: TData, variables: TVariables) => string;
  errorToast?: (error: CrmApiError) => string;
}

export interface CrmMutation<TVariables, TData> {
  mutate: (variables: TVariables) => Promise<CrmMutationOutcome<TData>>;
  pending: boolean;
  data: TData | null;
  error: CrmApiError | null;
  toast: CrmToast | null;
  reset: () => void;
}

interface MutationState<T> {
  pending: boolean;
  data: T | null;
  error: CrmApiError | null;
  toast: CrmToast | null;
}

const IDLE: MutationState<never> = { pending: false, data: null, error: null, toast: null };

/**
 * Runs one write with an optimistic step: the optimistic change lands before
 * the request, its undo runs if the request fails, and the outcome carries a
 * toast the caller can show as-is.
 */
export function useCrmMutation<TVariables, TData>(
  options: UseCrmMutationOptions<TVariables, TData>,
): CrmMutation<TVariables, TData> {
  const latest = useRef(options);
  const mounted = useRef(true);
  const [state, setState] = useState<MutationState<TData>>(IDLE);

  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const mutate = useCallback(
    async (variables: TVariables): Promise<CrmMutationOutcome<TData>> => {
      const current = latest.current;
      const undo = current.optimistic?.(variables);
      setState((previous) => ({ ...previous, pending: true, error: null, toast: null }));
      try {
        const data = await current.mutationFn(variables);
        current.onSuccess?.(data, variables);
        const toast: CrmToast = {
          tone: "success",
          message: current.successToast?.(data, variables) ?? "Saved",
        };
        if (mounted.current) setState({ pending: false, data, error: null, toast });
        return { ok: true, data, error: null, toast };
      } catch (cause) {
        undo?.();
        const error = crmApiError(cause);
        current.onError?.(error, variables);
        const toast: CrmToast = {
          tone: "error",
          message: current.errorToast?.(error) ?? error.message,
        };
        if (mounted.current) setState({ pending: false, data: null, error, toast });
        return { ok: false, data: null, error, toast };
      }
    },
    [],
  );

  const reset = useCallback(() => setState(IDLE), []);

  return { mutate, pending: state.pending, data: state.data, error: state.error, toast: state.toast, reset };
}
