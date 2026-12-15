import type { FormEvent, ReactNode } from "react";
import { Loader2, X } from "lucide-react";

export interface CrmCreateModalProps {
  open: boolean;
  title: string;
  description?: string;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void | Promise<void>;
  children: ReactNode;
}

export function CrmCreateModal({
  open,
  title,
  description,
  submitLabel,
  busy = false,
  error = null,
  onClose,
  onSubmit,
  children,
}: CrmCreateModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-hairline bg-panel text-ink shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
            {description ? <p className="mt-0.5 text-[12px] text-ink-secondary">{description}</p> : null}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </header>

        <form onSubmit={(e) => void onSubmit(e)} className="space-y-4 p-5">
          {error ? (
            <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger">
              {error}
            </p>
          ) : null}

          <div className="space-y-3">{children}</div>

          <div className="flex items-center justify-end gap-2 border-t border-hairline pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="ui-button ui-button-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="ui-button ui-button-sm ui-button-primary"
            >
              {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export const CRM_INPUT_CLASS =
  "mt-1 w-full rounded-lg border border-hairline bg-inset px-3 py-2 text-[13px] text-ink outline-none placeholder:text-ink-tertiary focus:border-accent";
