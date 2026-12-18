// Renderer-facing DTO types for the ORIN CRM.
//
// Mirrors the API payloads served by the CRM routes, which in turn mirror
// server/crm/types.ts and server/crm/schema.sql. Fields keep the database's
// snake_case names so a response can be used as-is; JSON columns (tags,
// slop_flags, detail, meta) arrive as JSON strings.
//
// Kept in sync by hand until a shared package exists. Do not import server code
// from the renderer.

/** ISO-8601 UTC timestamp, e.g. `2026-12-12T09:30:00.000Z`. */
export type IsoTimestamp = string;

/** SQLite stores booleans as 0/1. */
export type DoneFlag = 0 | 1;

// Enum unions (runtime arrays included for selects and kanban columns). -------

export const OPPORTUNITY_STAGES = [
  "SIGNAL",
  "ENRICHED",
  "VERIFIED",
  "DRAFT_READY",
  "APPROVED",
  "SENT",
  "REPLIED",
  "BOUNCED",
  "ARCHIVED",
] as const;
export type OpportunityStage = (typeof OPPORTUNITY_STAGES)[number];

export const MESSAGE_STATUSES = [
  "DRAFT",
  "PENDING_HUMAN_APPROVAL",
  "APPROVED",
  "SENDING",
  "SENT",
  "REPLIED",
  "BOUNCED",
  "FAILED",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const MESSAGE_CHANNELS = ["EMAIL", "LINKEDIN", "BOTH"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export const MESSAGE_DIRECTIONS = ["OUT", "IN"] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

export const EMAIL_STATUSES = [
  "UNVERIFIED",
  "VERIFIED",
  "MX_SYNTAX_ONLY",
  "INVALID_SYNTAX",
  "DISPOSABLE",
  "NO_MX_RECORD",
  "UNDELIVERABLE",
] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export const CAMPAIGN_STATUSES = ["DRAFT", "ACTIVE", "PAUSED"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CONNECTION_STATUSES = ["connected", "disconnected", "error"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

// DTOs -----------------------------------------------------------------------

export interface CompanyDto {
  id: string;
  name: string;
  domain: string;
  linkedin_url: string;
  size: string;
  summary: string;
  tags: string;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

export interface PersonDto {
  id: string;
  company_id: string | null;
  full_name: string;
  title: string;
  email: string;
  email_status: EmailStatus;
  linkedin_url: string;
  connection_note: string;
  followup_dm: string;
  linkedin_opened_at: IsoTimestamp | null;
  location: string;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

export interface OpportunityDto {
  id: string;
  person_id: string | null;
  company_id: string | null;
  stage: OpportunityStage;
  icp_score: number;
  value: string;
  source: string;
  proof_hook: string;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

export interface MessageDto {
  id: string;
  opportunity_id: string | null;
  campaign_id: string | null;
  person_id: string | null;
  channel: MessageChannel;
  direction: MessageDirection;
  subject: string;
  body: string;
  human_score: number;
  slop_flags: string;
  status: MessageStatus;
  sent_at: IsoTimestamp | null;
  created_at: IsoTimestamp;
}

export interface ActivityDto {
  id: number;
  entity_type: string;
  entity_id: string;
  type: string;
  detail: string;
  created_at: IsoTimestamp;
}

export interface CampaignDto {
  id: string;
  name: string;
  status: CampaignStatus;
  drip_min: number;
  drip_max: number;
  daily_cap: number;
  created_at: IsoTimestamp;
}

export interface TaskDto {
  id: string;
  title: string;
  due_at: IsoTimestamp | null;
  done: DoneFlag;
  opportunity_id: string | null;
  created_at: IsoTimestamp;
}

export interface ConnectionDto {
  id: string;
  provider: string;
  account: string;
  status: ConnectionStatus;
  meta: string;
  updated_at: IsoTimestamp;
}

export const CONNECTION_KINDS = ["mail", "linkedin"] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export const CONNECTION_NEEDS = ["smtp", "oauth", "linkedin-mcp"] as const;
export type ConnectionNeed = (typeof CONNECTION_NEEDS)[number] | null;

/** One connection as `GET /api/crm/connections` serves it. */
export interface ConnectionView {
  kind: ConnectionKind;
  provider: string;
  account: string;
  status: ConnectionStatus;
  configured: boolean;
  needs: ConnectionNeed;
  meta: Record<string, unknown>;
  updated_at: IsoTimestamp | null;
}

/** The answer to connect, disconnect and test: what is true now, never a pretended success. */
export interface ConnectResult {
  ok: boolean;
  status: ConnectionStatus;
  needs: ConnectionNeed;
  reason?: string;
  pending?: boolean;
}

export const MAIL_OAUTH_TOOLKITS = ["gmail", "outlook"] as const;
export type MailOAuthToolkit = (typeof MAIL_OAUTH_TOOLKITS)[number];

export type MailOAuthState = "connected" | "pending" | "disconnected";

/** The honest refusal of a mail OAuth request: the service is missing, never a pretended success. */
export interface MailOAuthFailure {
  ok: false;
  needs: "oauth";
  reason: string;
}

export interface MailOAuthStart {
  ok: true;
  toolkit: MailOAuthToolkit;
  url: string;
}

export type MailOAuthStartResult = MailOAuthStart | MailOAuthFailure;

/** What `GET /api/crm/connections/mail/oauth/status` serves while polling. */
export interface MailOAuthStatusView {
  ok: true;
  toolkit: MailOAuthToolkit;
  state: MailOAuthState;
  status: string;
  account: string;
  needs: ConnectionNeed;
}

export type MailOAuthStatusResult = MailOAuthStatusView | MailOAuthFailure;

export type LinkedInCapZone = "green" | "amber" | "red";

export interface LinkedInGuardStatus {
  readOnly: true;
  dailyCap: number;
  minCap: number;
  maxCap: number;
  defaultCap: number;
  zone: LinkedInCapZone;
  dayKey: string;
  timezone: string;
  usedToday: number;
  cachedToday: number;
  remainingToday: number;
  paused: boolean;
  pauseReason: string;
  pausedAt: IsoTimestamp | null;
  lastLiveAt: number;
  cacheTtlDays: number;
  pacingSeconds: readonly [number, number];
  connected?: boolean;
}

export interface SettingDto {
  key: string;
  value: string;
  updated_at: IsoTimestamp;
}

// Request payloads -----------------------------------------------------------

export type CompanyCreate = Partial<Omit<CompanyDto, "id" | "created_at" | "updated_at">> &
  Pick<CompanyDto, "name">;
export type CompanyUpdate = Partial<Omit<CompanyDto, "id" | "created_at" | "updated_at">>;

export type PersonCreate = Partial<Omit<PersonDto, "id" | "created_at" | "updated_at">> &
  Pick<PersonDto, "full_name">;
export type PersonUpdate = Partial<Omit<PersonDto, "id" | "created_at" | "updated_at">>;

export type OpportunityCreate = Partial<
  Omit<OpportunityDto, "id" | "created_at" | "updated_at">
>;
export type OpportunityUpdate = Partial<
  Omit<OpportunityDto, "id" | "created_at" | "updated_at">
>;

export type MessageCreate = Partial<Omit<MessageDto, "id" | "created_at">>;
export type MessageUpdate = Partial<Omit<MessageDto, "id" | "created_at">>;

export type ActivityCreate = Partial<Omit<ActivityDto, "id" | "created_at">> &
  Pick<ActivityDto, "entity_type" | "type">;
export type ActivityUpdate = Partial<Omit<ActivityDto, "id" | "created_at">>;

export type CampaignCreate = Partial<Omit<CampaignDto, "id" | "created_at">> &
  Pick<CampaignDto, "name">;
export type CampaignUpdate = Partial<Omit<CampaignDto, "id" | "created_at">>;

export type TaskCreate = Partial<Omit<TaskDto, "id" | "created_at">> &
  Pick<TaskDto, "title">;
export type TaskUpdate = Partial<Omit<TaskDto, "id" | "created_at">>;

export type ConnectionCreate = Partial<Omit<ConnectionDto, "updated_at">> &
  Pick<ConnectionDto, "id" | "provider">;
export type ConnectionUpdate = Partial<Omit<ConnectionDto, "id" | "updated_at">>;

/** A page of rows as the list endpoints will return them. */
export interface ListResponse<T> {
  items: T[];
  total: number;
}
