// The ORIN CRM tools an agent may call, with their JSON schemas and handlers.
//
// Reads are annotated read-only. Writes only touch drafts and activity. The one
// outbound tool, orin_queue_send, only inserts a QUEUED outbox row: it never
// claims or sends a message, so a send still waits for the outbox worker and
// its provider.
import type { DatabaseSync } from "node:sqlite";

import { LINKEDIN_SEND_DISABLED_MESSAGE, getLinkedInGuardStatus } from "../linkedin-guard.ts";
import { compileToolSchema, schemaProblems } from "../mcp-schema-validator.ts";
import { isWorkdayOpen, readCapsConfig } from "./caps.ts";
import { resolveEmailSendProvider } from "./connections.ts";
import type { Outbox } from "./outbox.ts";
import type { CrmRepositories } from "./repositories.ts";
import {
  EMAIL_STATUSES,
  MESSAGE_CHANNELS,
  OPPORTUNITY_STAGES,
  type CompanyRow,
  type EmailStatus,
  type MessageChannel,
  type MessageRow,
  type OpportunityRow,
  type OpportunityStage,
  type PersonRow,
} from "./types.ts";

export const CRM_INTERNAL_MCP_PATH = "/api/internal/crm/mcp";

export const CRM_INSTRUCTIONS = "ORIN CRM tools (email-first, LinkedIn read-only co-pilot): save verified leads with orin_save_lead (including website/LinkedIn URLs and manual-copy connection notes), search and read opportunities, draft and revise messages, ask for a person's approval, queue an APPROVED email for the outbox worker, log activity, and check sending caps plus daily LinkedIn read usage. Automated LinkedIn sending is disabled in ORIN v1; orin_queue_send only enqueues emails and never sends inline.";

export interface CrmToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
}

export interface CrmToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: CrmToolAnnotations;
}

/** The parts of the CRM service the tools use; CrmService satisfies this. */
export interface CrmToolService {
  readonly db: DatabaseSync;
  readonly repositories: CrmRepositories;
  readonly outbox: Outbox;
}

export interface CrmToolDeps {
  readonly service: CrmToolService;
  readonly now?: () => Date;
  /** The turn's capability is still live; checked around every call. */
  readonly assertActive?: () => void;
}

export interface CrmToolResult {
  readonly text: string;
  readonly structured?: Record<string, unknown>;
  readonly isError?: boolean;
}

