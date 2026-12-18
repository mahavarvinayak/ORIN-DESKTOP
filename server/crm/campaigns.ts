// Campaign sequences for the ORIN CRM: enrollment state, step advancement, and
// drip-aware send scheduling.
//
// An enrollment walks a JSON step list (draft, approve, wait, send) one step at
// a time. A step that needs an outside event (a human approving a draft, a
// provider accepting a send) leaves the enrollment parked on that step; the
// event functions move it on. Sends are queued into the outbox with a
// next_attempt_at that honours the campaign's drip window and daily cap.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

import { localDay } from "./caps.ts";
import { resolveEmailSendProvider } from "./connections.ts";
import type { CrmRepositories } from "./repositories.ts";
import type { CampaignRow, MessageRow, MessageStatus } from "./types.ts";

export const CAMPAIGN_STEP_TYPES = ["draft", "approve", "wait", "send"] as const;
export type CampaignStepType = (typeof CAMPAIGN_STEP_TYPES)[number];

export type CampaignStep =
  | { readonly type: "draft" }
  | { readonly type: "approve" }
  | { readonly type: "wait"; readonly minutes: number }
  | { readonly type: "send" };

export const DEFAULT_CAMPAIGN_STEPS: readonly CampaignStep[] = [
  { type: "draft" },
  { type: "approve" },
  { type: "wait", minutes: 60 },
  { type: "send" },
];

export const ENROLLMENT_STATUSES = ["ACTIVE", "PAUSED", "COMPLETED", "STOPPED"] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export const PAUSED_BY = ["CAMPAIGN", "REPLY", "BOUNCE"] as const;
export type PausedBy = (typeof PAUSED_BY)[number];

