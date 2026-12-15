import { useId, type ReactNode } from "react";

import { cn } from "@/lib/cn";

import { SURFACE } from "../lib/ui";
import { Skeleton } from "./Skeleton";

export interface ChartCardProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  loading?: boolean;
  className?: string;
  contentClassName?: string;
}

export function ChartCard({
  title,
  description,
  actions,
  children,
  footer,
  loading = false,
  className,
  contentClassName,
}: ChartCardProps) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className={cn("flex flex-col", SURFACE, className)}
    >
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-hairline px-4 py-3">
        <div className="min-w-0">
          <h2 id={titleId} className="truncate text-[15px] font-semibold text-ink">
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-[12px] leading-4 text-ink-secondary">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
      </header>
      <div className={cn("min-h-0 flex-1 p-4", contentClassName)}>
        {loading ? (
          <div className="space-y-2" role="status" aria-live="polite">
            <span className="sr-only">Loading…</span>
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        ) : (
          children
        )}
      </div>
      {footer ? (
        <div className="border-t border-hairline px-4 py-2 text-[12px] text-ink-tertiary">{footer}</div>
      ) : null}
    </section>
  );
}
