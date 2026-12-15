import { AlertTriangle, CheckCircle2 } from "lucide-react";

import { cn } from "@/lib/cn";

import type { CrmToast } from "../hooks/useCrmMutation";

export interface MutationNoticeProps {
  toast: CrmToast | null;
}

/** The toast a mutation hands back, shown under the record panel. */
export function MutationNotice({ toast }: MutationNoticeProps) {
  if (!toast) return null;
  const error = toast.tone === "error";
  const Icon = error ? AlertTriangle : CheckCircle2;
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        "mt-3 flex animate-fade-in items-start gap-1.5 text-[12px] motion-reduce:animate-none",
        error ? "text-danger" : "text-success",
      )}
    >
      <Icon size={14} aria-hidden="true" className="mt-px shrink-0" />
      {toast.message}
    </p>
  );
}
