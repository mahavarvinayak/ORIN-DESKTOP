import { useState, type ReactNode, useEffect } from "react";

import { cn } from "@/lib/cn";

import type {
  CrmApiError,
  CrmOutboxRecord,
  CrmReconcileResolution,
} from "../api/client";
import { formatDateTime } from "../lib/format";
import { NUMERIC } from "../lib/ui";
import { StatusBadge } from "./StatusBadge";

const INPUT_CLASS =
  "mt-1 h-8 w-full rounded-lg border border-hairline bg-inset px-2.5 text-[13px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus";

export interface OutboxDetailsProps {
  record: CrmOutboxRecord | null;
  status: "idle" | "loading" | "ready" | "error";
  error: CrmApiError | null;
  reconcileOpen: boolean;
  reconciling: boolean;
  onReconcile: (resolution: CrmReconcileResolution) => void;
  notice?: ReactNode;
}

function Field({ label, value, title }: { label: string; value: ReactNode; title?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-ink-tertiary">{label}</dt>
      <dd className={cn("truncate text-[13px] text-ink", NUMERIC)} title={title}>
        {value}
      </dd>
    </div>
  );
}

/** The outbox send record for a message, and the reconcile form for an UNKNOWN send. */
export function OutboxDetails({
  record,
  status,
  error,
  reconcileOpen,
  reconciling,
  onReconcile,
  notice,
}: OutboxDetailsProps) {
  const [providerMsgId, setProviderMsgId] = useState("");
  const [failure, setFailure] = useState("");

  useEffect(() => {
    setProviderMsgId("");
    setFailure("");
  }, [record, reconcileOpen]);

  if (status === "loading") {
    return <p className="text-[12px] text-ink-tertiary">Loading outbox state…</p>;
  }

  if (status === "error") {
    return (
      <p className="text-[12px] text-ink-tertiary">
        {error?.status === 404 ? "No outbox record for this message." : (error?.message ?? "Outbox state unavailable.")}
      </p>
    );
  }

  if (record === null) {
    return <p className="text-[12px] text-ink-tertiary">No outbox record for this message.</p>;
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[12px] font-semibold text-ink">Outbox</h3>
        <StatusBadge status={record.state} />
        <span className="text-[11px] text-ink-tertiary">
          {record.outcome_known === 1 ? "Outcome known" : "Outcome unknown"}
        </span>
      </div>

      <dl className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <Field label="Attempts" value={record.attempts} />
        <Field label="Provider" value={record.provider} />
        <Field
          label="Provider message id"
          value={record.provider_msg_id ?? "-"}
          title={record.provider_msg_id ?? undefined}
        />
        <Field
          label="Next attempt"
          value={record.next_attempt_at ? formatDateTime(record.next_attempt_at) : "-"}
        />
        <Field
          label="Last error"
          value={record.last_error ?? "-"}
          title={record.last_error ?? undefined}
        />
        <Field label="Updated" value={formatDateTime(record.updated_at)} />
      </dl>

      {reconcileOpen && record.state === "UNKNOWN" ? (
        <div className="mt-3 rounded-lg border border-hairline bg-ink/[0.02] p-3">
          <p className="text-[12px] text-ink-secondary">
            The provider may have accepted this send. Reconcile it with the provider&apos;s verdict
            before retrying.
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="block text-[11px] text-ink-tertiary">
              Provider message id
              <input
                type="text"
                value={providerMsgId}
                onChange={(event) => setProviderMsgId(event.target.value)}
                placeholder="Provider message id"
                className={INPUT_CLASS}
              />
            </label>
            <label className="block text-[11px] text-ink-tertiary">
              Failure reason
              <input
                type="text"
                value={failure}
                onChange={(event) => setFailure(event.target.value)}
                placeholder="Failure reason"
                className={INPUT_CLASS}
              />
            </label>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="ui-button ui-button-sm"
              disabled={reconciling || providerMsgId.trim() === ""}
              onClick={() => onReconcile({ state: "SENT", providerMsgId: providerMsgId.trim() })}
            >
              Mark sent
            </button>
            <button
              type="button"
              className="ui-button ui-button-sm"
              disabled={reconciling || failure.trim() === ""}
              onClick={() => onReconcile({ state: "FAILED", error: failure.trim() })}
            >
              Mark failed
            </button>
          </div>
        </div>
      ) : null}

      {notice}
    </div>
  );
}
