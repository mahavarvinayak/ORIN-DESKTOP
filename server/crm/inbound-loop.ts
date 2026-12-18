// ORIN CRM inbound sync loop: reads the connected mailbox, records replies and
// bounces through inbound.ts, and lets campaigns react to both. One pass over
// every connected account; a failing account is reported and the rest continue.

import type { DatabaseSync } from "node:sqlite";

import { DATA_DIR } from "../config.ts";
import {
  openGuard,
  readMessage,
  recentInbox,
  type EmailGuard,
  type InboxEntry,
  type ReadMessage,
} from "../email/client.ts";
import { EmailStore, type EmailAccount } from "../email/store.ts";
import { onBounce, onReply, type CampaignStoreDeps } from "./campaigns.ts";
import {
  applyInbound,
  indexInboundPeople,
  matchInbound,
  parseBounce,
  INBOUND_ACTIVITY_TYPE,
  type BounceOutcome,
  type InboundDeps,
  type InboundMail,
  type SentMessage,
} from "./inbound.ts";
import type { CrmRepositories } from "./repositories.ts";
import { getCrmService } from "./service.ts";
import type { SettingRow } from "./types.ts";

/** The mail calls one pass needs; tests supply a fake reader. */
export interface InboundMailReader {
  recentInbox(account: EmailAccount, guard: EmailGuard, input: { sinceMs: number; limit: number }): Promise<InboxEntry[]>;
  readMessage(account: EmailAccount, guard: EmailGuard, input: { mailbox: string; uid: number }): Promise<ReadMessage>;
}

export const realInboundMailReader: InboundMailReader = { recentInbox, readMessage };

export const BOUNCE_ACTIVITY_TYPE = "EMAIL_BOUNCED";
export const INBOUND_SYNC_INTERVAL_SETTING = "inbound_sync_interval_minutes";
export const DEFAULT_INBOUND_SYNC_INTERVAL_MS = 5 * 60_000;

const DEFAULT_LOOKBACK_MS = 7 * 24 * 60 * 60_000;
const DEFAULT_LIMIT = 50;
const MAILBOX = "INBOX";

export interface InboundSyncDeps {
  readonly db: DatabaseSync;
  readonly repositories: CrmRepositories;
  readonly accounts: readonly EmailAccount[];
  readonly guard: EmailGuard;
  readonly reader: InboundMailReader;
  readonly now: () => Date;
  readonly lookbackMs?: number;
  readonly limit?: number;
}

export interface InboundAccountSummary {
  readonly account: string;
  readonly messages: number;
  readonly processed: number;
  readonly duplicates: number;
  readonly matched: number;
  readonly unmatched: number;
  readonly replies: number;
  readonly bounces: number;
  readonly error: string | null;
}

export interface InboundSyncSummary {
  readonly connected: boolean;
  readonly accounts: readonly InboundAccountSummary[];
  readonly processed: number;
  readonly duplicates: number;
  readonly matched: number;
  readonly unmatched: number;
  readonly replies: number;
  readonly bounces: number;
  readonly errors: number;
}

interface SettingReader {
  get(key: string): SettingRow | null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "mail sync failed";
}

function emptyAccount(account: string, error: string | null = null): InboundAccountSummary {
  return {
    account,
    messages: 0,
    processed: 0,
    duplicates: 0,
    matched: 0,
    unmatched: 0,
    replies: 0,
    bounces: 0,
    error,
  };
}

function emptySummary(connected = false): InboundSyncSummary {
  return {
    connected,
    accounts: [],
    processed: 0,
    duplicates: 0,
    matched: 0,
    unmatched: 0,
    replies: 0,
    bounces: 0,
    errors: 0,
  };
}

/** The interval from the CRM settings, in minutes; five minutes when unset or unusable. */
export function inboundSyncIntervalMs(settings: SettingReader): number {
  const row = settings.get(INBOUND_SYNC_INTERVAL_SETTING);
  if (row === null) return DEFAULT_INBOUND_SYNC_INTERVAL_MS;
  const minutes = Number(row.value);
  if (!Number.isFinite(minutes) || minutes <= 0) return DEFAULT_INBOUND_SYNC_INTERVAL_MS;
  return Math.max(1_000, minutes * 60_000);
}

function mailKey(mail: InboundMail): string {
  const messageId = mail.messageId.trim();
  return messageId === "" ? `id:${mail.id}` : messageId;
}

