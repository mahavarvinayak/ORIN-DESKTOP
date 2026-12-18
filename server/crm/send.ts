// The send pipeline for one outbox row: claim a message, hand it to its
// provider's Sender, then record the outcome under the claim token.
//
// The claim is a compare-and-swap that commits before the provider is called,
// so no database transaction is ever held across a send. Every write after the
// send is guarded by the claim token: a worker whose lease was superseded can
// never overwrite the newer owner's row or message.
//
// A Sender reports a definite rejection as "rejected". A throw means the
// outcome is uncertain (timeout, dropped connection, crash): the provider may
// have accepted the message, so the outbox row becomes UNKNOWN and the message
// stays SENDING until reconcile decides.

import type { ClaimResult } from "./outbox.ts";
import type { MessageChannel, MessageRow } from "./types.ts";

export const SEND_PROVIDERS = ["smtp", "linkedin", "composio"] as const;
export type SendProvider = (typeof SEND_PROVIDERS)[number];

export function isSendProvider(value: string): value is SendProvider {
  return (SEND_PROVIDERS as readonly string[]).includes(value);
}

/** What a Sender needs to hand one message to its provider. */
export interface SendRequest {
  readonly messageId: string;
  readonly idempotencyKey: string;
  readonly provider: SendProvider;
  readonly channel: MessageChannel;
  readonly subject: string;
  readonly body: string;
  readonly personId: string | null;
  readonly opportunityId: string | null;
}

export type SenderReply =
  | {
      readonly outcome: "accepted";
      readonly providerMsgId: string;
      readonly sentFolderUid?: string | null;
    }
  | {
      readonly outcome: "rejected";
      readonly error: string;
      readonly retryAt?: Date | null;
    }
  | { readonly outcome: "unknown"; readonly reason: string };

/** One provider's way of sending. Implementations may do I/O; this module never does. */
export interface Sender {
  send(request: SendRequest): SenderReply | Promise<SenderReply>;
}

export type Senders = Partial<Record<SendProvider, Sender>>;

/** The outbox operations the pipeline needs; `Outbox` satisfies this structurally. */
export interface SendOutbox {
  claim(messageId: string, now: Date): ClaimResult;
  release(
    messageId: string,
    claimToken: string,
    now: Date,
    nextAttemptAt?: Date | null,
  ): boolean;
  markSent(
    messageId: string,
    claimToken: string,
    sent: { readonly providerMsgId: string; readonly sentFolderUid?: string | null },
    now: Date,
  ): boolean;
  markFailed(
    messageId: string,
    claimToken: string,
    error: string,
    now: Date,
    nextAttemptAt?: Date | null,
  ): boolean;
  markUnknown(
    messageId: string,
    claimToken: string,
    now: Date,
    reason?: string,
  ): boolean;
}

export interface SendMessageRepository {
  get(id: string): MessageRow | null;
  update(
    id: string,
    patch: Partial<Pick<MessageRow, "status" | "sent_at">>,
  ): unknown;
}

export interface SendActivityRepository {
  create(input: {
    entity_type: string;
    entity_id: string;
    type: string;
    detail: string;
  }): unknown;
}

export interface SendDeps {
  readonly outbox: SendOutbox;
  readonly messages: SendMessageRepository;
  readonly activities: SendActivityRepository;
  readonly senders: Senders;
  readonly now: () => Date;
  readonly canSend?: (message: MessageRow) => boolean;
  readonly onSent?: (message: MessageRow, providerMsgId: string, at: Date) => void;
}

export type SkipReason =
  | "NOT_FOUND"
  | "IN_FLIGHT"
  | "LEASE_EXPIRED"
  | "NOT_CLAIMABLE"
  | "NO_SENDER"
  | "MESSAGE_MISSING"
  | "NOT_APPROVED"
  | "INVALID_DIRECTION"
  | "INVALID_CHANNEL"
  | "BLOCKED"
  | "STALE_CLAIM";

export type SendMessageResult =
  | { readonly outcome: "SENT"; readonly providerMsgId: string }
  | { readonly outcome: "FAILED"; readonly error: string }
  | { readonly outcome: "UNKNOWN"; readonly reason: string }
  | { readonly outcome: "SKIPPED"; readonly reason: SkipReason };

function recordActivity(
  deps: SendDeps,
  messageId: string,
  type: string,
  detail: Record<string, unknown>,
): void {
  deps.activities.create({
    entity_type: "message",
    entity_id: messageId,
    type,
    detail: JSON.stringify(detail),
  });
}

