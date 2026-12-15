import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Sparkles,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/cn";

import { humanizeStatus, statusTone, type StatusTone } from "../lib/statusTones";

const TONE_ICONS: Record<StatusTone, LucideIcon> = {
  neutral: Circle,
  accent: Sparkles,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
};

const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: "border-hairline bg-ink/[0.04] text-ink-secondary",
  accent: "border-accent/40 bg-accent/10 text-accent-text",
  success: "border-success/40 bg-success/10 text-success",
  warning: "border-warning/40 bg-warning/10 text-warning",
  danger: "border-danger/40 bg-danger/10 text-danger",
};

export interface StatusBadgeProps {
  status: string;
  label?: string;
  tone?: StatusTone;
  title?: string;
  className?: string;
}

export function StatusBadge({ status, label, tone, title, className }: StatusBadgeProps) {
  const resolvedTone = tone ?? statusTone(status);
  const Icon = TONE_ICONS[resolvedTone];
  const text = label ?? humanizeStatus(status);
  return (
    <span
      title={title}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4",
        TONE_CLASSES[resolvedTone],
        className,
      )}
    >
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{text}</span>
    </span>
  );
}
