import { AlertCircle, Check, Circle, CircleDot, Minus } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export const RAIL_STEPS = [
  { id: "license", label: "License" },
  { id: "installer", label: "ORIN Engine" },
  { id: "icp", label: "Ideal customer" },
  { id: "agent", label: "Agent" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "email", label: "Email" },
  { id: "done", label: "Done" },
] as const;

export type RailStepId = (typeof RAIL_STEPS)[number]["id"];
export type RailStatus = "todo" | "active" | "done" | "skipped" | "error";

export interface ProgressRailProps {
  current: RailStepId;
  statuses?: Partial<Record<RailStepId, RailStatus>>;
  className?: string;
}

const STATUS_TEXT: Record<RailStatus, string> = {
  todo: "Not started",
  active: "In progress",
  done: "Done",
  skipped: "Skipped",
  error: "Needs attention",
};

const STATUS_ICON: Record<RailStatus, ReactNode> = {
  todo: <Circle className="size-4" aria-hidden="true" />,
  active: <CircleDot className="size-4" aria-hidden="true" />,
  done: <Check className="size-4" aria-hidden="true" />,
  skipped: <Minus className="size-4" aria-hidden="true" />,
  error: <AlertCircle className="size-4" aria-hidden="true" />,
};

const STATUS_INK: Record<RailStatus, string> = {
  todo: "text-ink-tertiary",
  active: "text-accent",
  done: "text-success",
  skipped: "text-ink-tertiary",
  error: "text-danger",
};

function statusFor(id: RailStepId, current: RailStepId, statuses: ProgressRailProps["statuses"]): RailStatus {
  const given = statuses?.[id];
  // The current stop reads as in progress unless it already settled one way or another.
  if (id === current && (!given || given === "todo")) return "active";
  return given ?? "todo";
}

/** The six setup stops, with the current one marked for screen readers and every status said in words, not colour alone. */
export function ProgressRail({ current, statuses, className }: ProgressRailProps) {
  return (
    <ol aria-label="Setup progress" className={cn("flex flex-col", className)}>
      {RAIL_STEPS.map(({ id, label }) => {
        const status = statusFor(id, current, statuses);
        return (
          <li
            key={id}
            data-rail-step={id}
            data-status={status}
            aria-current={id === current ? "step" : undefined}
            className="relative flex min-h-10 items-center gap-3 pb-1 last:pb-0"
          >
            <span className={cn("flex size-6 shrink-0 items-center justify-center", STATUS_INK[status])}>{STATUS_ICON[status]}</span>
            <span className={cn("text-[13px] leading-[18px]", status === "active" ? "font-medium text-ink" : "text-ink-secondary")}>{label}</span>
            <span className="sr-only">{STATUS_TEXT[status]}</span>
          </li>
        );
      })}
    </ol>
  );
}
