// One scheduler pass over the CRM outbox.
//
// A pass first recovers expired leases (a SENDING row whose claim outlived its
// lease becomes UNKNOWN, never QUEUED), then sends QUEUED rows that are due, in
// order. Concurrency is one: each send is awaited before the next reservation is
// taken, so the cap, drip and workday checks see the previous send's outcome.
//
// Nothing here does I/O beyond the injected database and Senders.

import type { DatabaseSync } from "node:sqlite";

import {
  CapsGate,
  isWorkdayOpen,
  localDay,
  type CapsBlock,
  type CapsUsage,
} from "./caps.ts";
import { OUTBOX_STATES, type OutboxState } from "./outbox.ts";
import {
  isSendProvider,
  sendMessage,
  type SendDeps,
  type Senders,
} from "./send.ts";

export interface SchedulerDeps {
  readonly db: DatabaseSync;
  readonly send: SendDeps;
  readonly caps: CapsGate;
  /** Rows to consider in one pass. */
  readonly limit?: number;
  readonly beforeTick?: (now: Date) => void;
}

export interface TickSummary {
  /** Leases that expired this pass and became UNKNOWN. */
  readonly recovered: number;
  /** QUEUED rows that were due when the pass started. */
  readonly due: number;
  readonly sent: number;
  readonly failed: number;
  readonly unknown: number;
  readonly skipped: number;
  /** Why the pass stopped early, or null when it worked through every due row. */
  readonly blocked: CapsBlock | null;
}

/** The result of one background pass: a summary, an error, or null when a pass was already running. */
export type TickOutcome =
  | { readonly ok: true; readonly summary: TickSummary }
  | { readonly ok: false; readonly error: string };

export interface SchedulerLoopOptions {
  readonly now?: () => Date;
  readonly onError?: (error: string) => void;
}

export interface SchedulerCapsStatus {
  readonly daily_cap: number;
  readonly sent_today: number;
  /** Null when the cap is unlimited. */
  readonly remaining: number | null;
  readonly drip_min: number;
  readonly drip_max: number;
  readonly timezone: string;
  /** Null when no workday window is configured. */
  readonly workday_open: boolean | null;
}

export interface SchedulerStatus {
  readonly outbox: Readonly<Record<OutboxState, number>>;
  readonly caps: SchedulerCapsStatus;
  readonly last_tick: TickSummary | null;
}

const DEFAULT_LIMIT = 50;

interface Candidate {
  readonly messageId: string;
  readonly provider: string;
}

function isOutboxState(value: string): value is OutboxState {
  return (OUTBOX_STATES as readonly string[]).includes(value);
}

function hasSender(senders: Senders, provider: string): boolean {
  return isSendProvider(provider) && senders[provider] !== undefined;
}

export function readUsage(db: DatabaseSync, now: Date, timezone: string): CapsUsage {
  const day = localDay(now, timezone);
  const nowMs = now.getTime();
  const rows = db
    .prepare("SELECT sent_at FROM messages WHERE direction = 'OUT' AND sent_at IS NOT NULL ORDER BY sent_at DESC")
    .all();
  let sentToday = 0;
  let lastSentAt: string | null = null;
  let maxMs = -Infinity;
  for (const row of rows) {
    const at = String(row.sent_at);
    const ms = Date.parse(at);
    if (!Number.isFinite(ms) || ms > nowMs) continue;
    if (ms > maxMs) {
      maxMs = ms;
      lastSentAt = new Date(ms).toISOString();
    }
    if (localDay(new Date(ms), timezone) === day) sentToday += 1;
  }
  return { sentToday, lastSentAt };
}

export class CrmScheduler {
  readonly #deps: SchedulerDeps;
  #lastTick: TickSummary | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #running = false;

  constructor(deps: SchedulerDeps) {
    this.#deps = deps;
  }

