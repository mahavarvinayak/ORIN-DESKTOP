import type { ReactNode } from "react";

import { X } from "lucide-react";

import { cn } from "@/lib/cn";

import type { CrmObject } from "../api/client";
import { useCrmRecord } from "../hooks/useCrmRecord";
import { formatDateTime } from "../lib/format";
import { NUMERIC, SURFACE } from "../lib/ui";
import { ErrorState } from "./ErrorState";
import { Skeleton } from "./Skeleton";

export interface RecordPanelProps {
  object: CrmObject;
  id: string | number | null;
  title: string;
  onClose: () => void;
  actions?: ReactNode;
  notice?: ReactNode;
  /** Object-specific detail shown under the record fields, such as a message's outbox state. */
  details?: ReactNode;
}

const SKIPPED_FIELDS: ReadonlySet<string> = new Set(["id", "created_at", "updated_at"]);

function formatJson(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item)).join(", ") || null;
    if (parsed !== null && typeof parsed === "object") {
      const entries = Object.entries(parsed as Record<string, unknown>);
      return (
        entries
          .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
          .join(" · ") || null
      );
    }
    if (typeof parsed === "string") return parsed;
  } catch {
    return null;
  }
  return null;
}

function displayValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "string") {
    if (key.endsWith("_at")) return formatDateTime(value);
    if (value.startsWith("[") || value.startsWith("{")) {
      return formatJson(value) ?? value;
    }
    return value;
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** The trailing detail panel for a clicked row, backed by `useCrmRecord`. */
export function RecordPanel({ object, id, title, onClose, actions, notice, details }: RecordPanelProps) {
  const { record, status, error, refresh } = useCrmRecord(object, id);

  if (id === null) return null;

  const fields = record
    ? Object.entries(record as unknown as Record<string, unknown>).filter(
        ([key]) => !SKIPPED_FIELDS.has(key),
      )
    : [];

  return (
    <section
      aria-label="Record details"
      aria-busy={status === "loading" || undefined}
      className={cn(SURFACE, "mt-4 animate-panel-in p-4 motion-reduce:animate-none")}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-[14px] font-semibold text-ink">{title}</h2>
          <p className="truncate text-[12px] text-ink-tertiary">
            {object} · {String(id)}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close details"
          title="Close details"
          onClick={onClose}
          className="ui-icon-button"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </header>

      {actions ? <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div> : null}
      {notice}

      {status === "loading" ? (
        <div className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2" role="status" aria-live="polite">
          <span className="sr-only">Loading…</span>
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="space-y-1.5">
              <Skeleton className="h-2.5 w-16" />
              <Skeleton className="h-3.5 w-32" />
            </div>
          ))}
        </div>
      ) : error ? (
        <ErrorState compact message={error.message} onRetry={refresh} />
      ) : (
        <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {fields.map(([key, value]) => {
            const text = displayValue(key, value);
            return (
              <div key={key} className="min-w-0">
                <dt className="text-[11px] text-ink-tertiary">{key.replaceAll("_", " ")}</dt>
                <dd
                  className={cn("truncate text-[13px] text-ink", NUMERIC)}
                  title={text}
                >
                  {text}
                </dd>
              </div>
            );
          })}
        </dl>
      )}

      {details ? <div className="mt-4 border-t border-hairline pt-3">{details}</div> : null}
    </section>
  );
}