export interface CampaignEnrollmentRow {
  id: string;
  campaign_id: string;
  opportunity_id: string;
  status: EnrollmentStatus;
  paused_by: PausedBy | null;
  step_index: number;
  /** JSON array of CampaignStep. */
  steps: string;
  pending_message_id: string | null;
  next_step_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateDraftRequest {
  readonly campaignId: string;
  readonly opportunityId: string;
  readonly enrollmentId: string;
  readonly stepIndex: number;
}

/** What every campaign function needs: the database, its repositories, and a clock. */
export interface CampaignStoreDeps {
  readonly db: DatabaseSync;
  readonly repositories: CrmRepositories;
  readonly now: () => Date;
  /** Chooses the drip gap inside [min, max]; inject it for a deterministic test. */
  readonly random?: () => number;
  readonly timezone?: string;
}

/** Advancement also needs a way to produce the draft for a draft step. */
export interface CampaignDeps extends CampaignStoreDeps {
  readonly createDraft: (request: CreateDraftRequest) => string | null;
}

export interface AdvanceSummary {
  readonly examined: number;
  readonly drafted: number;
  readonly queued: number;
  readonly completed: number;
}

/** How a campaign's enrollments split by status, and which opportunities they cover. */
export interface EnrollmentCounts {
  readonly total: number;
  readonly byStatus: Partial<Record<EnrollmentStatus, number>>;
  readonly opportunityIds: readonly string[];
}

export interface CampaignEventResult {
  readonly enrollments: number;
  readonly advanced: number;
}

const CAMPAIGN_SCHEMA = readFileSync(
  new URL("./migrations/003_campaigns.sql", import.meta.url),
  "utf8",
);

const migrated = new WeakSet<DatabaseSync>();

/** Applies migration 003 once per open database; every entry point calls it. */
export function ensureCampaignSchema(db: DatabaseSync): void {
  if (migrated.has(db)) return;
  db.exec(CAMPAIGN_SCHEMA);
  migrated.add(db);
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

function cancelQueuedForOpportunity(db: DatabaseSync, opportunityId: string): void {
  if (!hasTable(db, "outbox")) return;
  db.prepare(
    `DELETE FROM outbox
      WHERE state = 'QUEUED'
        AND message_id IN (SELECT id FROM messages WHERE opportunity_id = ?)`,
  ).run(opportunityId);
}

function cancelQueuedForCampaign(db: DatabaseSync, campaignId: string): void {
  if (!hasTable(db, "outbox")) return;
  db.prepare(
    `DELETE FROM outbox
      WHERE state = 'QUEUED'
        AND message_id IN (SELECT id FROM messages WHERE campaign_id = ?)`,
  ).run(campaignId);
}

/** Returns true when a message is currently awaiting advancement inside an active campaign enrollment. */
export function hasActivePendingEnrollment(db: DatabaseSync, messageId: string): boolean {
  if (!hasTable(db, "campaign_enrollments")) return false;
  return (
    db
      .prepare("SELECT 1 FROM campaign_enrollments WHERE pending_message_id = ? AND status = 'ACTIVE' LIMIT 1")
      .get(messageId) !== undefined
  );
}

const APPROVED_FOR_SEND: ReadonlySet<MessageStatus> = new Set([
  "APPROVED",
  "SENDING",
  "SENT",
  "REPLIED",
]);

function isStep(value: unknown): value is CampaignStep {
  if (value === null || typeof value !== "object") return false;
  const step = value as Record<string, unknown>;
  if (step.type === "draft" || step.type === "approve" || step.type === "send") return true;
  return (
    step.type === "wait" &&
    typeof step.minutes === "number" &&
    Number.isFinite(step.minutes) &&
    step.minutes >= 0
  );
}

function parseSteps(text: string): CampaignStep[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [...DEFAULT_CAMPAIGN_STEPS];
  }
  if (!Array.isArray(parsed)) return [...DEFAULT_CAMPAIGN_STEPS];
  const steps = parsed.filter(isStep);
  return steps.length === 0 ? [...DEFAULT_CAMPAIGN_STEPS] : steps;
}

function asEnrollmentStatus(value: unknown): EnrollmentStatus {
  if (typeof value === "string" && (ENROLLMENT_STATUSES as readonly string[]).includes(value)) {
    return value as EnrollmentStatus;
  }
  throw new Error(`campaign enrollment has an unknown status: ${String(value)}`);
}

function asPausedBy(value: unknown): PausedBy | null {
  if (value === "CAMPAIGN" || value === "REPLY" || value === "BOUNCE") return value;
  return null;
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function toEnrollment(row: Record<string, unknown>): CampaignEnrollmentRow {
  return {
    id: String(row.id),
    campaign_id: String(row.campaign_id),
    opportunity_id: String(row.opportunity_id),
    status: asEnrollmentStatus(row.status),
    paused_by: asPausedBy(row.paused_by),
    step_index: Number(row.step_index),
    steps: String(row.steps),
    pending_message_id: nullableText(row.pending_message_id),
    next_step_at: nullableText(row.next_step_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function findEnrollment(db: DatabaseSync, id: string): CampaignEnrollmentRow | null {
  const row = db.prepare("SELECT * FROM campaign_enrollments WHERE id = ?").get(id);
  return row === undefined ? null : toEnrollment(row);
}

function requireEnrollment(db: DatabaseSync, id: string): CampaignEnrollmentRow {
  const enrollment = findEnrollment(db, id);
  if (enrollment === null) throw new Error(`campaign enrollment ${id} is missing`);
  return enrollment;
}

interface EnrollmentState {
  readonly status: EnrollmentStatus;
  readonly stepIndex: number;
  readonly pendingMessageId: string | null;
  readonly nextStepAt: string | null;
}

function saveEnrollment(
  db: DatabaseSync,
  id: string,
  state: EnrollmentState,
  now: Date,
): void {
  db.prepare(
    `UPDATE campaign_enrollments
        SET status = ?, step_index = ?, pending_message_id = ?, next_step_at = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    state.status,
    state.stepIndex,
    state.pendingMessageId,
    state.nextStepAt,
    now.toISOString(),
    id,
  );
}

export function enrollOpportunity(
  campaignId: string,
  opportunityId: string,
  deps: CampaignStoreDeps,
  steps: readonly CampaignStep[] = DEFAULT_CAMPAIGN_STEPS,
): CampaignEnrollmentRow {
  ensureCampaignSchema(deps.db);
  if (deps.repositories.campaigns.get(campaignId) === null) {
    throw new Error(`campaign ${campaignId} does not exist`);
  }
  if (deps.repositories.opportunities.get(opportunityId) === null) {
    throw new Error(`opportunity ${opportunityId} does not exist`);
  }

  const existing = deps.db
    .prepare(
      "SELECT * FROM campaign_enrollments WHERE campaign_id = ? AND opportunity_id = ?",
    )
    .get(campaignId, opportunityId);
  if (existing !== undefined) return toEnrollment(existing);

  const id = randomUUID();
  const now = deps.now().toISOString();
  deps.db
    .prepare(
      `INSERT INTO campaign_enrollments
         (id, campaign_id, opportunity_id, status, paused_by, step_index, steps,
          pending_message_id, next_step_at, created_at, updated_at)
       VALUES (?, ?, ?, 'ACTIVE', NULL, 0, ?, NULL, NULL, ?, ?)`,
    )
    .run(id, campaignId, opportunityId, JSON.stringify(steps), now, now);
  return requireEnrollment(deps.db, id);
}

export function enrollmentCounts(
  campaignId: string,
  deps: CampaignStoreDeps,
): EnrollmentCounts {
  ensureCampaignSchema(deps.db);
  const rows = deps.db
    .prepare(
      "SELECT status, opportunity_id FROM campaign_enrollments WHERE campaign_id = ?",
    )
    .all(campaignId);

  const byStatus: Partial<Record<EnrollmentStatus, number>> = {};
  const opportunityIds: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const status = asEnrollmentStatus(row.status);
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    const opportunityId = String(row.opportunity_id);
    if (!seen.has(opportunityId)) {
      seen.add(opportunityId);
      opportunityIds.push(opportunityId);
    }
  }
  return { total: rows.length, byStatus, opportunityIds };
}

function dripGapMinutes(campaign: CampaignRow, random: () => number): number {
  const min = Math.max(0, campaign.drip_min);
  const max = Math.max(min, campaign.drip_max);
  if (max <= min) return min;
  return min + Math.floor(random() * (max - min + 1));
}

function lastSendMoment(db: DatabaseSync, campaignId: string): number | null {
  const row = db
    .prepare(
      `SELECT MAX(at) AS at FROM (
         SELECT o.next_attempt_at AS at
           FROM outbox o JOIN messages m ON m.id = o.message_id
          WHERE m.campaign_id = ? AND o.next_attempt_at IS NOT NULL
         UNION ALL
         SELECT m.sent_at AS at
           FROM messages m
          WHERE m.campaign_id = ? AND m.direction = 'OUT' AND m.sent_at IS NOT NULL
       )`,
    )
    .get(campaignId, campaignId);
  const at = row === undefined ? null : row.at;
  if (typeof at !== "string") return null;
  const parsed = Date.parse(at);
  return Number.isFinite(parsed) ? parsed : null;
}

function sendsOnDay(
  db: DatabaseSync,
  campaignId: string,
  day: Date,
  timezone: string,
): number {
  const rows = db
    .prepare(
      `SELECT COALESCE(o.next_attempt_at, m.sent_at, o.created_at) AS at
         FROM outbox o JOIN messages m ON m.id = o.message_id
        WHERE m.campaign_id = ?
          AND o.state IN ('QUEUED', 'SENDING', 'UNKNOWN', 'SENT')`,
    )
    .all(campaignId);
  const dayKey = localDay(day, timezone);
  let count = 0;
  for (const row of rows) {
    const at = row.at;
    if (typeof at !== "string") continue;
    const ms = Date.parse(at);
    if (!Number.isFinite(ms)) continue;
    if (localDay(new Date(ms), timezone) === dayKey) count += 1;
  }
  return count;
}

function nextSendAt(campaign: CampaignRow, deps: CampaignDeps, now: Date): string {
  const random = deps.random ?? Math.random;
  const timezone = deps.timezone ?? "UTC";
  const last = lastSendMoment(deps.db, campaign.id);
  let at = now.getTime();
  if (last !== null) {
    at = Math.max(at, last) + dripGapMinutes(campaign, random) * 60_000;
  }

  if (campaign.daily_cap > 0) {
    let day = new Date(at);
    while (sendsOnDay(deps.db, campaign.id, day, timezone) >= campaign.daily_cap) {
      at = day.getTime() + 24 * 60 * 60_000;
      day = new Date(at);
    }
  }
  return new Date(at).toISOString();
}

function providerFor(deps: CampaignStoreDeps): string {
  return resolveEmailSendProvider(deps.repositories.connections.get("mail"));
}

function outboxHas(db: DatabaseSync, messageId: string): boolean {
  const row = db.prepare("SELECT 1 AS present FROM outbox WHERE message_id = ?").get(messageId);
  return row !== undefined;
}

function enqueueSend(
  deps: CampaignStoreDeps,
  campaign: CampaignRow,
  message: MessageRow,
  enrollmentId: string,
  stepIndex: number,
  scheduledAt: string,
  now: Date,
): boolean {
  if (message.channel !== "EMAIL" || message.direction !== "OUT") return false;
  const at = now.toISOString();
  const result = deps.db
    .prepare(
      `INSERT OR IGNORE INTO outbox
         (message_id, state, idempotency_key, provider, next_attempt_at, created_at, updated_at)
       VALUES (?, 'QUEUED', ?, ?, ?, ?, ?)`,
    )
    .run(
      message.id,
      `campaign:${campaign.id}:${enrollmentId}:${stepIndex}`,
      providerFor(deps),
      scheduledAt,
      at,
      at,
    );
  return result.changes > 0;
}

interface StepOutcome {
  drafted: number;
  queued: number;
  completed: number;
}

function processEnrollment(
  campaign: CampaignRow,
  enrollment: CampaignEnrollmentRow,
  deps: CampaignDeps,
  now: Date,
): StepOutcome {
  const steps = parseSteps(enrollment.steps);
  let index = enrollment.step_index;
  let pending = enrollment.pending_message_id;
  let nextStepAt = enrollment.next_step_at;
  let status = enrollment.status;
  const outcome: StepOutcome = { drafted: 0, queued: 0, completed: 0 };

  const persist = (): void => {
    saveEnrollment(
      deps.db,
      enrollment.id,
      { status, stepIndex: index, pendingMessageId: pending, nextStepAt },
      now,
    );
  };

  while (index < steps.length) {
    const step = steps[index];
    if (step === undefined) break;

    if (step.type === "draft") {
      if (pending === null) {
        const created = deps.createDraft({
          campaignId: campaign.id,
          opportunityId: enrollment.opportunity_id,
          enrollmentId: enrollment.id,
          stepIndex: index,
        });
        if (created === null) {
          persist();
          return outcome;
        }
        pending = created;
        outcome.drafted += 1;
      }
      index += 1;
      continue;
    }

    if (step.type === "approve") {
      const message = pending === null ? null : deps.repositories.messages.get(pending);
      if (message === null || !APPROVED_FOR_SEND.has(message.status)) {
        persist();
        return outcome;
      }
      index += 1;
      continue;
    }

    if (step.type === "wait") {
      if (nextStepAt === null) {
        nextStepAt = new Date(now.getTime() + step.minutes * 60_000).toISOString();
        index += 1;
        persist();
        return outcome;
      }
      if (Date.parse(nextStepAt) > now.getTime()) {
        persist();
        return outcome;
      }
      nextStepAt = null;
      index += 1;
      continue;
    }

    if (pending === null || outboxHas(deps.db, pending)) {
      persist();
      return outcome;
    }
    const message = deps.repositories.messages.get(pending);
    if (
      message === null ||
      message.direction !== "OUT" ||
      message.channel !== "EMAIL" ||
      message.status !== "APPROVED"
    ) {
      persist();
      return outcome;
    }
    if (enqueueSend(deps, campaign, message, enrollment.id, index, nextSendAt(campaign, deps, now), now)) {
      outcome.queued += 1;
    }
    persist();
    return outcome;
  }

  status = "COMPLETED";
  pending = null;
  nextStepAt = null;
  outcome.completed += 1;
  persist();
  return outcome;
}

export function advance(campaignId: string, deps: CampaignDeps): AdvanceSummary {
  ensureCampaignSchema(deps.db);
  const empty: AdvanceSummary = { examined: 0, drafted: 0, queued: 0, completed: 0 };
  const campaign = deps.repositories.campaigns.get(campaignId);
  if (campaign === null || campaign.status !== "ACTIVE") return empty;

  const now = deps.now();
  const due = deps.db
    .prepare(
      `SELECT * FROM campaign_enrollments
        WHERE campaign_id = ? AND status = 'ACTIVE'
          AND (next_step_at IS NULL OR next_step_at <= ?)
        ORDER BY created_at ASC, id ASC`,
    )
    .all(campaignId, now.toISOString())
    .map(toEnrollment);

  const summary = { examined: due.length, drafted: 0, queued: 0, completed: 0 };
  const totals: { drafted: number; queued: number; completed: number } = {
    drafted: 0,
    queued: 0,
    completed: 0,
  };
  for (const enrollment of due) {
    const outcome = processEnrollment(campaign, enrollment, deps, now);
    totals.drafted += outcome.drafted;
    totals.queued += outcome.queued;
    totals.completed += outcome.completed;
  }
  return { ...summary, ...totals };
}

export function onMessageSent(messageId: string, deps: CampaignDeps): CampaignEventResult {
  ensureCampaignSchema(deps.db);
  const rows = deps.db
    .prepare("SELECT * FROM campaign_enrollments WHERE pending_message_id = ?")
    .all(messageId)
    .map(toEnrollment);

  const now = deps.now();
  let advanced = 0;
  for (const enrollment of rows) {
    if (enrollment.status !== "ACTIVE") continue;
    const campaign = deps.repositories.campaigns.get(enrollment.campaign_id);
    if (campaign === null || campaign.status !== "ACTIVE") continue;

    const steps = parseSteps(enrollment.steps);
    const step = steps[enrollment.step_index];
    let nextIndex = enrollment.step_index;
    if (step !== undefined) {
      if (step.type === "send") {
        nextIndex = enrollment.step_index + 1;
      } else if (step.type === "approve" || step.type === "wait") {
        const sendIdx = steps.findIndex((s, i) => i >= enrollment.step_index && s.type === "send");
        nextIndex = sendIdx !== -1 ? sendIdx + 1 : enrollment.step_index + 1;
      }
    }

    saveEnrollment(
      deps.db,
      enrollment.id,
      {
        status: enrollment.status,
        stepIndex: nextIndex,
        pendingMessageId: null,
        nextStepAt: null,
      },
      now,
    );
    processEnrollment(campaign, requireEnrollment(deps.db, enrollment.id), deps, now);
    advanced += 1;
  }
  return { enrollments: rows.length, advanced };
}

function pauseForOpportunity(
  opportunityId: string,
  pausedBy: PausedBy,
  deps: CampaignStoreDeps,
): CampaignEventResult {
  ensureCampaignSchema(deps.db);
  const result = deps.db
    .prepare(
      `UPDATE campaign_enrollments
          SET status = 'PAUSED', paused_by = ?, next_step_at = NULL, updated_at = ?
        WHERE opportunity_id = ? AND status = 'ACTIVE'`,
    )
    .run(pausedBy, deps.now().toISOString(), opportunityId);
  cancelQueuedForOpportunity(deps.db, opportunityId);
  return { enrollments: Number(result.changes), advanced: 0 };
}

export function onReply(opportunityId: string, deps: CampaignStoreDeps): CampaignEventResult {
  return pauseForOpportunity(opportunityId, "REPLY", deps);
}

export function onBounce(opportunityId: string, deps: CampaignStoreDeps): CampaignEventResult {
  return pauseForOpportunity(opportunityId, "BOUNCE", deps);
}

export function pauseCampaign(campaignId: string, deps: CampaignStoreDeps): CampaignRow | null {
  ensureCampaignSchema(deps.db);
  const campaign = deps.repositories.campaigns.update(campaignId, { status: "PAUSED" });
  if (campaign === null) return null;
  const now = deps.now().toISOString();
  deps.db
    .prepare(
      `UPDATE campaign_enrollments
          SET status = 'PAUSED', paused_by = 'CAMPAIGN', next_step_at = NULL, updated_at = ?
        WHERE campaign_id = ? AND status = 'ACTIVE'`,
    )
    .run(now, campaignId);
  cancelQueuedForCampaign(deps.db, campaignId);
  return campaign;
}

export function resumeCampaign(campaignId: string, deps: CampaignStoreDeps): CampaignRow | null {
  ensureCampaignSchema(deps.db);
  const campaign = deps.repositories.campaigns.update(campaignId, { status: "ACTIVE" });
  if (campaign === null) return null;
  const now = deps.now().toISOString();
  deps.db
    .prepare(
      `UPDATE campaign_enrollments
          SET status = 'ACTIVE', paused_by = NULL, next_step_at = ?, updated_at = ?
        WHERE campaign_id = ? AND status = 'PAUSED' AND paused_by = 'CAMPAIGN'`,
    )
    .run(now, now, campaignId);
  return campaign;
}
