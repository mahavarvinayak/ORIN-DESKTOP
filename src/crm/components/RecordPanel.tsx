import type { ReactNode } from "react";

import { ExternalLink, X } from "lucide-react";

import { openExternalLink } from "@/lib/app-links";
import { cn } from "@/lib/cn";

import type { CrmObject } from "../api/client";
import { useCrmRecord } from "../hooks/useCrmRecord";
import { formatDateTime } from "../lib/format";
import { normalizeExternalUrl } from "../lib/links";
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
  /** Object-specific detail shown under the record fields, such as LinkedIn Co-Pilot or outbox state. */
  details?: ReactNode;
  /** Optional allowlist overriding the curated per-object field list. */
  visibleFields?: readonly string[];
  /** Optional labels overriding default field labels. */
  fieldLabels?: Readonly<Record<string, string>>;
}

const SKIPPED_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "created_at",
  "updated_at",
  "company_id",
  "person_id",
  "opportunity_id",
  "campaign_id",
  "entity_id",
]);

const DEFAULT_VISIBLE_FIELDS: Partial<Record<CrmObject, readonly string[]>> = {
  people: ["title", "email", "email_status", "location"],
  companies: ["domain", "linkedin_url", "size", "summary"],
  opportunities: ["stage", "icp_score", "proof_hook", "source", "value"],
  messages: ["channel", "status", "subject", "body", "human_score", "sent_at"],
  campaigns: ["name", "status", "daily_cap", "drip_min", "drip_max"],
};

const DEFAULT_LABELS: Readonly<Record<string, string>> = {
  full_name: "Name",
  title: "Role",
  email: "Email",
  email_status: "Email status",
  location: "Location",
  domain: "Website",
  linkedin_url: "LinkedIn",
  size: "Team size",
  summary: "Summary",
  stage: "Stage",
  icp_score: "ICP score",
  proof_hook: "Why now",
  source: "Source",
  value: "Value",
  channel: "Channel",
  status: "Status",
  subject: "Subject",
  body: "Message",
  human_score: "Human score",
  sent_at: "Sent",
  daily_cap: "Daily cap",
  drip_min: "Drip min (m)",
  drip_max: "Drip max (m)",
};

const WIDE_FIELDS: ReadonlySet<string> = new Set(["summary", "proof_hook", "body", "subject"]);
const LINK_FIELDS: ReadonlySet<string> = new Set(["domain", "linkedin_url"]);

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

function labelFor(key: string, overrides?: Readonly<Record<string, string>>): string {
  if (overrides && overrides[key]) return overrides[key];
  if (DEFAULT_LABELS[key]) return DEFAULT_LABELS[key];
  const raw = key.replaceAll("_", " ");
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function singularObject(object: CrmObject): string {
  if (object === "companies") return "Company";
  if (object === "people") return "Person";
  if (object === "opportunities") return "Opportunity";
  if (object === "activities") return "Activity";
  return object.charAt(0).toUpperCase() + object.slice(1, -1);
}

/** The trailing detail panel for a clicked row, backed by `useCrmRecord`. */
export function RecordPanel({
  object,
  id,
  title,
  onClose,
  actions,
  notice,
  details,
  visibleFields,
  fieldLabels,
}: RecordPanelProps) {
  const { record, status, error, refresh } = useCrmRecord(object, id);

  if (id === null) return null;

  const rec = record as unknown as Record<string, unknown> | null;
  const allowlist = visibleFields ?? DEFAULT_VISIBLE_FIELDS[object];
  const fields: Array<[string, unknown]> = rec
    ? allowlist
      ? allowlist.filter((key) => Object.prototype.hasOwnProperty.call(rec, key)).map((key) => [key, rec[key]])
      : Object.entries(rec).filter(([key]) => !SKIPPED_FIELDS.has(key))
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
          <p className="truncate text-[12px] text-ink-tertiary">{singularObject(object)}</p>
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
      ) : fields.length > 0 ? (
        <dl className="mt-3 grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
          {fields.map(([key, value]) => {
            const text = displayValue(key, value);
            const href =
              typeof value === "string" && (LINK_FIELDS.has(key) || /^https?:\/\//iu.test(value.trim()))
                ? normalizeExternalUrl(value)
                : null;
            const wide = WIDE_FIELDS.has(key);
            return (
              <div key={key} className={cn("min-w-0", wide ? "sm:col-span-2" : "")}>
                <dt className="text-[11px] text-ink-tertiary">{labelFor(key, fieldLabels)}</dt>
                <dd
                  className={cn(
                    "text-[13px] text-ink",
                    wide ? "whitespace-pre-wrap break-words" : "truncate",
                    NUMERIC,
                  )}
                  title={wide ? undefined : text}
                >
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(event) => {
                        event.preventDefault();
                        void openExternalLink(href);
                      }}
                      className="inline-flex max-w-full items-center gap-1 text-accent underline-offset-2 hover:underline"
                    >
                      <span className="truncate">{text}</span>
                      <ExternalLink size={11} aria-hidden="true" className="shrink-0" />
                    </a>
                  ) : (
                    text
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}

      {details ? <div className="mt-4 border-t border-hairline pt-3">{details}</div> : null}
    </section>
  );
}