function detailMessageId(detail: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(detail);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const messageId = (value as Record<string, unknown>).messageId;
  return typeof messageId === "string" && messageId !== "" ? messageId : null;
}

/** Message-IDs already recorded by an earlier pass, so a restart does not process them twice. */
function recordedKeys(repositories: CrmRepositories): Set<string> {
  const seen = new Set<string>();
  for (const activity of repositories.activities.list()) {
    if (activity.type !== INBOUND_ACTIVITY_TYPE && activity.type !== BOUNCE_ACTIVITY_TYPE) continue;
    const messageId = detailMessageId(activity.detail);
    if (messageId !== null) seen.add(messageId);
  }
  return seen;
}

function inboundDeps(repositories: CrmRepositories): InboundDeps {
  return {
    people: repositories.people,
    opportunities: repositories.opportunities,
    messages: repositories.messages,
    activities: repositories.activities,
  };
}

function campaignDeps(deps: InboundSyncDeps, now: Date): CampaignStoreDeps {
  return { db: deps.db, repositories: deps.repositories, now: () => now };
}

/** Outbound messages a bounce can be matched against, with the opportunity each one belongs to. */
function sentMessages(repositories: CrmRepositories): SentMessage[] {
  const emails = new Map(repositories.people.list().map((person) => [person.id, person.email]));
  const opportunities = new Map(repositories.opportunities.list().map((opportunity) => [opportunity.id, opportunity]));
  const sent: SentMessage[] = [];
  for (const message of repositories.messages.list()) {
    if (message.direction !== "OUT" || message.status !== "SENT") continue;
    if (message.person_id === null) continue;
    const recipient = emails.get(message.person_id) ?? "";
    if (recipient === "") continue;
    const opportunity = message.opportunity_id === null ? null : opportunities.get(message.opportunity_id) ?? null;
    sent.push({
      id: message.id,
      recipient,
      opportunity: opportunity === null ? null : { id: opportunity.id, stage: opportunity.stage },
      status: message.status,
    });
  }
  return sent;
}

function inboundMail(read: ReadMessage, entry: InboxEntry): InboundMail {
  return {
    id: String(read.uid),
    from: read.from,
    subject: read.subject === "" ? entry.subject : read.subject,
    text: read.text,
    messageId: read.messageId ?? `uid:${read.uid}`,
    date: Number.isFinite(entry.at) ? new Date(entry.at).toISOString() : (read.date ?? new Date().toISOString()),
  };
}

/** Persists what a bounce decided and records its Message-ID so it is not applied again. */
function recordBounce(repositories: CrmRepositories, mail: InboundMail, outcome: BounceOutcome, key: string): string | null {
  const sent = outcome.sentMessage;
  if (sent !== null) {
    repositories.messages.update(sent.id, { status: "BOUNCED" });
    if (sent.opportunity !== null) repositories.opportunities.update(sent.opportunity.id, { stage: "BOUNCED" });
  }
  const opportunityId = sent?.opportunity?.id ?? null;
  repositories.activities.create({
    entity_type: opportunityId === null ? "message" : "opportunity",
    entity_id: opportunityId ?? sent?.id ?? "",
    type: BOUNCE_ACTIVITY_TYPE,
    detail: JSON.stringify({
      messageId: key,
      from: mail.from,
      subject: mail.subject,
      failedRecipient: outcome.failedRecipient,
      sentMessageId: sent?.id ?? null,
      opportunityId,
    }),
  });
  return opportunityId;
}

