import { serverFetch } from "../../lib/relay-server";
import type {
  ActivityCreate,
  ActivityDto,
  ActivityUpdate,
  CampaignCreate,
  CampaignDto,
  CampaignUpdate,
  CompanyCreate,
  CompanyDto,
  CompanyUpdate,
  ConnectionCreate,
  ConnectionDto,
  ConnectionUpdate,
  ConnectResult,
  ConnectionKind,
  ConnectionView,
  IsoTimestamp,
  LinkedInGuardStatus,
  MailOAuthStartResult,
  MailOAuthStatusResult,
  MessageCreate,
  MessageDto,
  MessageUpdate,
  OpportunityCreate,
  OpportunityDto,
  OpportunityUpdate,
  PersonCreate,
  PersonDto,
  PersonUpdate,
  SettingDto,
  TaskCreate,
  TaskDto,
  TaskUpdate,
} from "../types";
import type { CrmImportRequest, ImportReport } from "../lib/csv";

const BASE = "/api/crm";

/** The entity collections the CRM routes expose. */
export const CRM_OBJECTS = [
  "companies",
  "people",
  "opportunities",
  "messages",
  "activities",
  "campaigns",
  "tasks",
  "connections",
] as const;

export type CrmObject = (typeof CRM_OBJECTS)[number];
export type CrmExportObject = CrmObject | "leads";

const CRM_OBJECT_SET: ReadonlySet<string> = new Set(CRM_OBJECTS);

export function isCrmObject(value: string): value is CrmObject {
  return CRM_OBJECT_SET.has(value);
}

/** Row type per entity, matching the API payloads in `../types`. */
export interface CrmObjectMap {
  companies: CompanyDto;
  people: PersonDto;
  opportunities: OpportunityDto;
  messages: MessageDto;
  activities: ActivityDto;
  campaigns: CampaignDto;
  tasks: TaskDto;
  connections: ConnectionDto;
}

export interface CrmCreateMap {
  companies: CompanyCreate;
  people: PersonCreate;
  opportunities: OpportunityCreate;
  messages: MessageCreate;
  activities: ActivityCreate;
  campaigns: CampaignCreate;
  tasks: TaskCreate;
  connections: ConnectionCreate;
}

export interface CrmUpdateMap {
  companies: CompanyUpdate;
  people: PersonUpdate;
  opportunities: OpportunityUpdate;
  messages: MessageUpdate;
  activities: ActivityUpdate;
  campaigns: CampaignUpdate;
  tasks: TaskUpdate;
  connections: ConnectionUpdate;
}

export type CrmRow<K extends CrmObject> = CrmObjectMap[K];
export type CrmId<K extends CrmObject> = CrmRow<K>["id"];

/** A named list filter as `/api/crm/saved-views` serves it. `query` is JSON text. */
export interface SavedViewDto {
  id: string;
  object: CrmObject;
  name: string;
  query: string;
  pinned: boolean;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

export interface SavedViewCreate {
  object: CrmObject;
  name: string;
  query: string;
  pinned?: boolean;
}

export interface SavedViewUpdate {
  object?: CrmObject;
  name?: string;
  query?: string;
  pinned?: boolean;
}

/** A failed CRM request, already carrying the server's message. */
export class CrmApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CrmApiError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === "AbortError";
}

/** Normalizes anything a request can reject with into a `CrmApiError`. */
export function crmApiError(cause: unknown): CrmApiError {
  if (cause instanceof CrmApiError) return cause;
  if (cause instanceof Error) return new CrmApiError(cause.message, 0);
  return new CrmApiError("Request failed", 0);
}

async function errorFromResponse(response: Response): Promise<CrmApiError> {
  const fallback = `${response.status} ${response.statusText}`.trim() || `HTTP ${response.status}`;
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.error === "string" && body.error.length > 0) {
      return new CrmApiError(body.error, response.status);
    }
  } catch {
    // Not every error response carries a JSON body.
  }
  return new CrmApiError(fallback, response.status);
}

