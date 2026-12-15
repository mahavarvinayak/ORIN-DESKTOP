import { useEffect, useMemo, useState } from "react";

import { Ban, Check, Send } from "lucide-react";

import { cn } from "@/lib/cn";

import { crmApiError, type CrmApprovalStatus, type CrmOutboxState } from "../api/client";
import { messageActions } from "../api/messageActions";
import { useCrmList } from "../hooks/useCrmList";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { MOTION_HOVER, NUMERIC, SURFACE } from "../lib/ui";
import type { MessageDto } from "../types";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { MutationNotice } from "./MutationNotice";
import { Skeleton } from "./Skeleton";
import { StatusBadge } from "./StatusBadge";

export interface ApprovalPanelProps {
  className?: string;
}

const REVIEWABLE: ReadonlySet<MessageDto["status"]> = new Set([
  "PENDING_HUMAN_APPROVAL",
  "APPROVED",
]);

function ApprovalRequestLink({ messageId, version }: { messageId: string; version: number }) {
  const [status, setStatus] = useState<CrmApprovalStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setStatus(null);
    setError(null);
    messageActions
      .approvalStatus(messageId)
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch((cause: unknown) => {
        if (active) setError(crmApiError(cause).message);
      });
    return () => {
      active = false;
    };
  }, [messageId, version]);

  if (error !== null) {
    return (
      <span className="text-[11px] text-ink-tertiary" title={error}>
        Request unavailable
      </span>
    );
  }
  return (
    <span
      className="text-[11px] text-ink-tertiary"
      title="Chat approval request id"
    >
      {status?.waiting && status.requestId ? `Request ${status.requestId}` : "No open request"}
    </span>
  );
}

/** The outbox messages waiting on a person: approve, deny, then send. */
export function ApprovalPanel({ className }: ApprovalPanelProps) {
  const list = useCrmList("messages");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [approvalVersion, setApprovalVersion] = useState(0);

  const run = async (id: string, action: () => Promise<unknown>) => {
    setBusyId(id);
    try {
      await action();
    } finally {
      setBusyId(null);
    }
  };

  const approve = useCrmMutation<string, MessageDto>({
    mutationFn: (id) => messageActions.approve(id),
    optimistic: (id) =>
      list.patch((items) =>
        items.map((message) =>
          message.id === id ? { ...message, status: "APPROVED" } : message,
        ),
      ),
    onSuccess: (updated) => {
      list.patch((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      setApprovalVersion((version) => version + 1);
    },
    successToast: () => "Message approved",
  });

  const deny = useCrmMutation<string, MessageDto>({
    mutationFn: (id) => messageActions.deny(id),
    optimistic: (id) =>
      list.patch((items) =>
        items.map((message) => (message.id === id ? { ...message, status: "DRAFT" } : message)),
      ),
    onSuccess: (updated) => {
      list.patch((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      setApprovalVersion((version) => version + 1);
    },
    successToast: () => "Message returned to draft",
  });

  const send = useCrmMutation<string, { state: CrmOutboxState }>({
    mutationFn: (id) => messageActions.send(id),
    optimistic: (id) =>
      list.patch((items) =>
        items.map((message) => (message.id === id ? { ...message, status: "SENDING" } : message)),
      ),
    successToast: (outcome) => `Send queued: ${outcome.state.toLowerCase()}`,
  });

  const rows = useMemo(
    () =>
      list.items.filter(
        (message) => message.direction === "OUT" && REVIEWABLE.has(message.status),
      ),
    [list.items],
  );

  const busy = approve.pending || deny.pending || send.pending;
  const toast = approve.toast ?? deny.toast ?? send.toast;

  return (
    <section
      aria-label="Approval queue"
      aria-busy={busy || undefined}
      className={className ?? SURFACE}
    >
      <header className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3">
        <h2 className="text-[14px] font-semibold text-ink">Approval queue</h2>
        <span className={cn("text-[12px] text-ink-tertiary", NUMERIC)}>{rows.length} waiting</span>
      </header>

      {list.status === "loading" ? (
        <div className="space-y-3 p-4" role="status" aria-live="polite">
          <span className="sr-only">Loading…</span>
          {Array.from({ length: 2 }, (_, index) => (
            <div key={index} className="flex items-start gap-3">
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-4 w-24" />
              </div>
              <Skeleton className="h-7 w-24" />
            </div>
          ))}
        </div>
      ) : list.error ? (
        <ErrorState compact message={list.error.message} onRetry={list.refresh} />
      ) : rows.length === 0 ? (
        <EmptyState
          compact
          title="Nothing to review"
          description="Messages that need a person appear here before they can be sent."
        />
      ) : (
        <ul className="divide-y divide-hairline">
          {rows.map((message) => {
            const pending = busyId === message.id;
            return (
              <li
                key={message.id}
                aria-busy={pending || undefined}
                className={cn(
                  "flex flex-wrap items-start gap-3 px-4 py-3",
                  MOTION_HOVER,
                  "hover:bg-ink/[0.03]",
                  pending && "opacity-60",
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">{message.subject}</p>
                  <p className="truncate text-[12px] text-ink-tertiary">{message.body}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <StatusBadge status={message.status} />
                    <span className="text-[11px] text-ink-tertiary">
                      {message.channel} · human {message.human_score}
                    </span>
                    <ApprovalRequestLink messageId={message.id} version={approvalVersion} />
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    className="ui-button ui-button-sm"
                    disabled={busy || message.status === "APPROVED"}
                    onClick={() => void run(message.id, () => approve.mutate(message.id))}
                  >
                    <Check size={13} aria-hidden="true" />
                    Approve
                  </button>
                  <button
                    type="button"
                    className="ui-button ui-button-sm"
                    disabled={busy}
                    onClick={() => void run(message.id, () => deny.mutate(message.id))}
                  >
                    <Ban size={13} aria-hidden="true" />
                    Deny
                  </button>
                  <button
                    type="button"
                    className="ui-button ui-button-sm"
                    disabled={busy || message.status !== "APPROVED"}
                    onClick={() => void run(message.id, () => send.mutate(message.id))}
                  >
                    <Send size={13} aria-hidden="true" />
                    Send
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="px-4 pb-3">
        <MutationNotice toast={toast} />
      </div>
    </section>
  );
}
