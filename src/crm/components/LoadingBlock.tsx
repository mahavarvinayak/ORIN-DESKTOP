import { Loader2 } from "lucide-react";

import { cn } from "@/lib/cn";

export interface LoadingBlockProps {
  label?: string;
  compact?: boolean;
  className?: string;
}

export function LoadingBlock({ label = "Loading…", compact = false, className }: LoadingBlockProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center justify-center gap-2 text-ink-secondary",
        compact ? "px-4 py-6" : "px-6 py-12",
        className,
      )}
    >
      <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
      <span className="text-[13px]">{label}</span>
    </div>
  );
}
