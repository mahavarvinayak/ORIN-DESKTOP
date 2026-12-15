import type { ReactNode } from "react";

import { Clock, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";

import { formatRelativeTime } from "../lib/format";
import type { StatusTone } from "../lib/statusTones";
import { NUMERIC } from "../lib/ui";
import { EmptyState } from "./EmptyState";

export interface TimelineItem {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  timestamp: string;
  icon?: LucideIcon;
  tone?: StatusTone;
}

const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: "text-ink-tertiary",
  accent: "text-accent-text",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

export interface TimelineProps {
  items: readonly TimelineItem[];
  emptyTitle?: string;
  emptyDescription?: string;
  now?: number;
  className?: string;
}

export function Timeline({
  items,
  emptyTitle = "No activity yet",
  emptyDescription,
  now,
  className,
}: TimelineProps) {
  if (items.length === 0) {
    return (
      <EmptyState
        compact
        title={emptyTitle}
        description={emptyDescription}
        className={className}
      />
    );
  }

  return (
    <ol className={cn("relative ms-2 border-s border-hairline", className)}>
      {items.map((item) => {
        const Icon = item.icon ?? Clock;
        const label = formatRelativeTime(item.timestamp, now);
        return (
          <li key={item.id} className="relative pb-5 ps-6 last:pb-0">
            <span
              className={cn(
                "absolute -start-2.5 top-0 flex size-5 items-center justify-center rounded-full bg-card",
                TONE_CLASSES[item.tone ?? "neutral"],
              )}
            >
              <Icon size={14} aria-hidden="true" />
            </span>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <p className="text-[13px] font-medium text-ink">{item.title}</p>
              <time
                dateTime={item.timestamp}
                title={item.timestamp}
                className={cn("text-[12px] font-medium text-ink-tertiary", NUMERIC)}
              >
                {label}
              </time>
            </div>
            {item.description ? (
              <div className="mt-0.5 text-[13px] text-ink-secondary">{item.description}</div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