export type ServerFetch = (path: string, init?: RequestInit) => Promise<Response>;

function headersFor(method: string): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (method !== "GET") headers["content-type"] = "application/json";
  return headers;
}

async function requestJson<T>(
  fetchImpl: ServerFetch,
  path: string,
  method: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const init: RequestInit = { method, headers: headersFor(method), signal };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await fetchImpl(path, init);
  if (!response.ok) throw await errorFromResponse(response);
  const payload: unknown = await response.json();
  return payload as T;
}

function collectionPath(object: CrmObject): string {
  return `${BASE}/${object}`;
}

function connectionPath(kind: ConnectionKind, action?: ConnectionAction): string {
  const base = `${BASE}/connections/${encodeURIComponent(kind)}`;
  return action === undefined ? base : `${base}/${action}`;
}

function recordPath(object: CrmObject, id: string | number): string {
  return `${collectionPath(object)}/${encodeURIComponent(String(id))}`;
}

export interface CrmListQuery {
  limit?: number;
  offset?: number;
}

export interface CrmListOptions extends CrmListQuery {
  signal?: AbortSignal;
}

export interface CrmRequestOptions {
  signal?: AbortSignal;
}

function listPath(object: CrmObject, query: CrmListQuery): string {
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const search = params.toString();
  return search.length > 0 ? `${collectionPath(object)}?${search}` : collectionPath(object);
}

export interface CrmSettingsApi {
  list(options?: CrmRequestOptions): Promise<SettingDto[]>;
  get(key: string, options?: CrmRequestOptions): Promise<SettingDto>;
  set(key: string, value: string, options?: CrmRequestOptions): Promise<SettingDto>;
  remove(key: string, options?: CrmRequestOptions): Promise<void>;
}

export const CONNECTION_ACTIONS = ["connect", "disconnect", "test"] as const;
export type ConnectionAction = (typeof CONNECTION_ACTIONS)[number];

/** The mail and LinkedIn connections, the three things a person can do to one, and mail OAuth. */
export interface CrmConnectionsApi {
  list(options?: CrmRequestOptions): Promise<ConnectionView[]>;
  connect(kind: ConnectionKind): Promise<ConnectResult>;
  disconnect(kind: ConnectionKind): Promise<ConnectResult>;
  test(kind: ConnectionKind): Promise<ConnectResult>;
  mailOAuthStart(): Promise<MailOAuthStartResult>;
  mailOAuthStatus(): Promise<MailOAuthStatusResult>;
}

export interface CrmSavedViewsApi {
  list(object?: CrmObject, options?: CrmRequestOptions): Promise<SavedViewDto[]>;
  get(id: string, options?: CrmRequestOptions): Promise<SavedViewDto>;
  create(input: SavedViewCreate): Promise<SavedViewDto>;
  update(id: string, patch: SavedViewUpdate): Promise<SavedViewDto>;
  remove(id: string): Promise<void>;
}

export const CRM_ENROLLMENT_STATUSES = ["ACTIVE", "PAUSED", "COMPLETED", "STOPPED"] as const;
export type CrmEnrollmentStatus = (typeof CRM_ENROLLMENT_STATUSES)[number];

export const CRM_ENROLLMENT_PAUSED_BY = ["CAMPAIGN", "REPLY", "BOUNCE"] as const;
export type CrmEnrollmentPausedBy = (typeof CRM_ENROLLMENT_PAUSED_BY)[number];

