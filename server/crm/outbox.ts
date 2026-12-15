// The send outbox: claim a message, send outside the database, record the outcome.
//
// Claiming is a compare-and-swap inside BEGIN IMMEDIATE, and every write after
// it is guarded by the claim token, so a worker whose lease was superseded can
// never overwrite the current owner's row. A lease that expires while a send is
// in flight becomes UNKNOWN, not QUEUED: the send may have happened, so only a
// provider check (reconcile) may decide between SENT and FAILED.

import { randomUUID } from "node:crypto";
import type { DatabaseSync, StatementSync } from "node:sqlite";

export const OUTBOX_STATES = [
  "QUEUED",
  "SENDING",
  "UNKNOWN",
  "SENT",
  "FAILED",
] as const;
export type OutboxState = (typeof OUTBOX_STATES)[number];

/** SQLite has no boolean type; outcome_known stores 0/1. */
export type OutcomeKnown = 0 | 1;

export interface OutboxRecord {
  message_id: string;
  state: OutboxState;
  claim_token: string | null;
  claimed_at: string | null;
  heartbeat_at: string | null;
  attempts: number;
  idempotency_key: string;
  provider: string;
  provider_msg_id: string | null;
  sent_folder_uid: string | null;
  last_error: string | null;
  outcome_known: OutcomeKnown;
  next_attempt_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ClaimFailure =
  | "NOT_FOUND"
  | "IN_FLIGHT"
  | "LEASE_EXPIRED"
  | "NOT_CLAIMABLE";

export type ClaimResult =
  | { readonly claimed: true; readonly claimToken: string; readonly record: OutboxRecord }
  | {
      readonly claimed: false;
      readonly reason: ClaimFailure;
      readonly record: OutboxRecord | null;
    };

export type ReconcileResolution =
  | {
      readonly state: "SENT";
      readonly providerMsgId: string;
      readonly sentFolderUid?: string | null;
    }
  | {
      readonly state: "FAILED";
      readonly error: string;
      readonly nextAttemptAt?: Date | null;
    };

export interface OutboxOptions {
  /** How long a claim stays valid without a heartbeat. */
  readonly leaseMs?: number;
}

const DEFAULT_LEASE_MS = 60_000;

const SQL_GET = "SELECT * FROM outbox WHERE message_id = ?";

const SQL_CLAIM = `
  UPDATE outbox
  SET state = 'SENDING',
      claim_token = ?,
      claimed_at = ?,
      heartbeat_at = ?,
      attempts = attempts + 1,
      updated_at = ?
  WHERE message_id = ?
    AND state IN ('QUEUED', 'FAILED')
    AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
`;

const SQL_EXPIRE_LEASE = `
  UPDATE outbox
  SET state = 'UNKNOWN',
      outcome_known = 0,
      claim_token = NULL,
      claimed_at = NULL,
      heartbeat_at = NULL,
      last_error = COALESCE(last_error, 'lease expired'),
      updated_at = ?
  WHERE message_id = ?
    AND state = 'SENDING'
    AND COALESCE(heartbeat_at, claimed_at) <= ?
`;

const SQL_HEARTBEAT = `
  UPDATE outbox
  SET heartbeat_at = ?,
      updated_at = ?
  WHERE message_id = ?
    AND state = 'SENDING'
    AND claim_token = ?
    AND COALESCE(heartbeat_at, claimed_at) > ?
`;

const SQL_RELEASE = `
  UPDATE outbox
  SET state = 'QUEUED',
      claim_token = NULL,
      claimed_at = NULL,
      heartbeat_at = NULL,
      next_attempt_at = ?,
      updated_at = ?
  WHERE message_id = ?
    AND state = 'SENDING'
    AND claim_token = ?
`;

const SQL_MARK_SENT = `
  UPDATE outbox
  SET state = 'SENT',
      outcome_known = 1,
      provider_msg_id = ?,
      sent_folder_uid = ?,
      claim_token = NULL,
      claimed_at = NULL,
      heartbeat_at = NULL,
      last_error = NULL,
      next_attempt_at = NULL,
      updated_at = ?
  WHERE message_id = ?
    AND state = 'SENDING'
    AND claim_token = ?
`;

const SQL_MARK_FAILED = `
  UPDATE outbox
  SET state = 'FAILED',
      outcome_known = 1,
      last_error = ?,
      next_attempt_at = ?,
      claim_token = NULL,
      claimed_at = NULL,
      heartbeat_at = NULL,
      updated_at = ?
  WHERE message_id = ?
    AND state = 'SENDING'
    AND claim_token = ?
`;

const SQL_MARK_UNKNOWN = `
  UPDATE outbox
  SET state = 'UNKNOWN',
      outcome_known = 0,
      last_error = ?,
      claim_token = NULL,
      claimed_at = NULL,
      heartbeat_at = NULL,
      updated_at = ?
  WHERE message_id = ?
    AND state = 'SENDING'
    AND claim_token = ?
`;

const SQL_RECONCILE_SENT = `
  UPDATE outbox
  SET state = 'SENT',
      outcome_known = 1,
      provider_msg_id = ?,
      sent_folder_uid = ?,
      last_error = NULL,
      next_attempt_at = NULL,
      updated_at = ?
  WHERE message_id = ?
    AND state = 'UNKNOWN'
`;

const SQL_RECONCILE_FAILED = `
  UPDATE outbox
  SET state = 'FAILED',
      outcome_known = 1,
      last_error = ?,
      next_attempt_at = ?,
      updated_at = ?
  WHERE message_id = ?
    AND state = 'UNKNOWN'
`;

const SQL_RETRY = `
  UPDATE outbox
  SET state = 'QUEUED',
      claim_token = NULL,
      claimed_at = NULL,
      heartbeat_at = NULL,
      next_attempt_at = NULL,
      updated_at = ?
  WHERE message_id = ?
    AND state = 'FAILED'
    AND outcome_known = 1
`;

function asState(value: unknown): OutboxState {
  if (typeof value === "string" && (OUTBOX_STATES as readonly string[]).includes(value)) {
    return value as OutboxState;
  }
  throw new Error(`outbox has an unknown state: ${String(value)}`);
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function toRecord(row: Record<string, unknown>): OutboxRecord {
  return {
    message_id: String(row.message_id),
    state: asState(row.state),
    claim_token: nullableText(row.claim_token),
    claimed_at: nullableText(row.claimed_at),
    heartbeat_at: nullableText(row.heartbeat_at),
    attempts: Number(row.attempts),
    idempotency_key: String(row.idempotency_key),
    provider: String(row.provider),
    provider_msg_id: nullableText(row.provider_msg_id),
    sent_folder_uid: nullableText(row.sent_folder_uid),
    last_error: nullableText(row.last_error),
    outcome_known: row.outcome_known === 1 ? 1 : 0,
    next_attempt_at: nullableText(row.next_attempt_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class Outbox {
  readonly #db: DatabaseSync;
  readonly #leaseMs: number;
  readonly #statements = new Map<string, StatementSync>();

  constructor(db: DatabaseSync, options: OutboxOptions = {}) {
    this.#db = db;
    this.#leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  }

  #prepare(sql: string): StatementSync {
    const cached = this.#statements.get(sql);
    if (cached !== undefined) return cached;
    const statement = this.#db.prepare(sql);
    this.#statements.set(sql, statement);
    return statement;
  }

  #transaction<T>(work: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  #leaseCutoff(at: string): string {
    return new Date(Date.parse(at) - this.#leaseMs).toISOString();
  }

  /** Moves an expired SENDING claim to UNKNOWN. Returns true when it did. */
  #expireLease(messageId: string, at: string): boolean {
    const result = this.#prepare(SQL_EXPIRE_LEASE).run(
      at,
      messageId,
      this.#leaseCutoff(at),
    );
    return result.changes > 0;
  }

  get(messageId: string): OutboxRecord | null {
    const row = this.#prepare(SQL_GET).get(messageId);
    return row === undefined ? null : toRecord(row);
  }

  /**
   * Takes the lease on a message that is queued (or failed and due). A claim
   * whose lease expired is resolved to UNKNOWN and reported as LEASE_EXPIRED;
   * it is never handed back as QUEUED.
   */
  claim(messageId: string, now: Date): ClaimResult {
    const at = now.toISOString();
    return this.#transaction<ClaimResult>(() => {
      const current = this.get(messageId);
      if (current === null) {
        return { claimed: false, reason: "NOT_FOUND", record: null };
      }

      if (current.state === "SENDING") {
        const expired = this.#expireLease(messageId, at);
        return {
          claimed: false,
          reason: expired ? "LEASE_EXPIRED" : "IN_FLIGHT",
          record: this.get(messageId),
        };
      }

      if (current.state !== "QUEUED" && current.state !== "FAILED") {
        return { claimed: false, reason: "NOT_CLAIMABLE", record: current };
      }
      if (current.next_attempt_at !== null && current.next_attempt_at > at) {
        return { claimed: false, reason: "NOT_CLAIMABLE", record: current };
      }

      const claimToken = randomUUID();
      const result = this.#prepare(SQL_CLAIM).run(
        claimToken,
        at,
        at,
        at,
        messageId,
        at,
      );
      if (result.changes === 0) {
        return { claimed: false, reason: "NOT_CLAIMABLE", record: this.get(messageId) };
      }

      const record = this.get(messageId);
      if (record === null) {
        throw new Error(`outbox row ${messageId} disappeared after claim`);
      }
      return { claimed: true, claimToken, record };
    });
  }