function errorReason(error: unknown): string {
  return error instanceof Error ? error.message : "sender failed";
}

function requestFor(
  message: MessageRow,
  record: { readonly idempotency_key: string },
  provider: SendProvider,
): SendRequest {
  return {
    messageId: message.id,
    idempotencyKey: record.idempotency_key,
    provider,
    channel: message.channel,
    subject: message.subject,
    body: message.body,
    personId: message.person_id,
    opportunityId: message.opportunity_id,
  };
}

/**
 * Claims and sends one message. Returns what happened, and never throws for a
 * provider failure: only a broken outbox write (such as a duplicate provider
 * message id) escapes.
 */
export async function sendMessage(
  messageId: string,
  deps: SendDeps,
): Promise<SendMessageResult> {
  const claim = deps.outbox.claim(messageId, deps.now());
  if (!claim.claimed) {
    return { outcome: "SKIPPED", reason: claim.reason };
  }
  const { claimToken, record } = claim;

  const message = deps.messages.get(messageId);
  if (message === null) {
    deps.outbox.release(messageId, claimToken, deps.now());
    return { outcome: "SKIPPED", reason: "MESSAGE_MISSING" };
  }
  if (message.direction !== "OUT") {
    deps.outbox.release(messageId, claimToken, deps.now());
    return { outcome: "SKIPPED", reason: "INVALID_DIRECTION" };
  }
  if (message.channel !== "EMAIL") {
    deps.outbox.release(messageId, claimToken, deps.now());
    return { outcome: "SKIPPED", reason: "INVALID_CHANNEL" };
  }
  if (message.status !== "APPROVED") {
    deps.outbox.release(messageId, claimToken, deps.now());
    return { outcome: "SKIPPED", reason: "NOT_APPROVED" };
  }
  if (deps.canSend !== undefined && !deps.canSend(message)) {
    deps.outbox.release(messageId, claimToken, deps.now());
    return { outcome: "SKIPPED", reason: "BLOCKED" };
  }

  const provider = isSendProvider(record.provider) ? record.provider : null;
  const sender = provider === null ? undefined : deps.senders[provider];
  if (provider === null || sender === undefined) {
    deps.outbox.release(messageId, claimToken, deps.now());
    return { outcome: "SKIPPED", reason: "NO_SENDER" };
  }

  let reply: SenderReply;
  deps.messages.update(messageId, { status: "SENDING" });
  try {
    reply = await sender.send(requestFor(message, record, provider));
  } catch (error) {
    const reason = errorReason(error);
    const marked = deps.outbox.markUnknown(
      messageId,
      claimToken,
      deps.now(),
      reason,
    );
    return marked
      ? { outcome: "UNKNOWN", reason }
      : { outcome: "SKIPPED", reason: "STALE_CLAIM" };
  }

  const at = deps.now();
  if (reply.outcome === "accepted") {
    const marked = deps.outbox.markSent(
      messageId,
      claimToken,
      { providerMsgId: reply.providerMsgId, sentFolderUid: reply.sentFolderUid ?? null },
      at,
    );
    if (!marked) return { outcome: "SKIPPED", reason: "STALE_CLAIM" };

    deps.messages.update(messageId, { status: "SENT", sent_at: at.toISOString() });
    recordActivity(deps, messageId, "sent", {
      provider,
      providerMsgId: reply.providerMsgId,
    });
    try {
      deps.onSent?.(message, reply.providerMsgId, at);
    } catch {
      // Never undo or mask a send already recorded as accepted.
    }
    return { outcome: "SENT", providerMsgId: reply.providerMsgId };
  }

  if (reply.outcome === "rejected") {
    const marked = deps.outbox.markFailed(
      messageId,
      claimToken,
      reply.error,
      at,
      reply.retryAt ?? null,
    );
    if (!marked) return { outcome: "SKIPPED", reason: "STALE_CLAIM" };

    deps.messages.update(messageId, { status: "FAILED" });
    recordActivity(deps, messageId, "send_failed", { provider, error: reply.error });
    return { outcome: "FAILED", error: reply.error };
  }

  const marked = deps.outbox.markUnknown(
    messageId,
    claimToken,
    at,
    reply.reason,
  );
  return marked
    ? { outcome: "UNKNOWN", reason: reply.reason }
    : { outcome: "SKIPPED", reason: "STALE_CLAIM" };
}
