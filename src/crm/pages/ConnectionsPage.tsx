import { Mail, Plug, Unplug, Wifi } from "lucide-react";
import { GmailLogo, LinkedInLogo } from "@/components/BrandLogos";

import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingBlock } from "../components/LoadingBlock";
import { PageHeader } from "../components/PageHeader";
import { StatusBadge } from "../components/StatusBadge";
import {
  useConnectionActions,
  type UseConnectionActionsResult,
} from "../hooks/useConnectionActions";
import { useConnections } from "../hooks/useConnections";
import { useMailOAuth, type UseMailOAuthResult } from "../hooks/useMailOAuth";
import { formatRelativeTime } from "../lib/format";
import { MOTION_HOVER } from "../lib/ui";
import type { ConnectionKind, ConnectionNeed, ConnectionView } from "../types";

const KIND_LABELS: Record<ConnectionKind, string> = {
  mail: "Mail",
  linkedin: "LinkedIn (Read-Only)",
};

function needText(need: ConnectionNeed): string {
  switch (need) {
    case "smtp":
      return "Add an SMTP mailbox in Settings to connect mail.";
    case "oauth":
      return "Sign in with OAuth to finish connecting.";
    case "linkedin-mcp":
      return "Enable LinkedIn Connector in Settings to connect LinkedIn.";
    default:
      return "The service is not available.";
  }
}

