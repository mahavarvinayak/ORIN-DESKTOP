// Connection status for the CRM: the mail and LinkedIn rows, and what is actually reachable right now.
//
// A row records what the person last did (connect or disconnect); the probes say whether the service behind it is
// present. A row that claims connected while its probe finds nothing is reported as error, never as connected.

import type { ConnectionCreate, EntityRepository } from "./repositories.ts";
import type { ConnectionRow, ConnectionStatus, IsoTimestamp } from "./types.ts";

export const CONNECTION_KINDS = ["mail", "linkedin"] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export const CONNECTION_NEEDS = ["smtp", "oauth", "linkedin-mcp"] as const;
export type ConnectionNeed = (typeof CONNECTION_NEEDS)[number] | null;

/** What the server can see of the services a connection would use. */
export interface ConnectionProbes {
  /** A saved mailbox has an outgoing (SMTP) server. */
  mailConfigured(): boolean;
  /** An enabled MCP server for LinkedIn is configured. */
  linkedinMcpAvailable(): boolean;
  /** Mail that finished OAuth through the connected-apps service, when the caller can tell. */
  mailOAuthConfigured?(): boolean;
}

export interface ConnectionView {
  kind: ConnectionKind;
  provider: string;
  account: string;
  status: ConnectionStatus;
  configured: boolean;
  needs: ConnectionNeed;
  /** The row's JSON metadata, parsed. */
  meta: Record<string, unknown>;
  updated_at: IsoTimestamp | null;
}

/** The answer to connect, disconnect and test: what is true now, never a pretended success. */
export interface ConnectResult {
  ok: boolean;
  status: ConnectionStatus;
  needs: ConnectionNeed;
  /** Optional plain-English explanation of the current state or failure. */
  reason?: string;
  /** True when an interactive sign-in window is open and awaiting completion. */
  pending?: boolean;
}

export interface ConnectionPatch {
  provider?: string;
  account?: string;
  status?: ConnectionStatus;
  meta?: Record<string, unknown>;
}

export type ConnectionRepository = EntityRepository<string, ConnectionRow, ConnectionCreate>;

const DEFAULT_PROVIDER: Record<ConnectionKind, string> = { mail: "smtp", linkedin: "mcp" };

export function connectionKind(value: string): ConnectionKind | null {
  return (CONNECTION_KINDS as readonly string[]).includes(value) ? (value as ConnectionKind) : null;
}

function available(kind: ConnectionKind, probes: ConnectionProbes): boolean {
  if (kind === "mail") return probes.mailConfigured() || probes.mailOAuthConfigured?.() === true;
  return probes.linkedinMcpAvailable();
}

function needFor(kind: ConnectionKind, isAvailable: boolean): ConnectionNeed {
  if (isAvailable) return null;
  return kind === "mail" ? "smtp" : "linkedin-mcp";
}

/** What a connection would still need before it could work. */
export function connectionNeeds(kind: ConnectionKind, probes: ConnectionProbes): ConnectionNeed {
  return needFor(kind, available(kind, probes));
}

function metaObject(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function effectiveStatus(row: ConnectionRow | null, isAvailable: boolean): ConnectionStatus {
  if (row === null) return "disconnected";
  if (row.status === "connected" && !isAvailable) return "error";
  return row.status;
}

export function readConnection(
  repository: ConnectionRepository,
  kind: ConnectionKind,
  probes: ConnectionProbes,
): ConnectionView {
  const row = repository.get(kind);
  const isAvailable = available(kind, probes);
  return {
    kind,
    provider: row?.provider ?? DEFAULT_PROVIDER[kind],
    account: row?.account ?? "",
    status: effectiveStatus(row, isAvailable),
    configured: isAvailable,
    needs: needFor(kind, isAvailable),
    meta: row === null ? {} : metaObject(row.meta),
    updated_at: row?.updated_at ?? null,
  };
}

export function listConnections(
  repository: ConnectionRepository,
  probes: ConnectionProbes,
): ConnectionView[] {
  return CONNECTION_KINDS.map((kind) => readConnection(repository, kind, probes));
}

/** Creates the row for a kind, or updates the one already there. */
export function upsertConnection(
  repository: ConnectionRepository,
  kind: ConnectionKind,
  patch: ConnectionPatch,
): ConnectionRow {
  const existing = repository.get(kind);
  const fields = {
    ...(patch.provider === undefined ? {} : { provider: patch.provider }),
    ...(patch.account === undefined ? {} : { account: patch.account }),
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.meta === undefined ? {} : { meta: JSON.stringify(patch.meta) }),
  };
  if (existing === null) {
    return repository.create({ id: kind, provider: DEFAULT_PROVIDER[kind], ...fields });
  }
  return repository.update(kind, fields) ?? existing;
}

