// The approval bridge between a CRM draft and the outbound hold.
//
// A CRM draft that needs a person's review opens an outbound hold card on its
// own thread. The card's request id is the handle a decision comes back on:
// allowing it approves the message and queues its outbox row, denying it
// returns the message to DRAFT. The hold and the request service are injected
// so a test can exercise the bridge without a chat store or a network.

import type { OutboundHold, OutboundHoldBot } from "../outbound-hold.ts";
import type { CardCall, OutboundRequestService } from "../outbound-requests.ts";
import type { MessageRow, MessageStatus } from "./types.ts";

/** The message columns the bridge reads and writes. */
export interface ApprovalMessageRepository {
  get(id: string): MessageRow | null;
  update(id: string, patch: Partial<Pick<MessageRow, "status">>): MessageRow | null;
}

export interface ApprovalActivityRepository {
  create(input: {
    entity_type: string;
    entity_id: string;
    type: string;
    detail: string;
  }): unknown;
}

/** The outbox operations a decision needs; the CRM `Outbox` plus an insert satisfies this in the routes. */
export interface ApprovalOutbox {
  get(messageId: string): { readonly state: string } | null;
  /** Ensures the message has a QUEUED row and returns its state. */
  queue(messageId: string): string;
  /** Removes a pending QUEUED row when a message is denied. */
  cancel?(messageId: string): void;
}

/** One open card, kept so a decision by request id can find its CRM message. */
export interface PendingApproval {
  readonly messageId: string;
  readonly threadId: string;
}

/** Where open cards are recorded; a `Map` satisfies it, and the routes back it with the CRM database. */
export interface PendingApprovalStore {
  get(requestId: string): PendingApproval | undefined;
  set(requestId: string, entry: PendingApproval): void;
  delete(requestId: string): void;
  entries(): IterableIterator<[string, PendingApproval]>;
}

export interface ApprovalDeps {
  readonly messages: ApprovalMessageRepository;
  readonly activities: ApprovalActivityRepository;
  readonly outbox: ApprovalOutbox;
  readonly hold: OutboundHold;
  readonly outboundRequests: OutboundRequestService;
  /** The thread whose card asks the person about this message. */
  readonly threadForMessage: (messageId: string) => string;
  readonly bot: OutboundHoldBot;
  readonly tool: string;
  readonly callsFor: (messageId: string) => CardCall[];
  /** The request id of the card the hold just posted on this thread. */
  readonly openRequestId: (threadId: string) => string | null;
  /** Open cards by request id; one entry per message. */
  readonly pending: PendingApprovalStore;
  /** Optional hook invoked after marking APPROVED; return an outbox state string to override immediate queueing. */
  readonly onApproved?: (message: MessageRow) => string | undefined;
}

export type RequestApprovalResult =
  | { readonly ok: true; readonly requestId: string; readonly created: boolean; readonly message: MessageRow }
  | { readonly ok: false; readonly reason: "NOT_FOUND" | "NOT_DRAFT" | "NO_CARD" };

export type ApprovalDecision = "allow" | "deny";

export type ResolveApprovalResult =
  | { readonly ok: true; readonly messageId: string; readonly status: MessageStatus; readonly outbox: string | null }
  | { readonly ok: false; readonly reason: "NOT_FOUND" };

export interface ApprovalStatus {
  readonly messageId: string;
  readonly status: MessageStatus;
  readonly waiting: boolean;
  readonly requestId: string | null;
}

export type ApprovalStatusResult =
  | { readonly ok: true; readonly value: ApprovalStatus }
  | { readonly ok: false; readonly reason: "NOT_FOUND" };

function openEntry(deps: ApprovalDeps, messageId: string): { requestId: string; threadId: string } | null {
  const threadId = deps.threadForMessage(messageId);
  const open = new Set(deps.outboundRequests.pending(threadId));
  for (const [requestId, entry] of deps.pending.entries()) {
    if (entry.messageId !== messageId || entry.threadId !== threadId) continue;
    // A live hold on this thread must still know the request. With none live
    // (a restart dropped them all) the persisted entry is the record.
    if (open.size > 0 && !open.has(requestId)) continue;
    return { requestId, threadId };
  }
  return null;
}

/**
 * Opens the hold card for a draft and moves it to PENDING_HUMAN_APPROVAL.
 * A message that already has an open card reuses it: one open request per
 * message.
 */
