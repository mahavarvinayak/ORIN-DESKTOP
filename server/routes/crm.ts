// Owner/admin API over the ORIN CRM: generic CRUD for each entity in server/crm/types.ts, plus keyed settings.
// A client session never reaches these: request-auth denies any route not on its allow-list.
import { existsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import {
  authorizeService,
  configured as connectedAppsConfigured,
  connectionStatus,
  relayMcp,
} from "../composio.ts";
import { DATA_DIR, loadConfig } from "../config.ts";
import {
  approvalStatus,
  requestApproval,
  resolveApproval,
  type ApprovalDeps,
  type ApprovalOutbox,
} from "../crm/approval.ts";
import { SettingsPendingApprovals } from "../crm/approval-store.ts";
import {
  advance,
  ensureCampaignSchema,
  enrollOpportunity,
  enrollmentCounts,
  hasActivePendingEnrollment,
  onMessageSent,
  pauseCampaign,
  resumeCampaign,
  type CampaignDeps,
} from "../crm/campaigns.ts";
import { CapsGate } from "../crm/caps.ts";
import {
  beginMailOAuth,
  completeMailOAuth,
  connectConnection,
  connectionKind,
  disconnectConnection,
  listConnections,
  mailOAuthStatus,
  mailOAuthToolkitFor,
  resolveEmailSendProvider,
  testConnection,
  type ConnectionProbes,
  type MailOAuthDeps,
} from "../crm/connections.ts";
import { exportCrmCsv, exportCrmTsv, exportLeadsCsv, exportLeadsTsv } from "../crm/export.ts";
import { importCrmCsv, importOptionsFrom, isImportObject } from "../crm/import.ts";
import { runInboundSyncNow } from "../crm/inbound-loop.ts";
import type { LinkedInMcpHost } from "../crm/linkedin-host.ts";
import { createLiveLinkedInSessionDeps, isManagedLinkedInRowConnected, type LinkedInSessionDeps } from "../crm/linkedin-session.ts";
import {
  LINKEDIN_MAX_DAILY_CAP,
  LINKEDIN_MIN_DAILY_CAP,
  LINKEDIN_SEND_DISABLED_MESSAGE,
  getLinkedInGuardStatus,
  resumeLinkedInGuard,
  setLinkedInDailyCap,
} from "../linkedin-guard.ts";
import type { ReconcileResolution } from "../crm/outbox.ts";
import type { CrmRepositories, EntityRepository } from "../crm/repositories.ts";
import { CrmScheduler } from "../crm/scheduler.ts";
import { scoreOpportunity } from "../crm/scoring.ts";
import { createComposioSender, createSmtpSender, type LinkedInApproval } from "../crm/senders.ts";
import { getCrmService, type CrmService } from "../crm/service.ts";
import type { Sender, Senders, SendRequest } from "../crm/send.ts";
import type { CrmTable, MessageRow, MessageStatus, OpportunityStage, SavedViewRow } from "../crm/types.ts";
import { isWidgetKey, parseWidgetRange } from "../crm/widgets.ts";
import { openGuard, sendMessage as sendMail } from "../email/client.ts";
import { EmailStore } from "../email/store.ts";
import { normalizeLeadSource } from "../../shared/engine-labels.ts";
import { readIcpProfile } from "../icp-context.ts";
import { venvScriptPath } from "../layers/install-mcp.ts";
import { LINKEDIN_MCP } from "../layers/pins.ts";
import { createLayerStateStore } from "../layers/store.ts";
import { listMcpServers } from "../mcp-registry.ts";
import { authorizeEmailViaCloudBroker, cloudBrokerEmailRelayReply, executeEmailToolViaCloudBroker, listConnectedEmailViaCloudBroker, orinCloudBrokerUrl } from "../orin-cloud-broker.ts";
import type { OutboundHold, OutboundHoldBot } from "../outbound-hold.ts";
import type { OutboundRequestService } from "../outbound-requests.ts";
import { ownerOrAdmin } from "../request-auth.ts";
import type { Store } from "../store.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";

const BASE = "/api/crm";
const PATH = /^\/api\/crm\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/u;
const MAIL_OAUTH_PATH = /^\/api\/crm\/connections\/mail\/oauth\/(start|status)$/u;
/** A CRM message body is text; anything past this is not one. */
const MAX_BODY_BYTES = 1_000_000;
const MAX_LIST_LIMIT = 500;

const ENTITIES = [
  "companies",
  "people",
  "opportunities",
  "messages",
  "activities",
  "campaigns",
  "tasks",
  "connections",
] as const;
type CrmEntity = (typeof ENTITIES)[number];

const OBJECTS: readonly CrmTable[] = [...ENTITIES, "settings"];

function isCrmObject(value: string): value is CrmTable {
  return (OBJECTS as readonly string[]).includes(value);
}

const MESSAGE_ACTIONS = ["approve", "deny", "send", "retry"] as const;
type MessageAction = (typeof MESSAGE_ACTIONS)[number];

function isMessageAction(value: string): value is MessageAction {
  return (MESSAGE_ACTIONS as readonly string[]).includes(value);
}

const APPROVE_FROM: ReadonlySet<MessageStatus> = new Set(["DRAFT", "PENDING_HUMAN_APPROVAL"]);
/** Deny is refused once a message left the review pipeline, so a sent message never returns to DRAFT. */
const DENY_FROM: ReadonlySet<MessageStatus> = new Set([
  "DRAFT",
  "PENDING_HUMAN_APPROVAL",
  "APPROVED",
  "FAILED",
]);

function recordMessageActivity(
  repositories: CrmRepositories,
  messageId: string,
  type: string,
  detail: Record<string, unknown>,
): void {
  repositories.activities.create({
    entity_type: "message",
    entity_id: messageId,
    type,
    detail: JSON.stringify(detail),
  });
}

/** One entity exposed the same way whether its id is a uuid string or an integer. */
interface EntityOps {
  list(options: { limit?: number; offset?: number }): unknown[];
  get(rawId: string): unknown | null;
  create(input: object): unknown;
  update(rawId: string, patch: object): unknown | null;
  delete(rawId: string): boolean;
}

const asString = (raw: string): string => raw;
const asNumber = (raw: string): number | null => (/^\d+$/u.test(raw) ? Number(raw) : null);

function entityOps<TId extends string | number, TRow extends { id: TId }, TCreate extends object>(
  repo: EntityRepository<TId, TRow, TCreate>,
  parseId: (raw: string) => TId | null,
): EntityOps {
  return {
    list: (options) => repo.list(options),
    get: (raw) => {
      const id = parseId(raw);
      return id === null ? null : repo.get(id);
    },
    create: (input) => repo.create(input as TCreate),
    update: (raw, patch) => {
      const id = parseId(raw);
      return id === null ? null : repo.update(id, patch as Partial<Omit<TRow, "id" | "created_at" | "updated_at">>);
    },
    delete: (raw) => {
      const id = parseId(raw);
      return id === null ? false : repo.delete(id);
    },
  };
}

/** A new opportunity arrives unscored: fill icp_score from the saved ICP unless the caller sent one. */
function withIcpScore(object: CrmEntity, input: Record<string, unknown>, repositories: CrmRepositories): Record<string, unknown> {
  if (object !== "opportunities") return input;
  const normalized = typeof input.source === "string" && input.source.trim().length > 0
    ? { ...input, source: normalizeLeadSource(input.source) }
    : input;
  if (normalized.icp_score !== undefined) return normalized;
  const icp = readIcpProfile();
  if (icp === null) return normalized;
  const person = typeof normalized.person_id === "string" ? repositories.people.get(normalized.person_id) : null;
  const company = typeof normalized.company_id === "string" ? repositories.companies.get(normalized.company_id) : null;
  let industryHint: string | undefined;
  if (company?.tags) {
    try {
      const parsed = JSON.parse(company.tags);
      if (Array.isArray(parsed)) industryHint = parsed.filter((v): v is string => typeof v === "string").join(" ") || undefined;
    } catch {
      industryHint = undefined;
    }
  }
  const text = (key: string): string | undefined => (typeof normalized[key] === "string" ? normalized[key] : undefined);
  return {
    ...normalized,
    icp_score: scoreOpportunity(icp, {
      company: company?.name,
      industry: industryHint,
      companySize: company?.size,
      title: person?.title,
      location: person?.location,
      source: text("source"),
      proofHook: text("proof_hook"),
      value: text("value"),
    }),
  };
}

function entityOpsFor(crm: CrmRepositories): Record<CrmEntity, EntityOps> {
  return {
    companies: entityOps(crm.companies, asString),
    people: entityOps(crm.people, asString),
    opportunities: entityOps(crm.opportunities, asString),
    messages: entityOps(crm.messages, asString),
    activities: entityOps(crm.activities, asNumber),
    campaigns: entityOps(crm.campaigns, asString),
    tasks: entityOps(crm.tasks, asString),
    connections: entityOps(crm.connections, asString),
  };
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function objectBody(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

type ParsedBody =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: 400 | 415; error: string };

async function parseJsonObject(
  req: IncomingMessage,
  readBody: (req: IncomingMessage, limit?: number) => Promise<unknown>,
): Promise<ParsedBody> {
  if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return { ok: false, status: 415, error: "content-type must be application/json" };
  }
  const body: unknown = await readBody(req, MAX_BODY_BYTES);
  const value = objectBody(body);
  return value === null
    ? { ok: false, status: 400, error: "body must be a JSON object" }
    : { ok: true, value };
}

/** A setting is text; a JSON value is stored as its JSON text so the reader can parse it back. */
function settingText(body: Record<string, unknown>): string | null {
  if (!("value" in body)) return null;
  const value = body.value;
  if (typeof value === "string") return value;
  if (value === null || typeof value === "number" || typeof value === "boolean" || typeof value === "object") {
    return JSON.stringify(value);
  }
  return null;
}

const SAVED_VIEW_OBJECTS: ReadonlySet<string> = new Set(ENTITIES);

interface SavedViewFields {
  object?: string;
  name?: string;
  query?: string;
  pinned?: 0 | 1;
}

type SavedViewFieldsResult =
  | { ok: true; value: SavedViewFields }
  | { ok: false; error: string };

/** Validates a saved-view body; `partial` is an update, where every field is optional. */
function savedViewFields(body: Record<string, unknown>, partial: boolean): SavedViewFieldsResult {
  const value: SavedViewFields = {};
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(body, key);

  if (has("object")) {
    const object = body.object;
    if (typeof object !== "string" || !SAVED_VIEW_OBJECTS.has(object)) {
      return { ok: false, error: "object must be a CRM object" };
    }
    value.object = object;
  } else if (!partial) {
    return { ok: false, error: "object is required" };
  }

  if (has("name")) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name === "") return { ok: false, error: "name must be a non-empty string" };
    value.name = name;
  } else if (!partial) {
    return { ok: false, error: "name is required" };
  }

  if (has("query")) {
    const raw = body.query;
    let text: string | null = null;
    if (typeof raw === "string") text = raw;
    else if (raw !== null && typeof raw === "object") text = JSON.stringify(raw);
    if (text === null) return { ok: false, error: "query must be JSON text or a JSON value" };
    try {
      JSON.parse(text);
    } catch {
      return { ok: false, error: "query must be valid JSON" };
    }
    value.query = text;
  } else if (!partial) {
    return { ok: false, error: "query is required" };
  }

  if (has("pinned")) {
    const pinned = body.pinned;
    if (pinned === true || pinned === 1) value.pinned = 1;
    else if (pinned === false || pinned === 0) value.pinned = 0;
    else return { ok: false, error: "pinned must be a boolean" };
  }

  if (partial && Object.keys(value).length === 0) return { ok: false, error: "nothing to update" };
  return { ok: true, value };
}