/** Marks a connection connected only when its service is really there. */
export function connectConnection(
  repository: ConnectionRepository,
  kind: ConnectionKind,
  probes: ConnectionProbes,
): ConnectResult {
  const isAvailable = available(kind, probes);
  const needs = needFor(kind, isAvailable);
  if (!isAvailable) {
    upsertConnection(repository, kind, {
      status: "disconnected",
      meta: { lastError: `missing ${needs ?? "service"}` },
    });
    return { ok: false, status: "disconnected", needs };
  }
  upsertConnection(repository, kind, {
    status: "connected",
    meta: { connectedAt: new Date().toISOString() },
  });
  return { ok: true, status: "connected", needs: null };
}

export function disconnectConnection(
  repository: ConnectionRepository,
  kind: ConnectionKind,
  probes: ConnectionProbes,
): ConnectResult {
  upsertConnection(repository, kind, { status: "disconnected", meta: {} });
  return {
    ok: true,
    status: "disconnected",
    needs: needFor(kind, available(kind, probes)),
  };
}

/** Checks the connection as it stands. It never writes the row and never calls a missing service a success. */
export function testConnection(
  repository: ConnectionRepository,
  kind: ConnectionKind,
  probes: ConnectionProbes,
): ConnectResult {
  const isAvailable = available(kind, probes);
  const status = effectiveStatus(repository.get(kind), isAvailable);
  return {
    ok: status === "connected",
    status: isAvailable ? status : "disconnected",
    needs: needFor(kind, isAvailable),
  };
}

export const MAIL_OAUTH_TOOLKITS = ["gmail", "outlook"] as const;
export type MailOAuthToolkit = (typeof MAIL_OAUTH_TOOLKITS)[number];

/** What the connected-apps service reports for a mail toolkit. */
export interface MailOAuthServiceState {
  connected: boolean;
  pending: boolean;
  status: string;
  account: string;
}

/** The connected-apps relay mail OAuth needs, injected so a caller or a test can stand in for it. */
export interface MailOAuthDeps {
  configured(): boolean;
  authorize(toolkit: MailOAuthToolkit): Promise<{ url: string }>;
  status(toolkit: MailOAuthToolkit): Promise<MailOAuthServiceState>;
}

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

export type MailOAuthState = "connected" | "pending" | "disconnected";

export interface MailOAuthStatusView {
  ok: true;
  toolkit: MailOAuthToolkit;
  state: MailOAuthState;
  status: string;
  account: string;
  needs: ConnectionNeed;
}

export type MailOAuthStartResult = MailOAuthStart | MailOAuthFailure;
export type MailOAuthStatusResult = MailOAuthStatusView | MailOAuthFailure;

const OAUTH_UNAVAILABLE =
  "The connected-apps service is not set up, so mail OAuth cannot start. Use SMTP instead.";

const MAIL_OAUTH_DOMAINS: ReadonlyArray<readonly [MailOAuthToolkit, RegExp]> = [
  ["outlook", /(^|\.)(outlook|hotmail|live|msn)\.com$/u],
  ["gmail", /(^|\.)(gmail|googlemail)\.com$/u],
];

