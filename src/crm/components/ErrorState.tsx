import { AlertTriangle, RotateCcw } from "lucide-react";

import { cn } from "@/lib/cn";

export interface ErrorStateProps {
  message: string;
  title?: string;
  onRetry?: () => void;
  retryLabel?: string;
  compact?: boolean;
  className?: string;
}

export function ErrorState({
  message,
  title = "Something went wrong",
  onRetry,
  retryLabel = "Try again",
  compact = false,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 text-center",
        compact ? "px-4 py-6" : "px-6 py-12",
        className,
      )}
    >
      <AlertTriangle size={20} aria-hidden="true" className="text-danger" />
      <p className="text-[13px] font-medium text-ink">{title}</p>
      <p className="max-w-[42ch] text-[13px] leading-[18px] text-ink-secondary">{message}</p>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="ui-button ui-button-sm mt-1">
          <RotateCcw size={14} aria-hidden="true" />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}