  /**
   * One interval-friendly pass: never throws, and never overlaps a pass that
   * is still running. Returns null when the previous pass has not finished.
   */
  async tickOnce(now: Date): Promise<TickOutcome | null> {
    if (this.#running) return null;
    this.#running = true;
    try {
      return { ok: true, summary: await this.tick(now) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      this.#running = false;
    }
  }

  /**
   * Starts the background loop. A second call while it runs is refused, so
   * there is only ever one interval per scheduler.
   */
  start(intervalMs: number, options: SchedulerLoopOptions = {}): boolean {
    if (this.#timer !== null) return false;
    const now = options.now ?? (() => new Date());
    const onError = options.onError ?? ((error: string) => console.error("crm outbox tick failed", error));
    this.#timer = setInterval(() => {
      void this.tickOnce(now()).then((outcome) => {
        if (outcome !== null && !outcome.ok) onError(outcome.error);
      });
    }, intervalMs);
    this.#timer.unref?.();
    return true;
  }

  stop(): void {
    if (this.#timer === null) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  async tick(now: Date): Promise<TickSummary> {
    try {
      this.#deps.beforeTick?.(now);
    } catch {
      // Continue processing already-queued outbox items if pre-tick hook fails.
    }
    const recovered = this.#recoverLeases(now);
    const candidates = this.#dueCandidates(now);
    const sendDeps: SendDeps = { ...this.#deps.send, now: () => now };
    const timezone = this.#deps.caps.config().timezone;

    let sent = 0;
    let failed = 0;
    let unknown = 0;
    let skipped = 0;
    let blocked: CapsBlock | null = null;

    for (const candidate of candidates) {
      if (!hasSender(this.#deps.send.senders, candidate.provider)) {
        skipped += 1;
        continue;
      }

      const usage = readUsage(this.#deps.db, now, timezone);
      const reserved = this.#deps.caps.reserve(usage, now);
      if (!reserved.ok) {
        blocked = reserved.reason;
        break;
      }

      let result: Awaited<ReturnType<typeof sendMessage>>;
      try {
        result = await sendMessage(candidate.messageId, sendDeps);
      } finally {
        this.#deps.caps.settle(reserved.reservation);
      }

      switch (result.outcome) {
        case "SENT":
          sent += 1;
          break;
        case "FAILED":
          failed += 1;
          break;
        case "UNKNOWN":
          unknown += 1;
          break;
        case "SKIPPED":
          skipped += 1;
          break;
      }
    }

    const summary: TickSummary = {
      recovered,
      due: candidates.length,
      sent,
      failed,
      unknown,
      skipped,
      blocked,
    };
    this.#lastTick = summary;
    return summary;
  }

  status(now: Date): SchedulerStatus {
    const config = this.#deps.caps.config();
    const counts: Record<OutboxState, number> = {
      QUEUED: 0,
      SENDING: 0,
      UNKNOWN: 0,
      SENT: 0,
      FAILED: 0,
    };
    const rows = this.#deps.db
      .prepare("SELECT state, COUNT(*) AS count FROM outbox GROUP BY state")
      .all();
    for (const row of rows) {
      const state = String(row.state);
      if (isOutboxState(state)) counts[state] = Number(row.count);
    }

    const usage = readUsage(this.#deps.db, now, config.timezone);
    return {
      outbox: counts,
      caps: {
        daily_cap: config.dailyCap,
        sent_today: usage.sentToday,
        remaining:
          config.dailyCap > 0
            ? Math.max(0, config.dailyCap - usage.sentToday)
            : null,
        drip_min: config.dripMinMinutes,
        drip_max: config.dripMaxMinutes,
        timezone: config.timezone,
        workday_open:
          config.workday === null ? null : isWorkdayOpen(config.workday, now),
      },
      last_tick: this.#lastTick,
    };
  }

  #recoverLeases(now: Date): number {
    const rows = this.#deps.db
      .prepare("SELECT message_id FROM outbox WHERE state = 'SENDING'")
      .all();
    let recovered = 0;
    for (const row of rows) {
      const result = this.#deps.send.outbox.claim(String(row.message_id), now);
      if (!result.claimed && result.reason === "LEASE_EXPIRED") recovered += 1;
    }
    return recovered;
  }

  #dueCandidates(now: Date): Candidate[] {
    const rows = this.#deps.db
      .prepare(
        `SELECT o.message_id, o.provider
         FROM outbox o
         JOIN messages m ON m.id = o.message_id
         WHERE o.state = 'QUEUED'
           AND (o.next_attempt_at IS NULL OR o.next_attempt_at <= ?)
           AND m.direction = 'OUT'
           AND m.channel = 'EMAIL'
           AND m.status = 'APPROVED'
           AND (m.campaign_id IS NULL OR EXISTS (
             SELECT 1 FROM campaigns c WHERE c.id = m.campaign_id AND c.status = 'ACTIVE'
           ))
           AND (m.opportunity_id IS NULL OR NOT EXISTS (
             SELECT 1 FROM opportunities op
              WHERE op.id = m.opportunity_id AND op.stage IN ('REPLIED', 'BOUNCED', 'ARCHIVED')
           ))
           AND (m.person_id IS NULL OR NOT EXISTS (
             SELECT 1 FROM people p
              WHERE p.id = m.person_id AND p.email_status IN ('INVALID_SYNTAX', 'DISPOSABLE', 'NO_MX_RECORD', 'UNDELIVERABLE')
           ))
         ORDER BY COALESCE(o.next_attempt_at, o.created_at) ASC, o.message_id ASC
         LIMIT ?`,
      )
      .all(now.toISOString(), this.#deps.limit ?? DEFAULT_LIMIT);
    return rows.map((row) => ({
      messageId: String(row.message_id),
      provider: String(row.provider),
    }));
  }
}