function describeMeta(meta: Record<string, unknown>): string {
  const entries = Object.entries(meta);
  if (entries.length === 0) return "No details reported.";
  return entries
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : (JSON.stringify(value) ?? String(value))}`)
    .join(" · ");
}

function actionNotice(actions: UseConnectionActionsResult): string | null {
  if (actions.error) return actions.error.message;
  const result = actions.result;
  if (result === null) return null;
  if (result.pending && result.reason) return result.reason;
  if (actions.action === "test") {
    return result.ok ? (result.reason || "Connection test passed.") : (result.reason || `Connection test failed. ${needText(result.needs)}`);
  }
  if (actions.action === "connect") {
    return result.ok ? (result.reason || "Connected.") : (result.reason || `Could not connect. ${needText(result.needs)}`);
  }
  return result.ok ? "Disconnected." : "Could not disconnect.";
}

interface ConnectionCardProps {
  connection: ConnectionView;
  actions: UseConnectionActionsResult;
  mailOAuth: UseMailOAuthResult;
}

function ConnectionCard({ connection, actions, mailOAuth }: ConnectionCardProps) {
  const busy = actions.pending && actions.kind === connection.kind;
  const oauthBusy = mailOAuth.phase === "starting" || mailOAuth.phase === "waiting";
  const connected = connection.status === "connected";
  const meta = describeMeta(connection.meta);

  const handleDisconnect = () => {
    if (window.confirm(`Disconnect ${KIND_LABELS[connection.kind]}?`)) {
      void actions.disconnect(connection.kind);
    }
  };

  return (
    <section
      className={`flex flex-col gap-3 rounded-xl border border-hairline bg-card p-4 ${MOTION_HOVER} hover:border-ink/[0.14]`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-inset text-ink-secondary">
            {connection.kind === "mail" ? <GmailLogo size={18} /> : <LinkedInLogo size={18} />}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold text-ink">
              {KIND_LABELS[connection.kind]}
            </h2>
            <p className="truncate text-[12px] text-ink-tertiary">
              {connection.account || "No account connected"}
            </p>
          </div>
        </div>
        <StatusBadge status={connection.status} />
      </div>

      <dl className="grid grid-cols-2 gap-2 text-[12px]">
        <div className="min-w-0">
          <dt className="text-ink-tertiary">Provider</dt>
          <dd className="truncate text-ink-secondary">{connection.provider === "mcp" || connection.provider === "linkedin-connector" ? "LinkedIn Connector" : (connection.provider || "Not set")}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-ink-tertiary">Last checked</dt>
          <dd className="truncate text-ink-secondary">
            {connection.updated_at ? formatRelativeTime(connection.updated_at) : "Never"}
          </dd>
        </div>
      </dl>

      <p className="truncate text-[12px] text-ink-secondary" title={meta}>
        {meta}
      </p>

      {connection.needs ? (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-2 py-1 text-[12px] text-warning">
          {needText(connection.needs)}
        </p>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-2">
        {connected ? (
          <button
            type="button"
            className="ui-button ui-button-sm"
            onClick={handleDisconnect}
            disabled={busy}
          >
            <Unplug size={14} aria-hidden="true" />
            Disconnect
          </button>
        ) : connection.kind === "mail" ? (
          <>
            <button
              type="button"
              className="ui-button ui-button-sm"
              onClick={() => void mailOAuth.start()}
              disabled={busy || oauthBusy}
            >
              <Plug size={14} aria-hidden="true" />
              Connect with OAuth
            </button>
            <button
              type="button"
              className="ui-button ui-button-sm"
              onClick={() => void actions.connect(connection.kind)}
              disabled={busy || oauthBusy}
            >
              <Mail size={14} aria-hidden="true" />
              Use SMTP instead
            </button>
          </>
        ) : (
          <button
            type="button"
            className="ui-button ui-button-sm"
            onClick={() => void actions.connect(connection.kind)}
            disabled={busy}
          >
            <Plug size={14} aria-hidden="true" />
            Connect
          </button>
        )}
        <button
          type="button"
          className="ui-button ui-button-sm"
          onClick={() => void actions.test(connection.kind)}
          disabled={busy}
        >
          <Wifi size={14} aria-hidden="true" />
          Test
        </button>
        {busy ? <span className="text-[11px] text-ink-tertiary">Working…</span> : null}
      </div>
    </section>
  );
}

export function ConnectionsPage() {
  const { connections, status, error, refresh, patch } = useConnections();
  const actions = useConnectionActions({ patch });
  const mailOAuth = useMailOAuth({ onConnected: refresh });
  const notice = actionNotice(actions);
  const noticeIsError =
    actions.error !== null || (actions.result !== null && !actions.result.ok);
  const oauthNotice = mailOAuth.message;
  const oauthNoticeIsError = mailOAuth.phase === "failed";

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Connections"
        description="Connect your mailbox for email outreach and LinkedIn (optional, read-only) for profile research."
      />

      <div className="p-4 min-[1100px]:p-6">
        {status === "loading" ? (
          <LoadingBlock />
        ) : error ? (
          <ErrorState message={error.message} onRetry={refresh} />
        ) : connections.length === 0 ? (
          <EmptyState
            title="No connections yet"
            description="Connect a mailbox to send emails, or optionally link LinkedIn for read-only profile research."
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 min-[1440px]:grid-cols-3">
            {connections.map((connection) => (
              <ConnectionCard
                key={connection.kind}
                connection={connection}
                actions={actions}
                mailOAuth={mailOAuth}
              />
            ))}
          </div>
        )}

        {status === "refreshing" ? (
          <p role="status" className="mt-4 text-[12px] text-ink-tertiary">
            Refreshing connections…
          </p>
        ) : null}

        {notice ? (
          <p
            role={noticeIsError ? "alert" : "status"}
            className={`mt-4 rounded-lg border px-3 py-2 text-[12px] ${
              noticeIsError
                ? "border-danger/40 bg-danger/10 text-danger"
                : "border-hairline bg-card text-ink-secondary"
            }`}
          >
            {notice}
          </p>
        ) : null}

        {oauthNotice ? (
          <p
            role={oauthNoticeIsError ? "alert" : "status"}
            className={`mt-4 rounded-lg border px-3 py-2 text-[12px] ${
              oauthNoticeIsError
                ? "border-danger/40 bg-danger/10 text-danger"
                : "border-hairline bg-card text-ink-secondary"
            }`}
          >
            {oauthNotice}
          </p>
        ) : null}

        {mailOAuth.url ? (
          <p className="mt-2 text-[12px] leading-4 text-ink-secondary">
            <a
              href={mailOAuth.url}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all rounded underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
            >
              {mailOAuth.url}
            </a>
          </p>
        ) : null}
      </div>
    </div>
  );
}
