// Row types and enum unions for the ORIN CRM, mirroring schema.sql.
//
// Enum values are `as const` arrays rather than TS enums because the server
// build runs with erasableSyntaxOnly. JSON columns are typed `string`: the
// database stores JSON text and callers parse it.

/** ISO-8601 UTC timestamp, e.g. `2026-12-12T09:30:00.000Z`. */
export type IsoTimestamp = string;

/** SQLite has no boolean type; tasks store 0/1. */
export type DoneFlag = 0 | 1;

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

export interface CompanyRow {
  id: string;
  name: string;
  domain: string;
  linkedin_url: string;
  size: string;
  summary: string;
  /** JSON array of strings. */
  tags: string;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

export interface PersonRow {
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

export interface OpportunityRow {
  id: string;
  person_id: string | null;
  company_id: string | null;
  stage: OpportunityStage;
  icp_score: number;
  /** Free-form deal range, e.g. `$10k-$25k`. */
  value: string;
  /** Signal source, e.g. `linkedin`, `funding-round`. */
  source: string;
  /** Buying evidence captured from the signal. */
  proof_hook: string;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

export interface MessageRow {
  id: string;
  opportunity_id: string | null;
  campaign_id: string | null;
  person_id: string | null;
  channel: MessageChannel;
  direction: MessageDirection;
  subject: string;
  body: string;
  human_score: number;
  /** JSON array of slop flags. */
  slop_flags: string;
  status: MessageStatus;
  sent_at: IsoTimestamp | null;
  created_at: IsoTimestamp;
}

export interface ActivityRow {
  id: number;
  entity_type: string;
  entity_id: string;
  type: string;
  /** JSON object with event-specific detail. */
  detail: string;
  created_at: IsoTimestamp;
}

export interface CampaignRow {
  id: string;
  name: string;
  status: CampaignStatus;
  /** Minimum gap between sends, in minutes. */
  drip_min: number;
  /** Maximum gap between sends, in minutes. */
  drip_max: number;
  daily_cap: number;
  created_at: IsoTimestamp;
}

export interface TaskRow {
  id: string;
  title: string;
  due_at: IsoTimestamp | null;
  done: DoneFlag;
  opportunity_id: string | null;
  created_at: IsoTimestamp;
}

export interface ConnectionRow {
  /** `mail` or `linkedin`. */
  id: string;
  provider: string;
  /** Email address or account label. */
  account: string;
  status: ConnectionStatus;
  /** JSON object with provider-specific auth state. */
  meta: string;
  updated_at: IsoTimestamp;
}

export interface SettingRow {
  key: string;
  value: string;
  updated_at: IsoTimestamp;
}

/** A named list filter. `object` names the CRM collection and `query` is JSON text. */
export interface SavedViewRow {
  id: string;
  object: string;
  name: string;
  query: string;
  pinned: DoneFlag;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

export interface CrmRowMap {
  companies: CompanyRow;
  people: PersonRow;
  opportunities: OpportunityRow;
  messages: MessageRow;
  activities: ActivityRow;
  campaigns: CampaignRow;
  tasks: TaskRow;
  connections: ConnectionRow;
  settings: SettingRow;
}

export type CrmTable = keyof CrmRowMap;
