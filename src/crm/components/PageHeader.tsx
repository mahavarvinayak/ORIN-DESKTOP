import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  meta?: ReactNode;
  className?: string;
}

export function PageHeader({ title, description, actions, meta, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex flex-wrap items-start justify-between gap-3 border-b border-hairline px-4 py-4 min-[1100px]:px-6",
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className="truncate text-[20px] font-semibold tracking-[-0.01em] text-ink">{title}</h1>
        {description ? (
          <p className="mt-1 max-w-[80ch] text-[13px] leading-[18px] text-ink-secondary">
            {description}
          </p>
        ) : null}
        {meta ? (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-ink-tertiary">
            {meta}
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