async function syncAccount(
  account: EmailAccount,
  deps: InboundSyncDeps,
  sent: readonly SentMessage[],
  now: Date,
): Promise<InboundAccountSummary> {
  const entries = await deps.reader.recentInbox(account, deps.guard, {
    sinceMs: now.getTime() - (deps.lookbackMs ?? DEFAULT_LOOKBACK_MS),
    limit: deps.limit ?? DEFAULT_LIMIT,
  });
  const seen = recordedKeys(deps.repositories);
  const inbound = inboundDeps(deps.repositories);
  const campaign = campaignDeps(deps, now);

  let processed = 0;
  let duplicates = 0;
  let matched = 0;
  let unmatched = 0;
  let replies = 0;
  let bounces = 0;

  for (const entry of [...entries].sort((a, b) => a.uid - b.uid)) {
    const read = await deps.reader.readMessage(account, deps.guard, { mailbox: MAILBOX, uid: entry.uid });
    const mail = inboundMail(read, entry);
    const key = mailKey(mail);
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }

    const outcome = parseBounce(mail, sent);
    if (outcome.isBounce) {
      const opportunityId = recordBounce(deps.repositories, mail, outcome, key);
      if (opportunityId !== null) {
        onBounce(opportunityId, campaign);
        bounces += 1;
      }
      seen.add(key);
      continue;
    }

    const match = matchInbound(
      mail,
      indexInboundPeople(deps.repositories.people.list(), deps.repositories.opportunities.list()),
    );
    const opportunity = match?.opportunity ?? null;
    const applied = applyInbound([mail], inbound);
    processed += applied.processed;
    duplicates += applied.duplicates;
    matched += applied.matched;
    unmatched += applied.unmatched;
    if (applied.processed > 0 && opportunity !== null) {
      onReply(opportunity.id, campaign);
      replies += 1;
    }
    seen.add(key);
  }

  return {
    account: account.address,
    messages: entries.length,
    processed,
    duplicates,
    matched,
    unmatched,
    replies,
    bounces,
    error: null,
  };
}

/** One pass over the connected mail account(s). No connection means nothing to do. */
export async function runInboundSync(deps: InboundSyncDeps): Promise<InboundSyncSummary> {
  const connection = deps.repositories.connections.get("mail");
  if (connection === null || connection.status !== "connected") return emptySummary();

  const named = connection.account.trim().toLowerCase();
  const accounts = named === ""
    ? [...deps.accounts]
    : deps.accounts.filter((account) => account.address.trim().toLowerCase() === named);
  if (accounts.length === 0) return emptySummary(true);

  const now = deps.now();
  const sent = sentMessages(deps.repositories);
  const summaries: InboundAccountSummary[] = [];
  for (const account of accounts) {
    try {
      summaries.push(await syncAccount(account, deps, sent, now));
    } catch (error) {
      summaries.push(emptyAccount(account.address, errorText(error)));
    }
  }

  const total = summaries.reduce(
    (sum, account) => ({
      processed: sum.processed + account.processed,
      duplicates: sum.duplicates + account.duplicates,
      matched: sum.matched + account.matched,
      unmatched: sum.unmatched + account.unmatched,
      replies: sum.replies + account.replies,
      bounces: sum.bounces + account.bounces,
      errors: sum.errors + (account.error === null ? 0 : 1),
    }),
    { processed: 0, duplicates: 0, matched: 0, unmatched: 0, replies: 0, bounces: 0, errors: 0 },
  );
  return { connected: true, accounts: summaries, ...total };
}

/** The same pass against this server's CRM database and saved mailboxes. */
export async function runInboundSyncNow(): Promise<InboundSyncSummary> {
  const crm = getCrmService();
  const mailboxes = new EmailStore(DATA_DIR);
  return runInboundSync({
    db: crm.db,
    repositories: crm.repositories,
    accounts: mailboxes.list(),
    guard: openGuard,
    reader: realInboundMailReader,
    now: () => new Date(),
  });
}

/** One interval per loop: start refuses a second timer, and a pass never overlaps the one before it. */
export class InboundSyncLoop {
  readonly #run: () => Promise<InboundSyncSummary>;
  readonly #onError: (error: string) => void;
  #timer: ReturnType<typeof setInterval> | null = null;
  #running = false;

  constructor(run: () => Promise<InboundSyncSummary>, onError: (error: string) => void = (error) => console.error("crm inbound sync failed", error)) {
    this.#run = run;
    this.#onError = onError;
  }

  start(intervalMs: number): boolean {
    if (this.#timer !== null) return false;
    this.#timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.#timer.unref?.();
    return true;
  }

  stop(): void {
    if (this.#timer === null) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Null means the previous pass has not finished. */
  async tick(): Promise<InboundSyncSummary | null> {
    if (this.#running) return null;
    this.#running = true;
    try {
      return await this.#run();
    } catch (error) {
      this.#onError(errorText(error));
      return null;
    } finally {
      this.#running = false;
    }
  }
}

let loop: InboundSyncLoop | null = null;

/** Starts the server's one inbound loop; false when it is already running. */
export function startInboundSyncLoop(intervalMs?: number): boolean {
  const ms = intervalMs ?? inboundSyncIntervalMs(getCrmService().repositories.settings);
  loop ??= new InboundSyncLoop(() => runInboundSyncNow());
  return loop.start(ms);
}

export function stopInboundSyncLoop(): void {
  loop?.stop();
  loop = null;
}