export function requestApproval(messageId: string, deps: ApprovalDeps): RequestApprovalResult {
  const message = deps.messages.get(messageId);
  if (message === null) return { ok: false, reason: "NOT_FOUND" };

  const existing = openEntry(deps, messageId);
  if (existing !== null) {
    const current = deps.messages.get(messageId) ?? message;
    const pending =
      current.status === "PENDING_HUMAN_APPROVAL"
        ? current
        : deps.messages.update(messageId, { status: "PENDING_HUMAN_APPROVAL" }) ?? current;
    return { ok: true, requestId: existing.requestId, created: false, message: pending };
  }

  if (message.status !== "DRAFT" && message.status !== "PENDING_HUMAN_APPROVAL") {
    return { ok: false, reason: "NOT_DRAFT" };
  }

  const threadId = deps.threadForMessage(messageId);
  // The hold posts its card before it waits on the answer, so the request id is
  // readable as soon as the call returns.
  const answer = deps.hold.hold({
    bot: deps.bot,
    threadId,
    tool: deps.tool,
    calls: deps.callsFor(messageId),
    opaque: false,
    fullAccess: false,
    active: () => true,
  });
  const requestId = deps.openRequestId(threadId);
  if (requestId === null || !deps.outboundRequests.pending(threadId).includes(requestId)) {
    return { ok: false, reason: "NO_CARD" };
  }

  deps.pending.set(requestId, { messageId, threadId });
  void answer
    .then(() => {
      if (deps.pending.get(requestId)?.messageId === messageId) deps.pending.delete(requestId);
    })
    .catch(() => undefined);

  const updated = deps.messages.update(messageId, { status: "PENDING_HUMAN_APPROVAL" });
  deps.activities.create({
    entity_type: "message",
    entity_id: messageId,
    type: "approval_requested",
    detail: JSON.stringify({ requestId, threadId }),
  });
  return { ok: true, requestId, created: true, message: updated ?? message };
}

/**
 * Settles an open card. Allow approves the message and queues its outbox row;
 * deny returns it to DRAFT. Either decision is recorded as an activity.
 */
export function resolveApproval(requestId: string, decision: ApprovalDecision, deps: ApprovalDeps): ResolveApprovalResult {
  const entry = deps.pending.get(requestId);
  if (entry === undefined) return { ok: false, reason: "NOT_FOUND" };

  // Settles the live hold when this process still has it. After a restart the
  // hold is gone, but the persisted entry still decides the CRM side.
  deps.outboundRequests.resolve({ threadId: entry.threadId, requestId, behavior: decision });
  deps.pending.delete(requestId);

  const message = deps.messages.get(entry.messageId);
  if (message === null) return { ok: false, reason: "NOT_FOUND" };

  if (decision === "allow") {
    if (message.direction !== "OUT" || message.channel !== "EMAIL") {
      return { ok: true, messageId: entry.messageId, status: message.status, outbox: "DISABLED" };
    }
    const updated = deps.messages.update(entry.messageId, { status: "APPROVED" });
    const approved = updated ?? { ...message, status: "APPROVED" as const };
    const overridden = deps.onApproved?.(approved);
    const outbox = overridden !== undefined ? overridden : deps.outbox.queue(entry.messageId);
    deps.activities.create({
      entity_type: "message",
      entity_id: entry.messageId,
      type: "approval_allowed",
      detail: JSON.stringify({ requestId, outbox }),
    });
    return { ok: true, messageId: entry.messageId, status: approved.status, outbox };
  }

  const updated = deps.messages.update(entry.messageId, { status: "DRAFT" });
  deps.outbox.cancel?.(entry.messageId);
  deps.activities.create({
    entity_type: "message",
    entity_id: entry.messageId,
    type: "approval_denied",
    detail: JSON.stringify({ requestId }),
  });
  return { ok: true, messageId: entry.messageId, status: updated?.status ?? "DRAFT", outbox: null };
}

/** The message's review state and the card still waiting on it, if any. */
export function approvalStatus(messageId: string, deps: ApprovalDeps): ApprovalStatusResult {
  const message = deps.messages.get(messageId);
  if (message === null) return { ok: false, reason: "NOT_FOUND" };
  const entry = openEntry(deps, messageId);
  return {
    ok: true,
    value: { messageId, status: message.status, waiting: entry !== null, requestId: entry?.requestId ?? null },
  };
}
