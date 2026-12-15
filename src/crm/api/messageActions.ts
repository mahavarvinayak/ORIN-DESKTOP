import { serverFetch } from "../../lib/relay-server";
import type { MessageDto } from "../types";
import {
  CrmApiError,
  type CrmApprovalRequest,
  type CrmApprovalStatus,
  type CrmBridge,
  type CrmOutboxRecord,
  type CrmOutboxState,
  type CrmReconcileResolution,
} from "./client";

function bridge(): CrmBridge | undefined {
  return typeof window === "undefined" ? undefined : window.ogb?.crm;
}

function errorMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const error = (body as Record<string, unknown>).error;
  return typeof error === "string" && error.length > 0 ? error : null;
}

async function errorFromResponse(response: Response): Promise<CrmApiError> {
  const fallback = `${response.status} ${response.statusText}`.trim() || `HTTP ${response.status}`;
  try {
    const message = errorMessage(await response.json());
    if (message !== null) return new CrmApiError(message, response.status);
  } catch {
    // Not every error response carries a JSON body.
  }
  return new CrmApiError(fallback, response.status);
}

async function requestJson<T>(path: string, method: string, body?: unknown): Promise<T> {
  const init: RequestInit = {
    method,
    headers:
      body === undefined
        ? { accept: "application/json" }
        : { accept: "application/json", "content-type": "application/json" },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await serverFetch(path, init);
  if (!response.ok) throw await errorFromResponse(response);
  const payload: unknown = await response.json();
  return payload as T;
}

function messagePath(id: string, action: string): string {
  return `/api/crm/messages/${encodeURIComponent(id)}/${action}`;
}

function outboxPath(id: string, action?: string): string {
  const base = `/api/crm/outbox/${encodeURIComponent(id)}`;
  return action === undefined ? base : `${base}/${action}`;
}

/** Review and send actions for outbox messages, over the desktop bridge or the CRM routes. */
export const messageActions = {
  approve(id: string): Promise<MessageDto> {
    const crm = bridge();
    return crm ? crm.approve({ id }) : requestJson<MessageDto>(messagePath(id, "approve"), "POST");
  },
  deny(id: string): Promise<MessageDto> {
    const crm = bridge();
    return crm ? crm.deny({ id }) : requestJson<MessageDto>(messagePath(id, "deny"), "POST");
  },
  send(id: string): Promise<{ state: CrmOutboxState }> {
    const crm = bridge();
    return crm
      ? crm.send({ id })
      : requestJson<{ state: CrmOutboxState }>(messagePath(id, "send"), "POST");
  },
  retry(id: string): Promise<{ state: CrmOutboxState }> {
    const crm = bridge();
    return crm
      ? crm.retry({ id })
      : requestJson<{ state: CrmOutboxState }>(messagePath(id, "retry"), "POST");
  },
  outbox(id: string): Promise<CrmOutboxRecord> {
    const crm = bridge();
    return crm ? crm.outbox({ id }) : requestJson<CrmOutboxRecord>(outboxPath(id), "GET");
  },
  requestApproval(id: string): Promise<CrmApprovalRequest> {
    return requestJson<CrmApprovalRequest>(messagePath(id, "request-approval"), "POST");
  },
  approvalStatus(id: string): Promise<CrmApprovalStatus> {
    return requestJson<CrmApprovalStatus>(messagePath(id, "approval"), "GET");
  },
  reconcile(id: string, resolution: CrmReconcileResolution): Promise<CrmOutboxRecord> {
    return requestJson<CrmOutboxRecord>(outboxPath(id, "reconcile"), "POST", resolution);
  },
};
