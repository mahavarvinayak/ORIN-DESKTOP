import type { ReactNode } from "react";

import type { CrmApiError } from "../../api/client";
import type { WidgetDataStatus } from "../../hooks/useWidgetData";
import { EmptyState } from "../EmptyState";
import { ErrorState } from "../ErrorState";
import { LoadingBlock } from "../LoadingBlock";

export interface WidgetStateProps<T> {
  status: WidgetDataStatus;
  error: CrmApiError | null;
  data: T | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  children: (data: T) => ReactNode;
}

/** The loading / error / empty / ready switch every widget card shares. */
export function WidgetState<T>({
  status,
  error,
  data,
  onRetry,
  emptyTitle = "No data yet",
  emptyDescription,
  children,
}: WidgetStateProps<T>) {
  if (data !== null) return <>{children(data)}</>;
  if (status === "error") {
    return <ErrorState compact message={error?.message ?? "The request failed."} onRetry={onRetry} />;
  }
  if (status === "loading" || status === "refreshing") return <LoadingBlock compact />;
  return <EmptyState compact title={emptyTitle} description={emptyDescription} />;
}