  /** Extends the lease. Fails once the lease has expired or the token is stale. */
  heartbeat(messageId: string, claimToken: string, now: Date): boolean {
    const at = now.toISOString();
    const result = this.#prepare(SQL_HEARTBEAT).run(
      at,
      at,
      messageId,
      claimToken,
      this.#leaseCutoff(at),
    );
    return result.changes > 0;
  }

  /**
   * Returns a claim to the queue for another attempt. If the lease already
   * expired the row becomes UNKNOWN instead, and the release is refused.
   */
  release(
    messageId: string,
    claimToken: string,
    now: Date,
    nextAttemptAt?: Date | null,
  ): boolean {
    const at = now.toISOString();
    return this.#transaction(() => {
      const current = this.get(messageId);
      if (
        current === null ||
        current.state !== "SENDING" ||
        current.claim_token !== claimToken
      ) {
        return false;
      }
      if (this.#expireLease(messageId, at)) return false;

      const result = this.#prepare(SQL_RELEASE).run(
        nextAttemptAt?.toISOString() ?? null,
        at,
        messageId,
        claimToken,
      );
      return result.changes > 0;
    });
  }

  /**
   * Records a provider acceptance. Throws when the provider message id was
   * already recorded (the unique provider/msg-id index) so a send is never
   * counted twice.
   */
  markSent(
    messageId: string,
    claimToken: string,
    sent: { readonly providerMsgId: string; readonly sentFolderUid?: string | null },
    now: Date,
  ): boolean {
    const result = this.#prepare(SQL_MARK_SENT).run(
      sent.providerMsgId,
      sent.sentFolderUid ?? null,
      now.toISOString(),
      messageId,
      claimToken,
    );
    return result.changes > 0;
  }

  /** Records a definite provider rejection. */
  markFailed(
    messageId: string,
    claimToken: string,
    error: string,
    now: Date,
    nextAttemptAt?: Date | null,
  ): boolean {
    const result = this.#prepare(SQL_MARK_FAILED).run(
      error,
      nextAttemptAt?.toISOString() ?? null,
      now.toISOString(),
      messageId,
      claimToken,
    );
    return result.changes > 0;
  }

  /** Records that the send outcome is unknowable without asking the provider. */
  markUnknown(
    messageId: string,
    claimToken: string,
    now: Date,
    reason = "outcome unknown",
  ): boolean {
    const result = this.#prepare(SQL_MARK_UNKNOWN).run(
      reason,
      now.toISOString(),
      messageId,
      claimToken,
    );
    return result.changes > 0;
  }

  /** Resolves an UNKNOWN row after the provider was checked. */
  reconcile(
    messageId: string,
    resolution: ReconcileResolution,
    now: Date,
  ): boolean {
    const at = now.toISOString();
    if (resolution.state === "SENT") {
      const result = this.#prepare(SQL_RECONCILE_SENT).run(
        resolution.providerMsgId,
        resolution.sentFolderUid ?? null,
        at,
        messageId,
      );
      return result.changes > 0;
    }

    const result = this.#prepare(SQL_RECONCILE_FAILED).run(
      resolution.error,
      resolution.nextAttemptAt?.toISOString() ?? null,
      at,
      messageId,
    );
    return result.changes > 0;
  }

  /**
   * Returns a FAILED send whose outcome is known to the queue. An UNKNOWN row
   * is never retried this way: only reconcile may decide whether it was sent.
   */
  retry(messageId: string, now: Date): boolean {
    const result = this.#prepare(SQL_RETRY).run(now.toISOString(), messageId);
    return result.changes > 0;
  }
}
