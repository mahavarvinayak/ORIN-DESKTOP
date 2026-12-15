import { useEffect, useState } from "react";

import { crmApiError, type CrmApprovalStatus } from "../api/client";
import { messageActions } from "../api/messageActions";
import { humanizeStatus } from "../lib/statusTones";

export interface ApprovalStatusProps {
  messageId: string;
  /** Bump to re-read the status after a review action. */
  version?: number;
  /** A request id returned by the latest request, shown before the status arrives. */
  requestId?: string | null;
}

/** The message's review state and open approval request id, read from the approval route. */
export function ApprovalStatus({ messageId, version = 0, requestId = null }: ApprovalStatusProps) {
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

  const statusLabel =
    status !== null && typeof status.status === "string"
      ? humanizeStatus(status.status)
      : "Requested";
  const id = requestId ?? (typeof status?.requestId === "string" ? status.requestId : null);

  if (error !== null) {
    return (
      <p className="text-[11px] text-ink-tertiary" title={error}>
        Approval status unavailable
      </p>
    );
  }

  if (status === null && id === null) {
    return (
      <p role="status" className="text-[11px] text-ink-tertiary">
        Checking approval…
      </p>
    );
  }

  return (
    <p role="status" className="text-[11px] text-ink-tertiary">
      Approval: {statusLabel}
      {status?.waiting === true ? " · waiting" : ""}
      {id !== null ? ` · request ${id}` : ""}
    </p>
  );
}