/** The Composio mail toolkit for an address; Gmail when there is no address to tell. */
export function mailOAuthToolkit(address: string): MailOAuthToolkit {
  const domain = address.trim().toLowerCase().split("@")[1] ?? "";
  return MAIL_OAUTH_DOMAINS.find(([, pattern]) => pattern.test(domain))?.[0] ?? "gmail";
}

/** Resolves the Composio mail toolkit recorded on a mail connection row, falling back to the address domain. */
export function mailOAuthToolkitFor(row: ConnectionRow | null): MailOAuthToolkit {
  if (row !== null) {
    const meta = metaObject(row.meta);
    const oauth = meta.oauth;
    if (oauth !== null && typeof oauth === "object" && !Array.isArray(oauth)) {
      const toolkit = (oauth as Record<string, unknown>).toolkit;
      if (toolkit === "gmail" || toolkit === "outlook") return toolkit;
    }
  }
  return mailOAuthToolkit(row?.account ?? "");
}

/** Chooses the active email send provider from the persisted CRM mail connection row. */
export function resolveEmailSendProvider(row: ConnectionRow | null): "smtp" | "composio" {
  return row !== null && row.provider === "composio" && row.status === "connected"
    ? "composio"
    : "smtp";
}

function mailOAuthFailure(reason: string): MailOAuthFailure {
  return { ok: false, needs: "oauth", reason };
}

function oauthToolkit(repository: ConnectionRepository): MailOAuthToolkit {
  return mailOAuthToolkit(repository.get("mail")?.account ?? "");
}

function oauthView(
  toolkit: MailOAuthToolkit,
  service: MailOAuthServiceState,
  account: string,
): MailOAuthStatusView {
  const state: MailOAuthState = service.connected
    ? "connected"
    : service.pending
      ? "pending"
      : "disconnected";
  return {
    ok: true,
    toolkit,
    state,
    status: service.status,
    account: service.account || account,
    needs: service.connected ? null : "oauth",
  };
}

/** Starts the connected-apps authorization. It returns the service's link, or says honestly why it cannot. */
export async function beginMailOAuth(
  repository: ConnectionRepository,
  deps: MailOAuthDeps,
): Promise<MailOAuthStartResult> {
  if (!deps.configured()) return mailOAuthFailure(OAUTH_UNAVAILABLE);
  const toolkit = oauthToolkit(repository);
  const { url } = await deps.authorize(toolkit);
  return { ok: true, toolkit, url };
}

/** What the connected-apps service says about the mail authorization right now; it writes nothing. */
export async function mailOAuthStatus(
  repository: ConnectionRepository,
  deps: MailOAuthDeps,
): Promise<MailOAuthStatusResult> {
  if (!deps.configured()) return mailOAuthFailure(OAUTH_UNAVAILABLE);
  const toolkit = oauthToolkit(repository);
  const service = await deps.status(toolkit);
  return oauthView(toolkit, service, repository.get("mail")?.account ?? "");
}

/** Records the mail connection once the service reports the authorization finished; never before. */
export async function completeMailOAuth(
  repository: ConnectionRepository,
  deps: MailOAuthDeps,
): Promise<MailOAuthStatusResult> {
  if (!deps.configured()) return mailOAuthFailure(OAUTH_UNAVAILABLE);
  const toolkit = oauthToolkit(repository);
  const service = await deps.status(toolkit);
  const rawAccount = service.account || repository.get("mail")?.account || "";
  const account = rawAccount || (service.connected ? (toolkit === "outlook" ? "Outlook account" : "Gmail account") : "");
  if (service.connected) {
    upsertConnection(repository, "mail", {
      provider: "composio",
      ...(account ? { account } : {}),
      status: "connected",
      meta: {
        oauth: { toolkit, status: service.status },
        connectedAt: new Date().toISOString(),
      },
    });
  }
  return oauthView(toolkit, service, account);
}