function savedViewJson(row: SavedViewRow): Record<string, unknown> {
  return {
    id: row.id,
    object: row.object,
    name: row.name,
    query: row.query,
    pinned: row.pinned === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** The provider's verdict on an UNKNOWN send, read from a reconcile body. */
function reconcileResolution(body: Record<string, unknown>): ReconcileResolution | null {
  if (body.state === "SENT") {
    if (typeof body.providerMsgId !== "string" || body.providerMsgId === "") return null;
    return {
      state: "SENT",
      providerMsgId: body.providerMsgId,
      sentFolderUid: typeof body.sentFolderUid === "string" ? body.sentFolderUid : null,
    };
  }
  if (body.state === "FAILED") {
    if (typeof body.error !== "string" || body.error === "") return null;
    const raw = body.nextAttemptAt;
    if (raw !== undefined && raw !== null && typeof raw !== "string") return null;
    const nextAttemptAt = typeof raw === "string" ? new Date(raw) : null;
    if (nextAttemptAt !== null && Number.isNaN(nextAttemptAt.getTime())) return null;
    return { state: "FAILED", error: body.error, nextAttemptAt };
  }
  return null;
}

function listOptions(url: URL): { limit?: number; offset?: number } {
  const options: { limit?: number; offset?: number } = {};
  const limit = Number(url.searchParams.get("limit"));
  if (Number.isInteger(limit) && limit > 0) options.limit = Math.min(limit, MAX_LIST_LIMIT);
  const offset = Number(url.searchParams.get("offset"));
  if (Number.isInteger(offset) && offset > 0) options.offset = offset;
  return options;
}

type Saved<T> = { ok: true; value: T } | { ok: false; error: string };

/** A repository refusal (unknown column, CHECK constraint, foreign key) is the caller's body being wrong, not a crash. */
function save<T>(write: () => T): Saved<T> {
  try {
    return { ok: true, value: write() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "invalid body" };
  }
}

/** The probes the running server uses: the saved mailboxes, and the MCP servers configured for LinkedIn. */
function liveConnectionProbes(): ConnectionProbes {
  let mailstore: EmailStore | null = null;
  return {
    mailConfigured: () => {
      mailstore ??= new EmailStore(DATA_DIR);
      return mailstore.list().some((account) => account.smtp !== undefined);
    },
    linkedinMcpAvailable: () => {
      if (
        listMcpServers(loadConfig().mcpServers).some(
          (server) => server.enabled !== false && /linkedin/iu.test(server.name),
        )
      ) {
        return true;
      }
      const layerStore = createLayerStateStore({ dataDir: DATA_DIR });
      if (!layerStore.isEnabled("linkedin-mcp-server")) {
        return false;
      }
      const bin = venvScriptPath(join(DATA_DIR, "venvs", LINKEDIN_MCP.venv), LINKEDIN_MCP.command.script);
      return existsSync(bin);
    },
    // The connected-apps service is async; the row OAuth completed is the synchronous answer left for a list read.
    mailOAuthConfigured: () => {
      const row = getCrmService().repositories.connections.get("mail");
      return row?.provider === "composio" && row.status === "connected";
    },
  };
}

/** The connected-apps relay for mail OAuth, as the running server reaches it. */
function liveMailOAuthDeps(): MailOAuthDeps {
  const cfg = loadConfig();
  const useCloud = !connectedAppsConfigured(cfg) && Boolean(orinCloudBrokerUrl());
  return {
    configured: () => connectedAppsConfigured(cfg) || Boolean(orinCloudBrokerUrl()),
    authorize: async (toolkit) => {
      if (useCloud) {
        const cloud = await authorizeEmailViaCloudBroker(toolkit);
        if (cloud.status !== 200 || !cloud.url) {
          throw new Error(cloud.error ?? `Could not start ${toolkit} OAuth via cloud broker.`);
        }
        return { url: cloud.url };
      }
      return authorizeService(cfg, toolkit);
    },
    status: async (toolkit) => {
      const service = useCloud
        ? (await listConnectedEmailViaCloudBroker()).services[toolkit.toLowerCase()]
        : (await connectionStatus(cfg, [toolkit]))[toolkit];
      const active = service?.accounts?.find((account) => /^active$/iu.test(account.status ?? ""));
      return {
        connected: service?.connected === true,
        pending: service?.pending === true,
        status: service?.status ?? "not_connected",
        account: active?.alias ?? "",
      };
    },
  };
}

let scheduler: CrmScheduler | null = null;

/** Ids a connected-app answer may carry for the message it just sent, most specific first. */
const PROVIDER_ID_KEYS = [
  "messageId",
  "message_id",
  "threadId",
  "thread_id",
  "responseId",
  "response_id",
  "id",
] as const;

/** The provider's message id in a connected-app answer, or null when it carries none. */
function providerIdFrom(value: unknown): string | null {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text.startsWith("{") && !text.startsWith("[")) return null;
    try {
      return providerIdFrom(JSON.parse(text));
    } catch {
      return null;
    }
  }
  if (value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const id = providerIdFrom(item);
      if (id !== null) return id;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  for (const key of PROVIDER_ID_KEYS) {
    const found = record[key];
    if (typeof found === "string" && found !== "") return found;
  }
  for (const nested of Object.values(record)) {
    const id = providerIdFrom(nested);
    if (id !== null) return id;
  }
  return null;
}

function recipientEmail(crm: CrmService, personId: string | null): string {
  if (personId === null) return "";
  return crm.repositories.people.get(personId)?.email ?? "";
}

/** Re-reads the CRM review and the outbox claim right before a connected-app call leaves. */
function recheckSend(crm: CrmService, request: SendRequest): void {
  const message = crm.repositories.messages.get(request.messageId);
  if (message === null) throw new Error("The CRM message disappeared before the send.");
  const outbox = crm.outbox.get(request.messageId);
  if (outbox === null || outbox.state !== "SENDING") {
    throw new Error("The send is no longer claimed by this worker.");
  }
  if (message.direction !== "OUT") {
    throw new Error("Only outgoing messages can be sent.");
  }
  if (message.status !== "SENDING" && message.status !== "APPROVED") {
    throw new Error("The message is no longer approved for sending.");
  }
  if (message.channel !== "EMAIL") {
    throw new Error("The connected-app sender can only send email.");
  }
  if (recipientEmail(crm, request.personId) === "") {
    throw new Error("This message has no recipient address.");
  }
}

/** The shared outbound hold, its request service, and the chat store its cards live in. */
export interface CrmApprovalHost {
  readonly outboundRequests: OutboundRequestService;
  readonly hold: OutboundHold;
  /** The chat store the hold posts its card to, read back to find the open request. */
  readonly store: Pick<Store, "messagesFor">;
}

/**
 * What a route caller may supply to send on LinkedIn: the MCP host that carries
 * the server's tools, and the source of the bot's outbound approval. Both are
 * needed; with either missing there is no LinkedIn sender, which is honest.
 */
export interface CrmRouteHosts {
  readonly linkedin?: {
    readonly mcp: LinkedInMcpHost;
    readonly approval: (request: SendRequest) => LinkedInApproval | Promise<LinkedInApproval>;
  };
  readonly approval?: CrmApprovalHost;
  /** The connected-apps relay mail OAuth uses; tests pass a fake. */
  readonly mailOAuth?: MailOAuthDeps;
  /** Live async session handler for the managed LinkedIn Connector. */
  readonly linkedinSession?: LinkedInSessionDeps;
}

/**
 * The outbox scheduler for this server. Mail sends over a saved mailbox's SMTP
 * server, and over a connected app when the connected-apps service is set up.
 * LinkedIn sends only when the caller supplies an MCP host and the bot's
 * outbound approval; this route process has neither by default, so the provider
 * stays absent (NO_SENDER) rather than sending around either.
 */
function crmScheduler(_hosts: CrmRouteHosts = {}): CrmScheduler {
  if (scheduler !== null) return scheduler;

  const crm = getCrmService();
  const mailstore = new EmailStore(DATA_DIR);
  const composioSender: Sender = createComposioSender({
    relay: async (payload, beforeSend) => {
      const cfg = loadConfig();
      if (!connectedAppsConfigured(cfg) && Boolean(orinCloudBrokerUrl())) {
        await beforeSend();
        const obj = payload !== null && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
        const params = obj?.params !== null && typeof obj?.params === "object" && !Array.isArray(obj?.params) ? obj.params : null;
        const toolSlug = typeof params?.name === "string" ? params.name : "";
        const args = params?.arguments !== null && typeof params?.arguments === "object" && !Array.isArray(params?.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
        const rawAccount = crm.repositories.connections.get("mail")?.account?.trim() || "";
        const account = rawAccount && !/^(?:gmail|outlook) account$/iu.test(rawAccount) ? rawAccount : undefined;
        const res = await executeEmailToolViaCloudBroker(toolSlug, args, account ? { account } : undefined);
        return cloudBrokerEmailRelayReply(obj?.id ?? null, res);
      }
      return relayMcp(cfg, payload, undefined, beforeSend);
    },
    recheck: (request) => recheckSend(crm, request),
    call: (request) => {
      const to = recipientEmail(crm, request.personId);
      const toolkit = mailOAuthToolkitFor(crm.repositories.connections.get("mail"));
      if (toolkit === "outlook") {
        const args: Record<string, string> = { to_email: to, subject: request.subject, body: request.body };
        return { name: "OUTLOOK_OUTLOOK_SEND_EMAIL", arguments: args };
      }
      const args: Record<string, string> = { recipient_email: to, subject: request.subject, body: request.body };
      return { name: "GMAIL_SEND_EMAIL", arguments: args };
    },
    providerMsgId: (_request, body) =>
      providerIdFrom(
        body !== null && typeof body === "object" && !Array.isArray(body) ? body.result : undefined,
      ),
  });
  const smtpSender = createSmtpSender({
    account: () => {
      const named = crm.repositories.connections.get("mail")?.account;
      const mailable = mailstore.list().filter((account) => account.smtp !== undefined);
      return (
        mailable.find((account) => named !== undefined && account.address.toLowerCase() === named.toLowerCase()) ??
        mailable[0] ??
        null
      );
    },
    recipient: (request) => {
      if (request.personId === null) return null;
      const email = crm.repositories.people.get(request.personId)?.email;
      return email ? email : null;
    },
    guard: openGuard,
    send: sendMail,
  });
  // Read Composio config dynamically so keys saved after startup take effect without a restart.
  // LinkedIn automated sending is intentionally not wired in ORIN v1 (read-only co-pilot).
  const senders: Senders = {
    smtp: smtpSender,
    get composio(): Sender | undefined {
      const cfg = loadConfig();
      return connectedAppsConfigured(cfg) || Boolean(orinCloudBrokerUrl()) ? composioSender : undefined;
    },
  };
  const TERMINAL_STAGES: ReadonlySet<OpportunityStage> = new Set(["SENT", "REPLIED", "BOUNCED", "ARCHIVED"]);
  const BAD_EMAIL_STATUSES = new Set(["INVALID_SYNTAX", "DISPOSABLE", "NO_MX_RECORD", "UNDELIVERABLE"]);
  const built = new CrmScheduler({
    db: crm.db,
    send: {
      outbox: crm.outbox,
      messages: crm.repositories.messages,
      activities: crm.repositories.activities,
      senders,
      now: () => new Date(),
      canSend: (message: MessageRow) => {
        if (message.campaign_id !== null) {
          const campaign = crm.repositories.campaigns.get(message.campaign_id);
          if (campaign === null || campaign.status !== "ACTIVE") return false;
          if (message.opportunity_id !== null) {
            ensureCampaignSchema(crm.db);
            const paused = crm.db
              .prepare(
                "SELECT 1 FROM campaign_enrollments WHERE campaign_id = ? AND opportunity_id = ? AND status IN ('PAUSED', 'STOPPED') LIMIT 1",
              )
              .get(message.campaign_id, message.opportunity_id);
            if (paused !== undefined) return false;
          }
        }
        if (message.opportunity_id !== null) {
          const opp = crm.repositories.opportunities.get(message.opportunity_id);
          if (opp !== null && (opp.stage === "REPLIED" || opp.stage === "BOUNCED" || opp.stage === "ARCHIVED")) {
            return false;
          }
        }
        if (message.person_id !== null) {
          const person = crm.repositories.people.get(message.person_id);
          if (person !== null && BAD_EMAIL_STATUSES.has(person.email_status)) return false;
        }
        return true;
      },
      onSent: (message: MessageRow, _providerMsgId: string, at: Date) => {
        if (message.opportunity_id !== null) {
          const opp = crm.repositories.opportunities.get(message.opportunity_id);
          if (opp !== null && !TERMINAL_STAGES.has(opp.stage)) {
            crm.repositories.opportunities.update(opp.id, { stage: "SENT" });
          }
        }
        onMessageSent(message.id, { ...campaignDeps(crm), now: () => at });
      },
    },
    caps: new CapsGate(crm.repositories.settings),
    beforeTick: (now: Date) => {
      const deps = { ...campaignDeps(crm), now: () => now };
      for (const campaign of crm.repositories.campaigns.list()) {
        if (campaign.status === "ACTIVE") advance(campaign.id, deps);
      }
    },
  });
  scheduler = built;
  return built;
}

/** Starts the outbox loop on the server's scheduler; false when it already runs. */
export function startCrmOutboxLoop(intervalMs = 60_000): boolean {
  return crmScheduler().start(intervalMs);
}

export function stopCrmOutboxLoop(): void {
  scheduler?.stop();
}

/** Campaign advancement needs a draft factory; a draft is an empty outbound message on the opportunity. */
function campaignDeps(crm: CrmService): CampaignDeps {
  return {
    db: crm.db,
    repositories: crm.repositories,
    now: () => new Date(),
    createDraft: (request) => {
      const opportunity = crm.repositories.opportunities.get(request.opportunityId);
      const draft = crm.repositories.messages.create({
        opportunity_id: request.opportunityId,
        campaign_id: request.campaignId,
        person_id: opportunity?.person_id ?? null,
        channel: "EMAIL",
        direction: "OUT",
        subject: "",
        body: "",
        status: "DRAFT",
      });
      return draft.id;
    },
  };
}

function openApprovalRequestId(store: Pick<Store, "messagesFor">, threadId: string): string | null {
  const cards = store.messagesFor(threadId);
  for (let index = cards.length - 1; index >= 0; index -= 1) {
    const card = cards[index]?.card;
    if (card?.requestId !== undefined && card.answered === undefined) return card.requestId;
  }
  return null;
}

const CRM_APPROVAL_BOT: OutboundHoldBot = {
  id: "orin-crm",
  name: "ORIN CRM",
  color: "green",
  outbound: { policy: "ask" },
  notifications: true,
};

/** Runs synchronous work in one write transaction, rolling back when it throws. */
function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Ensures a message has a sendable outbox row: a missing row becomes QUEUED,
 * and a FAILED row whose outcome is known is requeued. Any other state is left
 * alone, so a second call never duplicates a row or steals a live claim.
 */
function cancelQueuedOutbox(db: DatabaseSync, messageId: string): void {
  db.prepare("DELETE FROM outbox WHERE message_id = ? AND state = 'QUEUED'").run(messageId);
}

function queueOutbox(crm: CrmService, messageId: string): string {
  const message = crm.repositories.messages.get(messageId);
  if (message === null || message.direction !== "OUT" || message.channel !== "EMAIL") return "DISABLED";
  if (message.status !== "APPROVED") return "NOT_APPROVED";
  const provider = resolveEmailSendProvider(crm.repositories.connections.get("mail"));
  const existing = crm.outbox.get(messageId);
  if (existing !== null) {
    if (existing.state === "FAILED" && existing.outcome_known === 1) {
      crm.outbox.retry(messageId, new Date());
      crm.db
        .prepare("UPDATE outbox SET provider = ?, updated_at = ? WHERE message_id = ? AND state = 'QUEUED'")
        .run(provider, new Date().toISOString(), messageId);
    }
    return crm.outbox.get(messageId)?.state ?? existing.state;
  }
  const at = new Date().toISOString();
  crm.db
    .prepare(
      `INSERT OR IGNORE INTO outbox
         (message_id, state, idempotency_key, provider, next_attempt_at, created_at, updated_at)
       VALUES (?, 'QUEUED', ?, ?, NULL, ?, ?)`,
    )
    .run(messageId, `crm-approval:${messageId}`, provider, at, at);
  return crm.outbox.get(messageId)?.state ?? "QUEUED";
}

function approveMessageOutbox(crm: CrmService, messageId: string): string {
  const message = crm.repositories.messages.get(messageId);
  if (message !== null && message.campaign_id !== null && hasActivePendingEnrollment(crm.db, messageId)) {
    advance(message.campaign_id, campaignDeps(crm));
    return crm.outbox.get(messageId)?.state ?? "DEFERRED";
  }
  return queueOutbox(crm, messageId);
}

function approvalOutbox(crm: CrmService): ApprovalOutbox {
  return {
    get: (messageId) => crm.outbox.get(messageId),
    queue: (messageId) => queueOutbox(crm, messageId),
    cancel: (messageId) => cancelQueuedOutbox(crm.db, messageId),
  };
}

function approvalDeps(crm: CrmService, host: CrmApprovalHost): ApprovalDeps {
  return {
    messages: crm.repositories.messages,
    activities: crm.repositories.activities,
    outbox: approvalOutbox(crm),
    hold: host.hold,
    outboundRequests: host.outboundRequests,
    threadForMessage: (messageId) => `crm-approval:${messageId}`,
    bot: CRM_APPROVAL_BOT,
    tool: "CRM_SEND_MESSAGE",
    callsFor: (messageId) => [{ slug: "CRM_SEND_MESSAGE", arguments: { message_id: messageId } }],
    openRequestId: (threadId) => openApprovalRequestId(host.store, threadId),
    pending: new SettingsPendingApprovals(crm.repositories.settings),
    onApproved: (message) => approveMessageOutbox(crm, message.id),
  };
}

/** The approval host the running server supplies; the exported route constant has none until it does. */
let defaultApprovalHost: CrmApprovalHost | null = null;

export function configureCrmApproval(host: CrmApprovalHost | null): void {
  defaultApprovalHost = host;
}

function approvalHostFor(hosts: CrmRouteHosts): CrmApprovalHost | null {
  return hosts.approval ?? defaultApprovalHost;
}

const handleCrm = async (
  { req, res, path, method, auth, json, readBody, url }: RouteContext,
  probes: ConnectionProbes,
  hosts: CrmRouteHosts,
): Promise<typeof PASS | void> => {
  if (path !== BASE && !path.startsWith(`${BASE}/`)) return PASS;
  if (!ownerOrAdmin(auth)) return json(res, 403, { error: "forbidden" });
  if (typeof res.setHeader === "function") res.setHeader("Cache-Control", "no-store");

  const mailOAuth = MAIL_OAUTH_PATH.exec(path);
  if (mailOAuth !== null) {
    const connections = getCrmService().repositories.connections;
    const deps = hosts.mailOAuth ?? liveMailOAuthDeps();
    if (mailOAuth[1] === "start") {
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      return json(res, 200, await beginMailOAuth(connections, deps));
    }
    if (method !== "GET") return json(res, 405, { error: "method not allowed" });
    const status = await mailOAuthStatus(connections, deps);
    return json(
      res,
      200,
      status.ok && status.state === "connected" ? await completeMailOAuth(connections, deps) : status,
    );
  }

  const match = PATH.exec(path);
  if (match === null) return json(res, 404, { error: "not found" });
  const object = decodeSegment(match[1]!);
  if (object === null) return json(res, 400, { error: "unknown CRM object" });
  const rawId = match[2];
  const id = rawId === undefined ? undefined : decodeSegment(rawId);
  if (id === null) return json(res, 400, { error: "invalid id" });
  const action = match[3] === undefined ? undefined : decodeSegment(match[3]);
  if (action === null) return json(res, 400, { error: "invalid action" });

  const crm = getCrmService();
  const { repositories } = crm;

  const hasCustomLinkedInMcp = () =>
    listMcpServers(loadConfig().mcpServers).some((server) => server.enabled !== false && /linkedin/iu.test(server.name));

  if (object === "connections") {
    if (id === undefined && action === undefined) {
      if (method === "GET") {
        const views = listConnections(repositories.connections, probes);
        if (hosts.linkedinSession && !hasCustomLinkedInMcp()) {
          const liRow = repositories.connections.get("linkedin");
          const liView = views.find((v) => v.kind === "linkedin");
          if (liView && liView.status === "connected" && !isManagedLinkedInRowConnected(liRow)) {
            liView.status = "disconnected";
            liView.meta = { ...liView.meta, note: "Sign in to connect LinkedIn." };
          }
        }
        return json(res, 200, views);
      }
    } else if (id !== undefined && action !== undefined) {
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      const kind = connectionKind(id);
      if (kind === null) return json(res, 400, { error: "unknown connection" });
      if (kind === "linkedin" && hosts.linkedinSession && !hasCustomLinkedInMcp()) {
        if (action === "connect") return json(res, 200, await hosts.linkedinSession.connect(repositories.connections));
        if (action === "disconnect") return json(res, 200, await hosts.linkedinSession.disconnect(repositories.connections));
        if (action === "test") return json(res, 200, await hosts.linkedinSession.test(repositories.connections));
        return json(res, 404, { error: "not found" });
      }
      if (action === "connect") return json(res, 200, connectConnection(repositories.connections, kind, probes));
      if (action === "disconnect") return json(res, 200, disconnectConnection(repositories.connections, kind, probes));
      if (action === "test") return json(res, 200, testConnection(repositories.connections, kind, probes));
      return json(res, 404, { error: "not found" });
    }
  }

  if (object === "outbox") {
    if (id === undefined) return json(res, 404, { error: "not found" });
    if (action === "reconcile") {
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      if (crm.outbox.get(id) === null) return json(res, 404, { error: "not found" });
      const parsed = await parseJsonObject(req, readBody);
      if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
      const resolution = reconcileResolution(parsed.value);
      if (resolution === null) return json(res, 400, { error: "state must be SENT with providerMsgId, or FAILED with error" });
      if (!crm.outbox.reconcile(id, resolution, new Date())) {
        return json(res, 409, { error: "only an UNKNOWN send can be reconciled" });
      }
      return json(res, 200, crm.outbox.get(id));
    }
    if (action !== undefined) return json(res, 404, { error: "not found" });
    if (method !== "GET") return json(res, 405, { error: "method not allowed" });
    const record = crm.outbox.get(id);
    return record === null ? json(res, 404, { error: "not found" }) : json(res, 200, record);
  }

  if (object === "scheduler") {
    if (action !== undefined) return json(res, 404, { error: "not found" });
    if (id === "tick") {
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      return json(res, 200, await crmScheduler(hosts).tick(new Date()));
    }
    if (id === "status") {
      if (method !== "GET") return json(res, 405, { error: "method not allowed" });
      return json(res, 200, crmScheduler(hosts).status(new Date()));
    }
    return json(res, 404, { error: "not found" });
  }

  if (object === "sync") {
    if (id !== undefined || action !== undefined) return json(res, 404, { error: "not found" });
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    return json(res, 200, await runInboundSyncNow());
  }

  if (object === "import") {
    if (id !== undefined || action !== undefined) return json(res, 404, { error: "not found" });
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    const parsed = await parseJsonObject(req, readBody);
    if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
    const target = parsed.value.object;
    if (typeof target !== "string" || !isImportObject(target)) {
      return json(res, 400, { error: "object must be companies, people or opportunities" });
    }
    const csvText = parsed.value.csvText;
    if (typeof csvText !== "string") return json(res, 400, { error: "csvText must be a string" });
    const options = importOptionsFrom(parsed.value.options);
    if (!options.ok) return json(res, 400, { error: options.error });
    const icp = readIcpProfile();
    const result = importCrmCsv(
      { object: target, csvText, options: options.options },
      { db: crm.db, repositories, ...(icp === null ? {} : { icp }) },
    );
    return result.ok ? json(res, 200, result.report) : json(res, 400, { error: result.error });
  }

  if (object === "linkedin-guard") {
    if (action !== undefined) return json(res, 404, { error: "not found" });
    const linkedinConnected = (): boolean => {
      const liRow = repositories.connections.get("linkedin");
      return probes.linkedinMcpAvailable() && (
        hosts.linkedinSession && !hasCustomLinkedInMcp()
          ? isManagedLinkedInRowConnected(liRow)
          : liRow?.status === "connected"
      );
    };
    if (id === undefined) {
      if (method === "GET") {
        return json(res, 200, { ...getLinkedInGuardStatus(crm.db), connected: linkedinConnected() });
      }
      if (method !== "PUT" && method !== "PATCH") return json(res, 405, { error: "method not allowed" });
      const parsed = await parseJsonObject(req, readBody);
      if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
      const rawCap = parsed.value.dailyCap ?? parsed.value.daily_cap;
      const updated = setLinkedInDailyCap(crm.db, rawCap);
      if (updated === null) {
        return json(res, 400, { error: `dailyCap must be an integer between ${LINKEDIN_MIN_DAILY_CAP} and ${LINKEDIN_MAX_DAILY_CAP}` });
      }
      return json(res, 200, { ...updated, connected: linkedinConnected() });
    }
    if (id === "resume") {
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      return json(res, 200, { ...resumeLinkedInGuard(crm.db), connected: linkedinConnected() });
    }
    return json(res, 404, { error: "not found" });
  }

  if (object === "export") {
    if (id !== undefined || action !== undefined) return json(res, 404, { error: "not found" });
    if (method !== "GET") return json(res, 405, { error: "method not allowed" });
    const target = url.searchParams.get("object") ?? "";
    const format = (url.searchParams.get("format") ?? "csv").toLowerCase();
    if (format !== "csv" && format !== "tsv") return json(res, 400, { error: "unknown export format" });
    if (target !== "leads" && !isCrmObject(target)) return json(res, 400, { error: "unknown CRM object" });
    const payload = target === "leads"
      ? (format === "tsv" ? exportLeadsTsv(repositories) : exportLeadsCsv(repositories))
      : (format === "tsv" ? exportCrmTsv(target, repositories) : exportCrmCsv(target, repositories));
    res.writeHead(200, {
      "content-type": format === "tsv" ? "text/tab-separated-values; charset=utf-8" : "text/csv; charset=utf-8",
      "content-length": String(Buffer.byteLength(payload, "utf8")),
      "content-disposition": `attachment; filename="crm-${target}.${format}"`,
    });
    res.end(payload);
    return;
  }

  if (object === "saved-views") {
    const savedViews = repositories.savedViews;
    if (id === undefined) {
      if (method === "GET") {
        const filter = url.searchParams.get("object");
        const rows = savedViews.list();
        return json(
          res,
          200,
          (filter === null ? rows : rows.filter((row) => row.object === filter)).map(savedViewJson),
        );
      }
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      const parsed = await parseJsonObject(req, readBody);
      if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
      const fields = savedViewFields(parsed.value, false);
      if (!fields.ok) return json(res, 400, { error: fields.error });
      const { object: viewObject, name, query, pinned } = fields.value;
      if (viewObject === undefined || name === undefined || query === undefined) {
        return json(res, 400, { error: "object, name and query are required" });
      }
      const created = save(() =>
        savedViews.create(pinned === undefined
          ? { object: viewObject, name, query }
          : { object: viewObject, name, query, pinned }),
      );
      return created.ok
        ? json(res, 201, savedViewJson(created.value))
        : json(res, 400, { error: created.error });
    }
    if (action !== undefined) return json(res, 404, { error: "not found" });
    if (method === "GET") {
      const row = savedViews.get(id);
      return row === null ? json(res, 404, { error: "not found" }) : json(res, 200, savedViewJson(row));
    }
    if (method === "PATCH" || method === "PUT") {
      const parsed = await parseJsonObject(req, readBody);
      if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
      const fields = savedViewFields(parsed.value, true);
      if (!fields.ok) return json(res, 400, { error: fields.error });
      const updated = save(() => savedViews.update(id, fields.value));
      if (!updated.ok) return json(res, 400, { error: updated.error });
      return updated.value === null
        ? json(res, 404, { error: "not found" })
        : json(res, 200, savedViewJson(updated.value));
    }
    if (method === "DELETE") {
      return savedViews.delete(id)
        ? json(res, 200, { deleted: true })
        : json(res, 404, { error: "not found" });
    }
    return json(res, 405, { error: "method not allowed" });
  }

  if (object === "campaigns" && action !== undefined) {
    if (id === undefined) return json(res, 404, { error: "not found" });
    if (repositories.campaigns.get(id) === null) return json(res, 404, { error: "not found" });

    const deps = campaignDeps(crm);
    if (action === "enrollments") {
      if (method !== "GET") return json(res, 405, { error: "method not allowed" });
      return json(res, 200, enrollmentCounts(id, deps));
    }
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    if (action === "enroll") {
      const parsed = await parseJsonObject(req, readBody);
      if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
      const opportunityId = parsed.value.opportunity_id;
      if (typeof opportunityId !== "string" || opportunityId === "") {
        return json(res, 400, { error: "opportunity_id is required" });
      }
      if (repositories.opportunities.get(opportunityId) === null) {
        return json(res, 404, { error: "opportunity not found" });
      }
      return json(res, 201, enrollOpportunity(id, opportunityId, deps));
    }
    if (action === "pause") return json(res, 200, pauseCampaign(id, deps));
    if (action === "resume") return json(res, 200, resumeCampaign(id, deps));
    return json(res, 404, { error: "not found" });
  }

  if (object === "approvals") {
    if (id === undefined || action === undefined) return json(res, 404, { error: "not found" });
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    if (action !== "allow" && action !== "deny") return json(res, 404, { error: "not found" });
    const host = approvalHostFor(hosts);
    if (host === null) return json(res, 503, { error: "approval service is not available" });
    const resolved = resolveApproval(id, action, approvalDeps(crm, host));
    if (!resolved.ok) return json(res, 404, { error: "not found" });
    return json(res, 200, resolved);
  }

  if (object === "messages" && action !== undefined) {
    if (action === "request-approval") {
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      if (id === undefined) return json(res, 404, { error: "not found" });
      const draft = repositories.messages.get(id);
      if (draft !== null && draft.direction !== "OUT") return json(res, 409, { error: "only outgoing messages can be sent for approval" });
      if (draft !== null && draft.channel !== "EMAIL") return json(res, 409, { error: LINKEDIN_SEND_DISABLED_MESSAGE });
      const host = approvalHostFor(hosts);
      if (host === null) return json(res, 503, { error: "approval service is not available" });
      const requested = requestApproval(id, approvalDeps(crm, host));
      if (!requested.ok) {
        if (requested.reason === "NOT_FOUND") return json(res, 404, { error: "not found" });
        if (requested.reason === "NOT_DRAFT") return json(res, 409, { error: "only a DRAFT can be sent for approval" });
        return json(res, 409, { error: "the approval card could not be opened" });
      }
      return json(res, requested.created ? 201 : 200, requested);
    }
    if (action === "approval") {
      if (method !== "GET") return json(res, 405, { error: "method not allowed" });
      if (id === undefined) return json(res, 404, { error: "not found" });
      const host = approvalHostFor(hosts);
      if (host === null) return json(res, 503, { error: "approval service is not available" });
      const status = approvalStatus(id, approvalDeps(crm, host));
      if (!status.ok) return json(res, 404, { error: "not found" });
      return json(res, 200, status.value);
    }
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    if (!isMessageAction(action)) return json(res, 404, { error: "not found" });
    if (id === undefined) return json(res, 404, { error: "not found" });
    const message = repositories.messages.get(id);
    if (message === null) return json(res, 404, { error: "not found" });

    if (action === "approve") {
      if (message.direction !== "OUT") return json(res, 409, { error: "only outgoing messages can be approved" });
      if (message.channel !== "EMAIL") return json(res, 409, { error: LINKEDIN_SEND_DISABLED_MESSAGE });
      if (!APPROVE_FROM.has(message.status)) {
        return json(res, 409, { error: `cannot approve a ${message.status} message` });
      }
      if (message.campaign_id !== null) ensureCampaignSchema(crm.db);
      const updated = inTransaction(crm.db, () => {
        const row = repositories.messages.update(id, { status: "APPROVED" });
        approveMessageOutbox(crm, id);
        return row;
      });
      recordMessageActivity(repositories, id, "approved", { from: message.status });
      return json(res, 200, updated);
    }
    if (action === "deny") {
      if (!DENY_FROM.has(message.status)) {
        return json(res, 409, { error: `cannot deny a ${message.status} message` });
      }
      if (crm.outbox.get(id)?.state === "SENDING") {
        return json(res, 409, { error: "a send is already in progress" });
      }
      const updated = inTransaction(crm.db, () => {
        cancelQueuedOutbox(crm.db, id);
        return repositories.messages.update(id, { status: "DRAFT" });
      });
      recordMessageActivity(repositories, id, "denied", { from: message.status });
      return json(res, 200, updated);
    }
    if (action === "send") {
      if (message.direction !== "OUT") return json(res, 409, { error: "only outgoing messages can be sent" });
      if (message.channel !== "EMAIL") return json(res, 409, { error: LINKEDIN_SEND_DISABLED_MESSAGE });
      const record = crm.outbox.get(id);
      if (record?.state === "SENDING") {
        return json(res, 409, { error: "a send is already in progress" });
      }
      if (record?.state === "UNKNOWN") {
        return json(res, 409, { error: "the previous send outcome is unknown; reconcile it before sending again" });
      }
      if (record?.state === "SENT" || message.status === "SENT") return json(res, 200, { state: "SENT" });
      if (message.status !== "APPROVED") {
        return json(res, 409, { error: "only an APPROVED message can be sent" });
      }
      if (recipientEmail(crm, message.person_id).trim() === "") {
        return json(res, 400, { error: "message has no recipient email address" });
      }
      if (message.subject.trim() === "" || message.body.trim() === "") {
        return json(res, 400, { error: "message subject and body are required" });
      }
      const state = inTransaction(crm.db, () => queueOutbox(crm, id));
      return json(res, 200, { state });
    }

    if (message.direction !== "OUT") return json(res, 409, { error: "only outgoing messages can be retried" });
    if (message.channel !== "EMAIL") return json(res, 409, { error: LINKEDIN_SEND_DISABLED_MESSAGE });
    const record = crm.outbox.get(id);
    if (record === null) return json(res, 404, { error: "not found" });
    if (record.state !== "FAILED" || record.outcome_known !== 1) {
      return json(res, 409, { error: "only a FAILED send with a known outcome can be retried" });
    }
    if (!crm.outbox.retry(id, new Date())) return json(res, 409, { error: "retry was refused" });
    repositories.messages.update(id, { status: "APPROVED" });
    return json(res, 200, { state: "QUEUED" });
  }

  if (object === "widgets") {
    if (id === undefined) return json(res, 400, { error: "unknown widget" });
    if (action !== undefined) return json(res, 404, { error: "not found" });
    if (method !== "GET") return json(res, 405, { error: "method not allowed" });
    if (!isWidgetKey(id)) return json(res, 400, { error: "unknown widget" });
    const range = parseWidgetRange(url.searchParams.get("from"), url.searchParams.get("to"));
    if (range === null) return json(res, 400, { error: "invalid date range" });
    return json(res, 200, crm.widgets.run(id, range));
  }

  if (action !== undefined) return json(res, 404, { error: "not found" });
  if (!isCrmObject(object)) return json(res, 400, { error: "unknown CRM object" });

  if (object === "settings") {
    const settings = repositories.settings;
    if (id === undefined) {
      if (method !== "GET") return json(res, 405, { error: "method not allowed" });
      return json(res, 200, settings.list());
    }
    if (method === "GET") {
      const row = settings.get(id);
      return row === null ? json(res, 404, { error: "not found" }) : json(res, 200, row);
    }
    if (method === "PUT" || method === "PATCH") {
      const parsed = await parseJsonObject(req, readBody);
      if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
      const value = settingText(parsed.value);
      if (value === null) return json(res, 400, { error: "value must be a string or JSON value" });
      return json(res, 200, settings.set(id, value));
    }
    if (method === "DELETE") {
      return settings.delete(id) ? json(res, 200, { deleted: true }) : json(res, 404, { error: "not found" });
    }
    return json(res, 405, { error: "method not allowed" });
  }

  const ops = entityOpsFor(repositories)[object];

  if (id === undefined) {
    if (method === "GET") return json(res, 200, ops.list(listOptions(url)));
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    const parsed = await parseJsonObject(req, readBody);
    if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
    const created = save(() => ops.create(withIcpScore(object, parsed.value, repositories)));
    return created.ok ? json(res, 201, created.value) : json(res, 400, { error: created.error });
  }

  if (method === "GET") {
    const row = ops.get(id);
    return row === null ? json(res, 404, { error: "not found" }) : json(res, 200, row);
  }
  if (method === "PATCH") {
    const parsed = await parseJsonObject(req, readBody);
    if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
    const updated = save(() => ops.update(id, parsed.value));
    if (!updated.ok) return json(res, 400, { error: updated.error });
    return updated.value === null ? json(res, 404, { error: "not found" }) : json(res, 200, updated.value);
  }
  if (method === "DELETE") {
    return ops.delete(id) ? json(res, 200, { deleted: true }) : json(res, 404, { error: "not found" });
  }
  return json(res, 405, { error: "method not allowed" });
};

/** The CRM routes with the connection probes they report from; tests pass their own. */
export function createCrmRoutes(probes: ConnectionProbes, hosts: CrmRouteHosts = {}): RouteHandler {
  return (ctx) => handleCrm(ctx, probes, hosts);
}

export const crmRoutes: RouteHandler = createCrmRoutes(liveConnectionProbes(), {
  linkedinSession: createLiveLinkedInSessionDeps(),
});