/** One opportunity's place in a campaign sequence, as the enroll route serves it. */
export interface CrmCampaignEnrollment {
  id: string;
  campaign_id: string;
  opportunity_id: string;
  status: CrmEnrollmentStatus;
  paused_by: CrmEnrollmentPausedBy | null;
  step_index: number;
  steps: string;
  pending_message_id: string | null;
  next_step_at: IsoTimestamp | null;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

/** How many opportunities a campaign has enrolled, split by enrollment status. */
export interface CrmCampaignEnrollmentCounts {
  total: number;
  byStatus: Partial<Record<CrmEnrollmentStatus, number>>;
  opportunityIds: string[];
}

/** The campaign sequence controls: enroll one opportunity, pause or resume the campaign. */
export interface CrmCampaignsApi {
  enroll(campaignId: string, opportunityId: string): Promise<CrmCampaignEnrollment>;
  enrollments(
    campaignId: string,
    options?: CrmRequestOptions,
  ): Promise<CrmCampaignEnrollmentCounts>;
  pause(campaignId: string): Promise<CampaignDto>;
  resume(campaignId: string): Promise<CampaignDto>;
}

export interface CrmLinkedInGuardApi {
  get(options?: CrmRequestOptions): Promise<LinkedInGuardStatus>;
  setCap(dailyCap: number): Promise<LinkedInGuardStatus>;
  resume(): Promise<LinkedInGuardStatus>;
}

export interface CrmClient {
  list<K extends CrmObject>(object: K, options?: CrmListOptions): Promise<CrmRow<K>[]>;
  get<K extends CrmObject>(
    object: K,
    id: CrmId<K>,
    options?: CrmRequestOptions,
  ): Promise<CrmRow<K>>;
  create<K extends CrmObject>(object: K, input: CrmCreateMap[K]): Promise<CrmRow<K>>;
  update<K extends CrmObject>(object: K, id: CrmId<K>, patch: CrmUpdateMap[K]): Promise<CrmRow<K>>;
  remove<K extends CrmObject>(object: K, id: CrmId<K>): Promise<void>;
  importCsv(request: CrmImportRequest): Promise<ImportReport>;
  exportCsv(object: CrmExportObject, options?: CrmRequestOptions): Promise<string>;
  exportTsv(object: CrmExportObject, options?: CrmRequestOptions): Promise<string>;
  settings: CrmSettingsApi;
  connections: CrmConnectionsApi;
  savedViews: CrmSavedViewsApi;
  campaigns: CrmCampaignsApi;
  linkedinGuard: CrmLinkedInGuardApi;
}

export const CRM_OUTBOX_STATES = ["QUEUED", "SENDING", "UNKNOWN", "SENT", "FAILED"] as const;
export type CrmOutboxState = (typeof CRM_OUTBOX_STATES)[number];

/** A message's send record, as `/api/crm/outbox/:id` serves it. */
export interface CrmOutboxRecord {
  message_id: string;
  state: CrmOutboxState;
  claim_token: string | null;
  claimed_at: IsoTimestamp | null;
  heartbeat_at: IsoTimestamp | null;
  attempts: number;
  idempotency_key: string;
  provider: string;
  provider_msg_id: string | null;
  sent_folder_uid: string | null;
  last_error: string | null;
  outcome_known: 0 | 1;
  next_attempt_at: IsoTimestamp | null;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

/** The provider's verdict on an UNKNOWN send, as `/api/crm/outbox/:id/reconcile` reads it. */
export type CrmReconcileResolution =
  | { state: "SENT"; providerMsgId: string; sentFolderUid?: string | null }
  | { state: "FAILED"; error: string; nextAttemptAt?: IsoTimestamp | null };

/** The answer to `POST /api/crm/messages/:id/request-approval`. */
export interface CrmApprovalRequest {
  requestId: string;
  created: boolean;
  message: MessageDto;
}

/** The message's review state, as `GET /api/crm/messages/:id/approval` serves it. */
export interface CrmApprovalStatus {
  messageId: string;
  status: MessageDto["status"];
  waiting: boolean;
  requestId: string | null;
}

/** The desktop bridge in `src/types/ogb.d.ts`: main turns each request into a route on this computer's server. */
export interface CrmBridge {
  list<K extends CrmObject>(request: { object: K; limit?: number; offset?: number }): Promise<CrmRow<K>[]>;
  get<K extends CrmObject>(request: { object: K; id: CrmId<K> }): Promise<CrmRow<K>>;
  create<K extends CrmObject>(request: { object: K; input: CrmCreateMap[K] }): Promise<CrmRow<K>>;
  update<K extends CrmObject>(
    request: { object: K; id: CrmId<K>; patch: CrmUpdateMap[K] },
  ): Promise<CrmRow<K>>;
  remove<K extends CrmObject>(request: { object: K; id: CrmId<K> }): Promise<void>;
  settingsGet(request: { key: string }): Promise<SettingDto>;
  settingsSet(request: { key: string; value: string }): Promise<SettingDto>;
  outbox(request: { id: string }): Promise<CrmOutboxRecord>;
  approve(request: { id: string }): Promise<MessageDto>;
  deny(request: { id: string }): Promise<MessageDto>;
  send(request: { id: string }): Promise<{ state: CrmOutboxState }>;
  retry(request: { id: string }): Promise<{ state: CrmOutboxState }>;
}

function desktopBridge(): CrmBridge | undefined {
  return typeof window === "undefined" ? undefined : window.ogb?.crm;
}

async function bridgeCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (cause) {
    throw crmApiError(cause);
  }
}

export function createCrmClient(fetchImpl: ServerFetch = serverFetch): CrmClient {
  const settingsPath = `${BASE}/settings`;
  const savedViewsPath = `${BASE}/saved-views`;
  const savedViewPath = (id: string): string => `${savedViewsPath}/${encodeURIComponent(id)}`;
  const bridge = desktopBridge();
  return {
    async list<K extends CrmObject>(
      object: K,
      options: CrmListOptions = {},
    ): Promise<CrmRow<K>[]> {
      const { signal, ...query } = options;
      if (bridge) return bridgeCall(() => bridge.list({ object, ...query }));
      return requestJson<CrmRow<K>[]>(fetchImpl, listPath(object, query), "GET", undefined, signal);
    },
    async get<K extends CrmObject>(
      object: K,
      id: CrmId<K>,
      options: CrmRequestOptions = {},
    ): Promise<CrmRow<K>> {
      if (bridge) return bridgeCall(() => bridge.get({ object, id }));
      return requestJson<CrmRow<K>>(fetchImpl, recordPath(object, id), "GET", undefined, options.signal);
    },
    async create<K extends CrmObject>(object: K, input: CrmCreateMap[K]): Promise<CrmRow<K>> {
      if (bridge) return bridgeCall(() => bridge.create({ object, input }));
      return requestJson<CrmRow<K>>(fetchImpl, collectionPath(object), "POST", input);
    },
    async update<K extends CrmObject>(
      object: K,
      id: CrmId<K>,
      patch: CrmUpdateMap[K],
    ): Promise<CrmRow<K>> {
      if (bridge) return bridgeCall(() => bridge.update({ object, id, patch }));
      return requestJson<CrmRow<K>>(fetchImpl, recordPath(object, id), "PATCH", patch);
    },
    async remove<K extends CrmObject>(object: K, id: CrmId<K>): Promise<void> {
      if (bridge) return bridgeCall(() => bridge.remove({ object, id }));
      await requestJson<{ deleted: boolean }>(fetchImpl, recordPath(object, id), "DELETE");
    },
    importCsv: (request) => requestJson<ImportReport>(fetchImpl, `${BASE}/import`, "POST", request),
    async exportCsv(object, options = {}) {
      const response = await fetchImpl(`${BASE}/export?object=${encodeURIComponent(object)}`, {
        method: "GET",
        headers: { accept: "text/csv" },
        signal: options.signal,
      });
      if (!response.ok) throw await errorFromResponse(response);
      return response.text();
    },
    async exportTsv(object, options = {}) {
      const response = await fetchImpl(`${BASE}/export?object=${encodeURIComponent(object)}&format=tsv`, {
        method: "GET",
        headers: { accept: "text/tab-separated-values" },
        signal: options.signal,
      });
      if (!response.ok) throw await errorFromResponse(response);
      return response.text();
    },
    settings: {
      list: (options = {}) =>
        requestJson<SettingDto[]>(fetchImpl, settingsPath, "GET", undefined, options.signal),
      get: (key, options = {}) =>
        bridge
          ? bridgeCall(() => bridge.settingsGet({ key }))
          : requestJson<SettingDto>(
              fetchImpl,
              `${settingsPath}/${encodeURIComponent(key)}`,
              "GET",
              undefined,
              options.signal,
            ),
      set: (key, value, options = {}) =>
        bridge
          ? bridgeCall(() => bridge.settingsSet({ key, value }))
          : requestJson<SettingDto>(
              fetchImpl,
              `${settingsPath}/${encodeURIComponent(key)}`,
              "PUT",
              { value },
              options.signal,
            ),
      remove: async (key, options = {}) => {
        await requestJson<{ deleted: boolean }>(
          fetchImpl,
          `${settingsPath}/${encodeURIComponent(key)}`,
          "DELETE",
          undefined,
          options.signal,
        );
      },
    },
    connections: {
      list: (options = {}) =>
        requestJson<ConnectionView[]>(fetchImpl, `${BASE}/connections`, "GET", undefined, options.signal),
      connect: (kind) => requestJson<ConnectResult>(fetchImpl, connectionPath(kind, "connect"), "POST"),
      disconnect: (kind) =>
        requestJson<ConnectResult>(fetchImpl, connectionPath(kind, "disconnect"), "POST"),
      test: (kind) => requestJson<ConnectResult>(fetchImpl, connectionPath(kind, "test"), "POST"),
      mailOAuthStart: () =>
        requestJson<MailOAuthStartResult>(
          fetchImpl,
          `${BASE}/connections/mail/oauth/start`,
          "POST",
        ),
      mailOAuthStatus: () =>
        requestJson<MailOAuthStatusResult>(
          fetchImpl,
          `${BASE}/connections/mail/oauth/status`,
          "GET",
        ),
    },
    savedViews: {
      list: (object, options = {}) =>
        requestJson<SavedViewDto[]>(
          fetchImpl,
          object === undefined
            ? savedViewsPath
            : `${savedViewsPath}?object=${encodeURIComponent(object)}`,
          "GET",
          undefined,
          options.signal,
        ),
      get: (id, options = {}) =>
        requestJson<SavedViewDto>(fetchImpl, savedViewPath(id), "GET", undefined, options.signal),
      create: (input) => requestJson<SavedViewDto>(fetchImpl, savedViewsPath, "POST", input),
      update: (id, patch) =>
        requestJson<SavedViewDto>(fetchImpl, savedViewPath(id), "PATCH", patch),
      remove: async (id) => {
        await requestJson<{ deleted: boolean }>(fetchImpl, savedViewPath(id), "DELETE");
      },
    },
    campaigns: {
      enroll: (campaignId, opportunityId) =>
        requestJson<CrmCampaignEnrollment>(
          fetchImpl,
          `${recordPath("campaigns", campaignId)}/enroll`,
          "POST",
          { opportunity_id: opportunityId },
        ),
      enrollments: (campaignId, options = {}) =>
        requestJson<CrmCampaignEnrollmentCounts>(
          fetchImpl,
          `${recordPath("campaigns", campaignId)}/enrollments`,
          "GET",
          undefined,
          options.signal,
        ),
      pause: (campaignId) =>
        requestJson<CampaignDto>(fetchImpl, `${recordPath("campaigns", campaignId)}/pause`, "POST"),
      resume: (campaignId) =>
        requestJson<CampaignDto>(fetchImpl, `${recordPath("campaigns", campaignId)}/resume`, "POST"),
    },
    linkedinGuard: {
      get: (options = {}) =>
        requestJson<LinkedInGuardStatus>(fetchImpl, `${BASE}/linkedin-guard`, "GET", undefined, options.signal),
      setCap: (dailyCap) =>
        requestJson<LinkedInGuardStatus>(fetchImpl, `${BASE}/linkedin-guard`, "PUT", { dailyCap }),
      resume: () =>
        requestJson<LinkedInGuardStatus>(fetchImpl, `${BASE}/linkedin-guard/resume`, "POST"),
    },
  };
}

export const crmClient: CrmClient = createCrmClient();