const READ: CrmToolAnnotations = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
const WRITE: CrmToolAnnotations = Object.freeze({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
/** Leaves this installation to a mail provider (email-only in ORIN v1). */
const OUTBOUND: CrmToolAnnotations = Object.freeze({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: readonly string[],
  annotations: CrmToolAnnotations,
): CrmToolDefinition {
  return {
    name,
    description,
    annotations,
    inputSchema: { type: "object", additionalProperties: false, properties, required },
  };
}

const id = (description: string) => ({ type: "string", minLength: 1, maxLength: 128, description });
const text = (maxLength: number, description: string) => ({ type: "string", maxLength, description });
const channel = { type: "string", enum: MESSAGE_CHANNELS, description: "EMAIL (default; only channel that can be queued for automated sending). LINKEDIN drafts are manual-copy only in ORIN v1." };

export const CRM_TOOL_DEFINITIONS: readonly CrmToolDefinition[] = [
  tool(
    "orin_save_lead",
    "Create or update a verified lead in the CRM: upserts the company (by domain, LinkedIn URL, or name), the person (by LinkedIn URL or email), and optionally an opportunity, plus optional manual-copy LinkedIn connection note (target <= 300 chars) and follow-up DM.",
    {
      full_name: text(200, "Decision-maker full name."),
      company_name: text(200, "Company name."),
      company_domain: text(255, "Company website or domain."),
      company_linkedin_url: text(500, "Company LinkedIn page URL."),
      company_size: text(100, "Company size or headcount band."),
      company_summary: text(2000, "Short company summary."),
      title: text(200, "Job title or role."),
      email: text(320, "Verified or candidate work email."),
      email_status: { type: "string", enum: EMAIL_STATUSES, description: "Email verification status." },
      linkedin_url: text(500, "Person's LinkedIn profile URL."),
      location: text(200, "City or region."),
      connection_note: text(1000, "Short LinkedIn connection note for manual copy (target <= 300 chars)."),
      followup_dm: text(2000, "Optional follow-up LinkedIn DM after acceptance (manual copy only)."),
      why_now: text(1000, "Short buying signal or reason to reach out now (saved as proof_hook)."),
      stage: { type: "string", enum: OPPORTUNITY_STAGES, description: "Opportunity stage. Defaults to SIGNAL (or VERIFIED if email_status is VERIFIED)." },
      icp_score: { type: "integer", minimum: 0, maximum: 100, description: "ICP fit score from 0 to 100." },
      source: text(120, "Lead source, e.g. web-research or linkedin."),
      create_opportunity: { type: "boolean", description: "Create or update an opportunity for this person. Default true." },
    },
    ["full_name"],
    WRITE,
  ),
  tool(
    "orin_search_opportunities",
    "Search ORIN CRM opportunities by free text (source, proof hook or id), stage and minimum ICP score. Returns the newest best-scoring matches.",
    {
      query: text(200, "Words to match in the source, proof hook or id."),
      stage: { type: "string", enum: OPPORTUNITY_STAGES, description: "Only this pipeline stage." },
      min_icp_score: { type: "integer", minimum: 0, maximum: 100, description: "Only opportunities scored at least this." },
      limit: { type: "integer", minimum: 1, maximum: 200, description: "Rows to return. Default 50." },
      offset: { type: "integer", minimum: 0, description: "Rows to skip. Default 0." },
    },
    [],
    READ,
  ),
  tool(
    "orin_get_opportunity",
    "Read one ORIN CRM opportunity with its person and company.",
    { opportunity_id: id("From orin_search_opportunities.") },
    ["opportunity_id"],
    READ,
  ),
  tool(
    "orin_create_draft",
    "Create a DRAFT outbound message on an opportunity. It is not sent; revise it, ask for approval, then queue it.",
    {
      opportunity_id: id("The opportunity the message is for."),
      subject: text(500, "Email subject; optional for LinkedIn."),
      body: text(20_000, "The message text."),
      channel,
    },
    ["opportunity_id", "body"],
    WRITE,
  ),
  tool(
    "orin_update_draft",
    "Change the subject, body or channel of a message that is still a DRAFT.",
    {
      message_id: id("From orin_create_draft or orin_search_opportunities' messages."),
      subject: text(500, "New subject."),
      body: text(20_000, "New body."),
      channel,
    },
    ["message_id"],
    WRITE,
  ),
  tool(
    "orin_request_approval",
    "Move a DRAFT to PENDING_HUMAN_APPROVAL so a person can review it. It does not approve the message.",
    {
      message_id: id("The draft to send for review."),
      note: text(1_000, "Why it is ready, shown to the reviewer."),
    },
    ["message_id"],
    WRITE,
  ),
  tool(
    "orin_queue_send",
    "Queue an APPROVED email message in the CRM outbox for the sending worker. Only enqueues EMAIL messages: refuses LINKEDIN messages and anything not APPROVED, and never sends inline.",
    { message_id: id("An APPROVED outbound message.") },
    ["message_id"],
    OUTBOUND,
  ),
  tool(
    "orin_log_activity",
    "Record an activity against a CRM entity, such as a call, note or meeting.",
    {
      entity_type: { type: "string", minLength: 1, maxLength: 64, description: "For example opportunity, person, company or message." },
      entity_id: text(128, "The row it is about."),
      type: { type: "string", minLength: 1, maxLength: 64, description: "For example called, noted, met or emailed." },
      detail: { type: "object", additionalProperties: true, maxProperties: 50, description: "Event-specific detail, stored as JSON." },
    },
    ["entity_type", "type"],
    WRITE,
  ),
  tool(
    "orin_check_caps",
    "Read the CRM sending limits (daily cap, drip spacing, workday window and timezone) and the current outbox and message counts.",
    {},
    [],
    READ,
  ),
];

export const CRM_TOOL_NAMES: ReadonlySet<string> = new Set(CRM_TOOL_DEFINITIONS.map((entry) => entry.name));
export const CRM_READ_TOOL_NAMES: ReadonlySet<string> = new Set(CRM_TOOL_DEFINITIONS.filter((entry) => entry.annotations.readOnlyHint).map((entry) => entry.name));

const validators = new Map<string, ReturnType<typeof compileToolSchema>>();

/** Why a CRM call is malformed, or null when it matches its tool's schema. */
export function crmToolCallProblem(name: unknown, args: unknown): string | null {
  if (typeof name !== "string" || !CRM_TOOL_NAMES.has(name)) return `Unknown CRM tool: ${String(name)}.`;
  if (args === null || typeof args !== "object" || Array.isArray(args)) return "arguments must be an object.";
  const definition = CRM_TOOL_DEFINITIONS.find((entry) => entry.name === name);
  if (definition === undefined) return `Unknown CRM tool: ${name}.`;
  let validate = validators.get(name);
  if (validate === undefined) {
    validate = compileToolSchema(definition.inputSchema, { allErrors: true });
    validators.set(name, validate);
  }
  if (validate(args)) return null;
  return schemaProblems(validate.errors).join("; ") || "arguments do not match the tool schema.";
}

function ok(text: string, structured?: Record<string, unknown>): CrmToolResult {
  return structured === undefined ? { text } : { text, structured };
}

function fail(text: string): CrmToolResult {
  return { text, isError: true };
}

function textArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function stringField(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

function numberArg(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function channelArg(args: Record<string, unknown>): MessageChannel | undefined {
  const value = textArg(args, "channel");
  return value !== undefined && (MESSAGE_CHANNELS as readonly string[]).includes(value) ? value as MessageChannel : undefined;
}

function detailText(value: unknown): string {
  return value === undefined ? "{}" : JSON.stringify(value);
}

function searchOpportunities(deps: CrmToolDeps, args: Record<string, unknown>): CrmToolResult {
  const clauses: string[] = [];
  const values: Array<string | number> = [];
  const query = textArg(args, "query");
  if (query !== undefined) {
    const like = `%${query}%`;
    clauses.push("(source LIKE ? OR proof_hook LIKE ? OR id LIKE ?)");
    values.push(like, like, like);
  }
  const stage = textArg(args, "stage");
  if (stage !== undefined) {
    if (!(OPPORTUNITY_STAGES as readonly string[]).includes(stage)) return fail(`Unknown stage: ${stage}.`);
    clauses.push("stage = ?");
    values.push(stage);
  }
  const minScore = numberArg(args, "min_icp_score");
  if (minScore !== undefined) {
    clauses.push("icp_score >= ?");
    values.push(minScore);
  }
  const limit = numberArg(args, "limit") ?? 50;
  const offset = numberArg(args, "offset") ?? 0;
  const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  const rows = deps.service.db
    .prepare(`SELECT * FROM opportunities${where} ORDER BY icp_score DESC, updated_at DESC, id ASC LIMIT ? OFFSET ?`)
    .all(...values, limit, offset) as unknown as OpportunityRow[];
  return ok(
    `Found ${rows.length} opportunit${rows.length === 1 ? "y" : "ies"}.`,
    { opportunities: rows, count: rows.length, limit, offset },
  );
}

function getOpportunity(deps: CrmToolDeps, args: Record<string, unknown>): CrmToolResult {
  const opportunityId = textArg(args, "opportunity_id");
  if (opportunityId === undefined) return fail("opportunity_id is required.");
  const { repositories } = deps.service;
  const opportunity = repositories.opportunities.get(opportunityId);
  if (opportunity === null) return fail(`No opportunity with id ${opportunityId}.`);
  const person = opportunity.person_id === null ? null : repositories.people.get(opportunity.person_id);
  const company = opportunity.company_id === null ? null : repositories.companies.get(opportunity.company_id);
  const messages = deps.service.db
    .prepare("SELECT * FROM messages WHERE opportunity_id = ? ORDER BY created_at DESC")
    .all(opportunityId) as unknown as MessageRow[];
  return ok(
    `Opportunity ${opportunity.id} (${opportunity.stage}, ICP ${opportunity.icp_score}) with ${messages.length} message${messages.length === 1 ? "" : "s"}.`,
    { opportunity, person, company, messages },
  );
}

function createDraft(deps: CrmToolDeps, args: Record<string, unknown>): CrmToolResult {
  const opportunityId = textArg(args, "opportunity_id");
  if (opportunityId === undefined) return fail("opportunity_id is required.");
  const body = stringField(args, "body");
  if (body === undefined || body.trim() === "") return fail("body is required and cannot be blank.");
  const channel = channelArg(args);
  if (args.channel !== undefined && channel === undefined) return fail("channel must be EMAIL, LINKEDIN or BOTH.");
  const { repositories } = deps.service;
  const opportunity = repositories.opportunities.get(opportunityId);
  if (opportunity === null) return fail(`No opportunity with id ${opportunityId}.`);
  const message = repositories.messages.create({
    opportunity_id: opportunity.id,
    person_id: opportunity.person_id,
    channel: channel ?? "EMAIL",
    direction: "OUT",
    subject: stringField(args, "subject") ?? "",
    body,
    status: "DRAFT",
  });
  repositories.activities.create({
    entity_type: "message",
    entity_id: message.id,
    type: "draft_created",
    detail: JSON.stringify({ opportunity_id: opportunity.id }),
  });
  return ok(`Created draft ${message.id}. It is not sent.`, { message });
}

function updateDraft(deps: CrmToolDeps, args: Record<string, unknown>): CrmToolResult {
  const messageId = textArg(args, "message_id");
  if (messageId === undefined) return fail("message_id is required.");
  const { repositories } = deps.service;
  const message = repositories.messages.get(messageId);
  if (message === null) return fail(`No message with id ${messageId}.`);
  if (message.status !== "DRAFT") return fail(`Message ${messageId} is ${message.status}; only a DRAFT can be edited.`);
  const patch: Partial<Pick<MessageRow, "subject" | "body" | "channel">> = {};
  const subject = stringField(args, "subject");
  if (subject !== undefined) patch.subject = subject;
  const body = stringField(args, "body");
  if (body !== undefined) {
    if (body.trim() === "") return fail("body cannot be blank.");
    patch.body = body;
  }
  if (args.channel !== undefined) {
    const channel = channelArg(args);
    if (channel === undefined) return fail("channel must be EMAIL, LINKEDIN or BOTH.");
    patch.channel = channel;
  }
  if (Object.keys(patch).length === 0) return fail("Give subject, body or channel to change.");
  const updated = repositories.messages.update(messageId, patch);
  return ok(`Updated draft ${messageId}.`, { message: updated });
}

function requestApproval(deps: CrmToolDeps, args: Record<string, unknown>): CrmToolResult {
  const messageId = textArg(args, "message_id");
  if (messageId === undefined) return fail("message_id is required.");
  const { repositories } = deps.service;
  const message = repositories.messages.get(messageId);
  if (message === null) return fail(`No message with id ${messageId}.`);
  if (message.channel === "LINKEDIN") return fail(LINKEDIN_SEND_DISABLED_MESSAGE);
  if (message.status === "PENDING_HUMAN_APPROVAL") {
    return ok(`Message ${messageId} is already waiting for a person's approval.`, { message });
  }
  if (message.status !== "DRAFT") return fail(`Message ${messageId} is ${message.status}; only a DRAFT can be sent for approval.`);
  const updated = repositories.messages.update(messageId, { status: "PENDING_HUMAN_APPROVAL" });
  repositories.activities.create({
    entity_type: "message",
    entity_id: messageId,
    type: "approval_requested",
    detail: JSON.stringify({ note: textArg(args, "note") ?? "" }),
  });
  return ok(`Message ${messageId} is waiting for a person's approval. It is not approved yet.`, { message: updated });
}

function queueSend(deps: CrmToolDeps, args: Record<string, unknown>): CrmToolResult {
  const messageId = textArg(args, "message_id");
  if (messageId === undefined) return fail("message_id is required.");
  const { repositories, outbox, db } = deps.service;
  const message = repositories.messages.get(messageId);
  if (message === null) return fail(`No message with id ${messageId}.`);
  if (message.channel !== "EMAIL") return fail(LINKEDIN_SEND_DISABLED_MESSAGE);
  if (message.direction !== "OUT") return fail(`Message ${messageId} is not an outgoing message.`);
  if (message.status !== "APPROVED") {
    return fail(`Message ${messageId} is ${message.status}; only an APPROVED message can be queued. Get a person's approval first.`);
  }
  const existing = outbox.get(messageId);
  if (existing !== null) {
    return ok(`Message ${messageId} is already in the outbox (${existing.state}).`, {
      message_id: messageId,
      state: existing.state,
      already_queued: true,
    });
  }
  const at = (deps.now ?? (() => new Date()))().toISOString();
  const provider = resolveEmailSendProvider(repositories.connections.get("mail"));
  const inserted = db
    .prepare(
      `INSERT OR IGNORE INTO outbox
         (message_id, state, idempotency_key, provider, next_attempt_at, created_at, updated_at)
       VALUES (?, 'QUEUED', ?, ?, NULL, ?, ?)`,
    )
    .run(messageId, `crm-tool:${messageId}`, provider, at, at);
  const record = outbox.get(messageId);
  const state = record?.state ?? "QUEUED";
  repositories.activities.create({
    entity_type: "message",
    entity_id: messageId,
    type: "queued",
    detail: JSON.stringify({ provider, inserted: inserted.changes > 0 }),
  });
  return ok(`Queued message ${messageId} for sending (state ${state}). The outbox worker sends it; this tool never sends.`, {
    message_id: messageId,
    state,
    provider,
    already_queued: inserted.changes === 0,
  });
}

function logActivity(deps: CrmToolDeps, args: Record<string, unknown>): CrmToolResult {
  const entityType = textArg(args, "entity_type");
  if (entityType === undefined) return fail("entity_type is required.");
  const type = textArg(args, "type");
  if (type === undefined) return fail("type is required.");
  const activity = deps.service.repositories.activities.create({
    entity_type: entityType,
    entity_id: textArg(args, "entity_id") ?? "",
    type,
    detail: detailText(args.detail),
  });
  return ok(`Logged activity ${activity.id}.`, { activity });
}

function checkCaps(deps: CrmToolDeps): CrmToolResult {
  const now = (deps.now ?? (() => new Date()))();
  const { repositories, db } = deps.service;
  const config = readCapsConfig(repositories.settings);
  const workdayOpen = config.workday === null ? true : isWorkdayOpen(config.workday, now);
  const outbox = Object.fromEntries(
    (db.prepare("SELECT state, COUNT(*) AS count FROM outbox GROUP BY state").all() as unknown as Array<{ state: string; count: number }>)
      .map((row) => [row.state, Number(row.count)]),
  );
  const messages = Object.fromEntries(
    (db.prepare("SELECT status, COUNT(*) AS count FROM messages GROUP BY status").all() as unknown as Array<{ status: string; count: number }>)
      .map((row) => [row.status, Number(row.count)]),
  );
  const linkedinGuard = getLinkedInGuardStatus(db, now);
  return ok(
    `Sending caps (email): ${config.dailyCap === 0 ? "no daily cap" : `${config.dailyCap} a day`}, drip ${config.dripMinMinutes}-${config.dripMaxMinutes} min, ${config.workday === null ? "any hour" : workdayOpen ? "workday open" : "workday closed"} (${config.timezone}). LinkedIn reads (read-only): ${linkedinGuard.usedToday}/${linkedinGuard.dailyCap} today (${linkedinGuard.cachedToday} cached)${linkedinGuard.paused ? " [PAUSED]" : ""}.`,
    { config, workday_open: workdayOpen, now: now.toISOString(), outbox, messages, linkedin_guard: linkedinGuard },
  );
}

const HTTPS_SCHEME = "https:" + "//";

function trimmed(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (typeof value !== "string") return undefined;
  const clean = value.trim();
  return clean === "" ? undefined : clean;
}

function normalizeDomainKey(raw: string): string {
  const clean = raw.trim().toLowerCase().replace(/^https?:\/\//u, "").replace(/^www\./u, "");
  return clean.split(/[/?#]/u)[0] ?? "";
}

function normalizeLinkedInKey(raw: string): string {
  const clean = raw.trim();
  if (!clean) return "";
  try {
    const withScheme = /^https?:\/\//iu.test(clean) ? clean : `${HTTPS_SCHEME}${clean}`;
    const parsed = new URL(withScheme);
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, "");
    const path = parsed.pathname.toLowerCase().replace(/\/+$/u, "");
    return `${host}${path}`;
  } catch {
    return clean.toLowerCase().replace(/\/+$/u, "");
  }
}

function saveLead(deps: CrmToolDeps, args: Record<string, unknown>): CrmToolResult {
  const fullName = trimmed(args, "full_name");
  if (fullName === undefined) return fail("full_name is required.");
  const { repositories } = deps.service;

  const companyName = trimmed(args, "company_name");
  const companyDomain = trimmed(args, "company_domain");
  const companyLinkedin = trimmed(args, "company_linkedin_url");
  const companySize = trimmed(args, "company_size");
  const companySummary = trimmed(args, "company_summary");

  let company: CompanyRow | null = null;
  let companyCreated = false;
  if (companyName || companyDomain || companyLinkedin) {
    const domainKey = companyDomain ? normalizeDomainKey(companyDomain) : "";
    const liKey = companyLinkedin ? normalizeLinkedInKey(companyLinkedin) : "";
    const nameKey = companyName ? companyName.toLowerCase() : "";
    const existing = repositories.companies.list().find((row) =>
      (domainKey !== "" && row.domain !== "" && normalizeDomainKey(row.domain) === domainKey)
      || (liKey !== "" && row.linkedin_url !== "" && normalizeLinkedInKey(row.linkedin_url) === liKey)
      || (nameKey !== "" && row.name.trim().toLowerCase() === nameKey),
    ) ?? null;
    if (existing) {
      const patch: Partial<CompanyRow> = {};
      if (companyName) patch.name = companyName;
      if (companyDomain) patch.domain = companyDomain;
      if (companyLinkedin) patch.linkedin_url = companyLinkedin;
      if (companySize) patch.size = companySize;
      if (companySummary) patch.summary = companySummary;
      company = Object.keys(patch).length > 0 ? repositories.companies.update(existing.id, patch) ?? existing : existing;
    } else {
      company = repositories.companies.create({
        name: companyName ?? domainKey,
        domain: companyDomain ?? "",
        linkedin_url: companyLinkedin ?? "",
        size: companySize ?? "",
        summary: companySummary ?? "",
      });
      companyCreated = true;
    }
  }

  const title = trimmed(args, "title");
  const email = trimmed(args, "email");
  const emailStatusRaw = trimmed(args, "email_status");
  const emailStatus = emailStatusRaw && (EMAIL_STATUSES as readonly string[]).includes(emailStatusRaw)
    ? emailStatusRaw as EmailStatus
    : undefined;
  const linkedinUrl = trimmed(args, "linkedin_url");
  const location = trimmed(args, "location");
  const connectionNote = trimmed(args, "connection_note");
  const followupDm = trimmed(args, "followup_dm");

  const personLiKey = linkedinUrl ? normalizeLinkedInKey(linkedinUrl) : "";
  const personEmailKey = email ? email.toLowerCase() : "";
  const existingPerson = repositories.people.list().find((row) =>
    (personLiKey !== "" && row.linkedin_url !== "" && normalizeLinkedInKey(row.linkedin_url) === personLiKey)
    || (personEmailKey !== "" && row.email !== "" && row.email.trim().toLowerCase() === personEmailKey),
  ) ?? null;

  let person: PersonRow;
  let personCreated = false;
  if (existingPerson) {
    const patch: Partial<PersonRow> = { full_name: fullName };
    if (company) patch.company_id = company.id;
    if (title) patch.title = title;
    if (email) patch.email = email;
    if (emailStatus) patch.email_status = emailStatus;
    if (linkedinUrl) patch.linkedin_url = linkedinUrl;
    if (location) patch.location = location;
    if (connectionNote) patch.connection_note = connectionNote;
    if (followupDm) patch.followup_dm = followupDm;
    person = repositories.people.update(existingPerson.id, patch) ?? existingPerson;
  } else {
    person = repositories.people.create({
      full_name: fullName,
      company_id: company?.id ?? null,
      title: title ?? "",
      email: email ?? "",
      email_status: emailStatus ?? "UNVERIFIED",
      linkedin_url: linkedinUrl ?? "",
      location: location ?? "",
      connection_note: connectionNote ?? "",
      followup_dm: followupDm ?? "",
    });
    personCreated = true;
  }

  let opportunity: OpportunityRow | null = null;
  let opportunityCreated = false;
  if (args.create_opportunity !== false) {
    const whyNow = trimmed(args, "why_now");
    const source = trimmed(args, "source");
    const stageRaw = trimmed(args, "stage");
    const stage = stageRaw && (OPPORTUNITY_STAGES as readonly string[]).includes(stageRaw)
      ? stageRaw as OpportunityStage
      : undefined;
    const icpScore = numberArg(args, "icp_score");
    const existingOpp = repositories.opportunities.list().find((row) => row.person_id === person.id) ?? null;
    if (existingOpp) {
      const patch: Partial<OpportunityRow> = {};
      if (company) patch.company_id = company.id;
      if (whyNow) patch.proof_hook = whyNow;
      if (source) patch.source = source;
      if (stage) patch.stage = stage;
      if (icpScore !== undefined) patch.icp_score = Math.max(0, Math.min(100, Math.round(icpScore)));
      opportunity = Object.keys(patch).length > 0 ? repositories.opportunities.update(existingOpp.id, patch) ?? existingOpp : existingOpp;
    } else {
      opportunity = repositories.opportunities.create({
        person_id: person.id,
        company_id: company?.id ?? person.company_id,
        stage: stage ?? (emailStatus === "VERIFIED" ? "VERIFIED" : "SIGNAL"),
        icp_score: icpScore !== undefined ? Math.max(0, Math.min(100, Math.round(icpScore))) : 0,
        source: source ?? "research",
        proof_hook: whyNow ?? "",
      });
      opportunityCreated = true;
    }
  }

  repositories.activities.create({
    entity_type: opportunity ? "opportunity" : "person",
    entity_id: opportunity ? opportunity.id : person.id,
    type: "lead_saved",
    detail: JSON.stringify({
      person_id: person.id,
      company_id: company?.id ?? null,
      opportunity_id: opportunity?.id ?? null,
      person_created: personCreated,
      company_created: companyCreated,
      opportunity_created: opportunityCreated,
    }),
  });

  const actionLabel = personCreated ? "Saved new lead" : "Updated lead";
  const orgSuffix = company ? ` at ${company.name}` : "";
  return ok(`${actionLabel} ${person.full_name}${orgSuffix}.`, {
    company,
    person,
    opportunity,
    created: { company: companyCreated, person: personCreated, opportunity: opportunityCreated },
  });
}

function callTool(deps: CrmToolDeps, name: string, args: Record<string, unknown>): CrmToolResult {
  switch (name) {
    case "orin_save_lead": return saveLead(deps, args);
    case "orin_search_opportunities": return searchOpportunities(deps, args);
    case "orin_get_opportunity": return getOpportunity(deps, args);
    case "orin_create_draft": return createDraft(deps, args);
    case "orin_update_draft": return updateDraft(deps, args);
    case "orin_request_approval": return requestApproval(deps, args);
    case "orin_queue_send": return queueSend(deps, args);
    case "orin_log_activity": return logActivity(deps, args);
    case "orin_check_caps": return checkCaps(deps);
    default: return fail(`Unknown CRM tool: ${name}.`);
  }
}

export function runCrmTool(name: string, args: Record<string, unknown>, deps: CrmToolDeps): CrmToolResult {
  const problem = crmToolCallProblem(name, args);
  if (problem !== null) return fail(problem);
  deps.assertActive?.();
  const result = callTool(deps, name, args);
  deps.assertActive?.();
  return result;
}

export interface CrmToolsList {
  readonly tools: readonly CrmToolDefinition[];
  readonly instructions: string;
}

export interface CrmMcpToolResult {
  readonly content: ReadonlyArray<{ readonly type: "text"; readonly text: string }>;
  readonly structuredContent?: Record<string, unknown>;
  readonly isError?: boolean;
}

export function crmToolsList(): CrmToolsList {
  return { tools: CRM_TOOL_DEFINITIONS, instructions: CRM_INSTRUCTIONS };
}

/** The JSON-RPC entry the agents proxy reaches: tools/list and tools/call. */
export async function crmRpc(request: unknown, deps: CrmToolDeps): Promise<CrmToolsList | CrmMcpToolResult> {
  const message = request !== null && typeof request === "object" ? request as { method?: unknown; params?: unknown } : {};
  if (message.method === "tools/list") {
    deps.assertActive?.();
    return crmToolsList();
  }
  if (message.method !== "tools/call") throw Object.assign(new Error("unsupported CRM method"), { status: 400 });
  const params = message.params !== null && typeof message.params === "object" && !Array.isArray(message.params)
    ? message.params as { name?: unknown; arguments?: unknown }
    : {};
  const args = params.arguments ?? {};
  const problem = crmToolCallProblem(params.name, args);
  if (problem !== null) return { content: [{ type: "text", text: problem }], isError: true };
  deps.assertActive?.();
  const result = runCrmTool(params.name as string, args as Record<string, unknown>, deps);
  deps.assertActive?.();
  return {
    content: [{ type: "text", text: result.text }],
    ...(result.structured === undefined ? {} : { structuredContent: result.structured }),
    ...(result.isError === true ? { isError: true } : {}),
  };
}
