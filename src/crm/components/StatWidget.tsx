import type { ReactNode } from "react";

import { ArrowDownRight, ArrowRight, ArrowUpRight, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";

import { SURFACE } from "../lib/ui";

export type StatTrend = "up" | "down" | "flat";

export interface StatDelta {
  value: string;
  trend?: StatTrend;
  label?: string;
}

export interface StatWidgetProps {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: LucideIcon;
  delta?: StatDelta;
  className?: string;
}

const TREND_ICONS: Record<StatTrend, LucideIcon> = {
  up: ArrowUpRight,
  down: ArrowDownRight,
  flat: ArrowRight,
};

const TREND_CLASSES: Record<StatTrend, string> = {
  up: "text-accent-text",
  down: "text-ink-secondary",
  flat: "text-ink-tertiary",
};

const TREND_WORDS: Record<StatTrend, string> = {
  up: "Up",
  down: "Down",
  flat: "Flat",
};

export function StatWidget({ label, value, hint, icon: Icon, delta, className }: StatWidgetProps) {
  const trend = delta?.trend ?? "flat";
  const TrendIcon = TREND_ICONS[trend];

  return (
    <section className={cn(SURFACE, "p-4", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate text-[13px] font-medium text-ink-secondary">{label}</h3>
        {Icon ? <Icon size={16} aria-hidden="true" className="shrink-0 text-ink-tertiary" /> : null}
      </div>
      <p className="mt-2 text-[20px] font-semibold tracking-[-0.01em] text-ink tabular-nums">
        {value}
      </p>
      {delta || hint ? (
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
          {delta ? (
            <span
              className={cn("inline-flex items-center gap-0.5 font-medium", TREND_CLASSES[trend])}
            >
              <TrendIcon size={12} aria-hidden="true" />
              <span className="sr-only">{TREND_WORDS[trend]} </span>
              {delta.value}
            </span>
          ) : null}
          {delta?.label ? <span className="text-ink-tertiary">{delta.label}</span> : null}
          {hint ? <span className="text-ink-tertiary">{hint}</span> : null}
        </div>
      ) : null}
    </section>
  );
}
