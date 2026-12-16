import { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, Lock, RefreshCw, X } from "lucide-react";
import { GmailLogo, OutlookLogo } from "@/components/BrandLogos";
import { safeHttpUrl } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { serverFetch } from "@/lib/relay-server";
import {
  FIELD_CLASS, PRIMARY_BUTTON, QUIET_BUTTON, FieldError, StepActions, StepHeading,
} from "./step-ui";

export const EMAIL_MODES = [
  { id: "composio", label: "OAuth (Gmail & Outlook)" },
  { id: "smtp", label: "SMTP / IMAP" },
] as const;

export type EmailMode = (typeof EMAIL_MODES)[number]["id"];

export function emailModeLabel(mode: string | undefined): string {
  return EMAIL_MODES.find((option) => option.id === mode)?.label ?? "Not set";
}

const UNREACHABLE = "Couldn't reach the server. Check your connection and try again.";

interface OAuthAccount {
  slug: "gmail" | "outlook";
  id: string;
  label: string;
}

interface MailboxSummary {
  address: string;
  imapHost: string;
  smtpHost?: string;
  problem?: string;
  sendingProblem?: string;
}

interface SendingCheck {
  ok: boolean;
  host?: string;
  problem?: string;
}

type ConnectAnswer =
  | { ok: true; account: MailboxSummary; inboxCount?: number; sending: SendingCheck }
  | { ok: false; error: string; needsServer?: boolean };

interface AccountList {
  state: "unavailable" | "signed-out" | "connected";
  accounts: MailboxSummary[];
  reason?: string;
}

interface ConnectNotice {
  kind: "ok" | "error";
  text: string;
  reading?: string;
  sending?: SendingCheck;
}

type CheckState = { state: "done" | "failed" | "waiting"; detail?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function detailOf(body: unknown): string | null {
  return isRecord(body) && typeof body.error === "string" ? body.error : null;
}

function urlOf(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const raw = typeof body.url === "string" ? body.url : typeof body.redirectUrl === "string" ? body.redirectUrl : null;
  return raw ? safeHttpUrl(raw) : null;
}

function mailboxOf(value: unknown): MailboxSummary | null {
  if (!isRecord(value) || typeof value.address !== "string" || typeof value.imapHost !== "string") return null;
  return {
    address: value.address,
    imapHost: value.imapHost,
    ...(typeof value.smtpHost === "string" ? { smtpHost: value.smtpHost } : {}),
    ...(typeof value.problem === "string" ? { problem: value.problem } : {}),
    ...(typeof value.sendingProblem === "string" ? { sendingProblem: value.sendingProblem } : {}),
  };
}

function accountListOf(value: unknown): AccountList | null {
  if (!isRecord(value)) return null;
  const state = value.state;
  if (state !== "unavailable" && state !== "signed-out" && state !== "connected") return null;
  const accounts = Array.isArray(value.accounts)
    ? value.accounts.flatMap((item) => {
      const account = mailboxOf(item);
      return account ? [account] : [];
    })
    : [];
  return {
    state,
    accounts,
    ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
  };
}

function connectAnswerOf(value: unknown): ConnectAnswer | null {
  if (!isRecord(value) || typeof value.ok !== "boolean") return null;
  if (!value.ok) {
    return {
      ok: false,
      error: typeof value.error === "string" ? value.error : "The mailbox couldn't be connected.",
      ...(value.needsServer === true ? { needsServer: true } : {}),
    };
  }
  const account = mailboxOf(value.account);
  if (!account) return null;
  const sending = isRecord(value.sending)
    ? {
      ok: value.sending.ok === true,
      ...(typeof value.sending.problem === "string" ? { problem: value.sending.problem } : {}),
    }
    : { ok: false, problem: "Sending wasn't checked." };
  const inboxCount = isRecord(value.inbox) && typeof value.inbox.messages === "number"
    ? value.inbox.messages
    : undefined;
  return { ok: true, account, sending, ...(inboxCount === undefined ? {} : { inboxCount }) };
}

async function openExternal(url: string): Promise<boolean> {
  const bridge = typeof window === "undefined" ? undefined : window.ogb?.openExternal;
  if (!bridge) return false;
  try {
    return await bridge(url);
  } catch {
    return false;
  }
}

function CheckLine({ label, check }: { label: string; check: CheckState }) {
  return (
    <p data-email-check={check.state} className="flex items-start gap-1.5 text-[12px] leading-4">
      <span aria-hidden="true" className="mt-px flex size-3.5 shrink-0 items-center justify-center">
        {check.state === "done" ? <Check className="size-3.5 text-success" strokeWidth={2.5} />
          : check.state === "failed" ? <X className="size-3.5 text-warning" strokeWidth={2.5} />
            : <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none text-ink-tertiary" />}
      </span>
      <span className="shrink-0 text-ink">{label}</span>
      {check.detail ? <span className="min-w-0 break-all text-ink-secondary">{check.detail}</span> : null}
    </p>
  );
}

export interface EmailStepProps {
  mode: EmailMode;
  address: string;
  onModeChange: (mode: EmailMode) => void;
  onAddressChange: (address: string) => void;
  onNext?: () => void;
  onSkip: () => void;
  onBack?: () => void;
}

export function EmailStep({ mode, address, onModeChange, onAddressChange, onNext, onSkip, onBack }: EmailStepProps) {
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState(false);
  const [mailboxes, setMailboxes] = useState<MailboxSummary[]>([]);
  const [oauthAccounts, setOauthAccounts] = useState<OAuthAccount[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [mailboxState, setMailboxState] = useState<"loading" | "ready" | "error">("loading");
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [busy, setBusy] = useState<"gmail" | "outlook" | "smtp" | null>(null);
  const [notice, setNotice] = useState<ConnectNotice | null>(null);
  const [authLink, setAuthLink] = useState<string | null>(null);
  const empty = address.trim().length === 0;

  const loadMailboxes = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const [smtpRes, oauthRes] = await Promise.allSettled([
        serverFetch("/api/email"),
        serverFetch("/api/connectors/connected"),
      ]);
      if (oauthRes.status === "fulfilled" && oauthRes.value.ok) {
        const oBody = await readJson(oauthRes.value);
        if (isRecord(oBody) && isRecord(oBody.services)) {
          const parsed: OAuthAccount[] = [];
          for (const slug of ["gmail", "outlook"] as const) {
            const svc = oBody.services[slug];
            if (isRecord(svc) && Array.isArray(svc.accounts)) {
              for (const acc of svc.accounts) {
                if (isRecord(acc) && typeof acc.id === "string" && acc.id) {
                  parsed.push({
                    slug,
                    id: acc.id,
                    label: typeof acc.alias === "string" && acc.alias.trim()
                      ? acc.alias.trim()
                      : slug === "gmail" ? "Gmail account" : "Outlook account",
                  });
                }
              }
            }
          }
          setOauthAccounts(parsed);
        }
      }
      if (smtpRes.status !== "fulfilled") {
        setMailboxState("error");
        setLoadingError(UNREACHABLE);
        return;
      }
      const response = smtpRes.value;
      const body = await readJson(response);
      if (!response.ok) {
        setMailboxState("error");
        setLoadingError(detailOf(body) ?? `The server answered ${response.status}.`);
        return;
      }
      const list = accountListOf(body);
      if (!list) {
        setMailboxState("error");
        setLoadingError("The server's answer didn't make sense.");
        return;
      }
      setMailboxes(list.accounts);
      setUnavailable(list.state === "unavailable" ? list.reason ?? "Email isn't available on this server." : null);
      setLoadingError(null);
      setMailboxState("ready");
    } catch {
      setMailboxState("error");
      setLoadingError(UNREACHABLE);
    } finally {
      if (isRefresh) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadMailboxes(false);
  }, [loadMailboxes]);

  const connectOAuth = async (provider: "gmail" | "outlook") => {
    setNotice(null);
    setAuthLink(null);
    setBusy(provider);
    try {
      const response = await serverFetch(`/api/connectors/${provider}/authorize`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(address.trim() ? { alias: address.trim() } : {}),
      });
      const body = await readJson(response);
      if (!response.ok) {
        setNotice({
          kind: "error",
          text: response.status === 403
            ? "One-click Gmail and Outlook sign-in requires an active ORIN license. Activate your license first, or use SMTP / IMAP."
            : detailOf(body) ?? `Could not start ${provider === "gmail" ? "Gmail" : "Outlook"} OAuth (${response.status}).`,
        });
        return;
      }
      const url = urlOf(body);
      if (!url) {
        setNotice({ kind: "error", text: "The server didn't return a sign-in link." });
        return;
      }
      const opened = await openExternal(url);
      setNotice({
        kind: "ok",
        text: opened
          ? `Opened ${provider === "gmail" ? "Google" : "Microsoft"} sign-in in your browser. Finish signing in, then click Refresh below.`
          : "Open the sign-in link below to finish connecting.",
      });
      if (!opened) setAuthLink(url);
    } catch {
      setNotice({ kind: "error", text: UNREACHABLE });
    } finally {
      setBusy(null);
    }
  };

  const connectSmtp = async () => {
    setTouched(true);
    if (empty) return;
    setNotice(null);
    setAuthLink(null);
    if (!password) {
      setNotice({ kind: "error", text: "Enter the app password for this mailbox." });
      return;
    }
    setBusy("smtp");
    try {
      const response = await serverFetch("/api/email/accounts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: address.trim(), password }),
      });
      const body = await readJson(response);
      if (!response.ok) {
        setNotice({ kind: "error", text: detailOf(body) ?? `The server answered ${response.status}.` });
        return;
      }
      const answer = connectAnswerOf(body);
      if (!answer) {
        setNotice({ kind: "error", text: "The server's answer didn't make sense." });
        return;
      }
      if (!answer.ok) {
        setNotice({ kind: "error", text: answer.error });
        return;
      }
      const account = answer.account;
      setPassword("");
      setMailboxes((current) => [...current.filter((item) => item.address !== account.address), account]);
      setNotice({
        kind: "ok",
        text: answer.sending.ok
          ? `Connected ${account.address}${answer.inboxCount === undefined ? "." : ` (${answer.inboxCount} messages in the inbox).`}`
          : `Connected ${account.address}, but sending doesn't work yet.`,
        reading: account.imapHost,
        sending: {
          ok: answer.sending.ok,
          ...(account.smtpHost ? { host: account.smtpHost } : {}),
          ...(answer.sending.problem ? { problem: answer.sending.problem } : {}),
        },
      });
    } catch {
      setNotice({ kind: "error", text: UNREACHABLE });
    } finally {
      setBusy(null);
    }
  };

  const hasConnected = mailboxes.length > 0 || oauthAccounts.length > 0 || notice?.kind === "ok";

  return (
    <section aria-labelledby="orin-step-email-title" aria-busy={busy !== null || mailboxState === "loading"} data-email-mode={mode}>
      <StepHeading
        id="orin-step-email-title"
        title="Email"
        body="Connect any Gmail, Google Workspace, Outlook, Microsoft 365, or SMTP/IMAP inbox."
      />

      <div role="group" aria-label="Connection type" className="mt-6 flex flex-wrap gap-2">
        {EMAIL_MODES.map((option) => {
          const selected = mode === option.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={selected}
              disabled={busy !== null}
              onClick={() => {
                setNotice(null);
                setAuthLink(null);
                onModeChange(option.id);
              }}
              className={cn(
                "ui-button ui-button-md",
                selected ? "ui-button-primary" : "ui-button-ghost",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {mode === "composio" ? (
        <div className="mt-5 space-y-3">
          <p className="text-[13px] leading-[18px] text-ink-secondary">
            Works for personal and custom-domain business emails hosted on Google Workspace or Microsoft 365.
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void connectOAuth("gmail")}
              className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-card px-3.5 py-3 text-left transition-colors hover:border-ink/20 hover:bg-raised disabled:opacity-50"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-panel">
                  <GmailLogo size={20} />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-ink">Gmail / Workspace</p>
                  <p className="truncate text-[11px] text-ink-tertiary">Google OAuth sign-in</p>
                </div>
              </div>
              {busy === "gmail" ? <Loader2 className="size-4 shrink-0 animate-spin text-accent" /> : <ExternalLink className="size-3.5 shrink-0 text-ink-tertiary" />}
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void connectOAuth("outlook")}
              className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-card px-3.5 py-3 text-left transition-colors hover:border-ink/20 hover:bg-raised disabled:opacity-50"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-panel">
                  <OutlookLogo size={20} />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-ink">Outlook / 365</p>
                  <p className="truncate text-[11px] text-ink-tertiary">Microsoft OAuth sign-in</p>
                </div>
              </div>
              {busy === "outlook" ? <Loader2 className="size-4 shrink-0 animate-spin text-accent" /> : <ExternalLink className="size-3.5 shrink-0 text-ink-tertiary" />}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-5">
            <label htmlFor="orin-email-address" className="text-[13px] font-medium text-ink">Email address</label>
            <input
              id="orin-email-address"
              type="email"
              value={address}
              autoComplete="email"
              placeholder="you@company.com"
              aria-invalid={touched && empty ? true : undefined}
              aria-describedby={touched && empty ? "orin-email-address-error" : undefined}
              onChange={(event) => onAddressChange(event.target.value)}
              onBlur={() => setTouched(true)}
              className={FIELD_CLASS}
            />
            <FieldError id="orin-email-address-error" message={touched && empty ? "Enter the address you want ORIN to use." : undefined} />
          </div>

          <div className="mt-4">
            <label htmlFor="orin-email-password" className="text-[13px] font-medium text-ink">App Password</label>
            <input
              id="orin-email-password"
              type="password"
              value={password}
              autoComplete="off"
              onChange={(event) => setPassword(event.target.value)}
              className={FIELD_CLASS}
            />
            <p className="mt-1.5 flex items-center gap-1.5 text-[12px] leading-4 text-ink-tertiary">
              <Lock className="size-3" aria-hidden="true" />
              Stored securely in your local system keychain only.
            </p>
          </div>

          <div className="mt-4">
            <button
              type="button"
              className={PRIMARY_BUTTON}
              onClick={() => void connectSmtp()}
              disabled={empty || busy !== null || unavailable !== null || !password}
              aria-busy={busy === "smtp"}
            >
              {busy === "smtp" ? <><Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />Connecting…</> : "Connect Mailbox"}
            </button>
          </div>
        </>
      )}

      <div className="mt-5 rounded-xl border border-hairline p-4" data-email-mailboxes={mailboxState}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-ink">Connected mailboxes</p>
          <button
            type="button"
            disabled={refreshing || mailboxState === "loading"}
            onClick={() => void loadMailboxes(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-panel px-2 py-1 text-[11.5px] font-medium text-ink-secondary hover:text-ink disabled:opacity-45"
          >
            <RefreshCw size={11} className={cn(refreshing && "animate-spin")} aria-hidden="true" />
            Refresh
          </button>
        </div>
        {mailboxState === "loading" ? <p role="status" aria-live="polite" className="mt-1.5 text-[12px] leading-4 text-ink-secondary">Checking…</p> : null}
        {mailboxState === "error" && loadingError ? <p role="alert" className="mt-1.5 text-[12px] leading-4 text-danger">{loadingError}</p> : null}
        {unavailable ? <p role="alert" className="mt-1.5 text-[12px] leading-4 text-danger">{unavailable}</p> : null}
        {mailboxState === "ready" && !unavailable && mailboxes.length === 0 && oauthAccounts.length === 0 ? (
          <p className="mt-1.5 text-[12px] leading-4 text-ink-secondary">No mailbox connected yet.</p>
        ) : null}
        {oauthAccounts.length > 0 ? (
          <ul className="mt-2 flex flex-col gap-1.5">
            {oauthAccounts.map((acc) => (
              <li key={`${acc.slug}:${acc.id}`} data-oauth-account={acc.slug} className="flex items-center gap-2 text-[13px] text-ink">
                <Check className="size-3.5 shrink-0 text-success" strokeWidth={2.5} aria-hidden="true" />
                <span className="truncate font-medium">{acc.label}</span>
                <span className="rounded-full bg-panel px-2 py-0.5 text-[11px] text-ink-secondary">
                  {acc.slug === "gmail" ? "Gmail OAuth" : "Outlook OAuth"}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {mailboxes.length ? (
          <ul className="mt-2 flex flex-col gap-2">
            {mailboxes.map((account) => (
              <li key={account.address} data-email-account={account.address} className="flex flex-col gap-0.5">
                <p className="truncate text-[13px] font-medium leading-5 text-ink">{account.address}</p>
                <CheckLine
                  label="Reading"
                  check={account.problem ? { state: "failed", detail: account.problem } : { state: "done", detail: account.imapHost }}
                />
                <CheckLine
                  label="Sending"
                  check={account.sendingProblem
                    ? { state: "failed", detail: account.sendingProblem }
                    : account.smtpHost
                      ? { state: "done", detail: account.smtpHost }
                      : { state: "waiting", detail: "Not checked yet" }}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {notice ? (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          data-email-notice={notice.kind}
          className="mt-3 rounded-lg border border-hairline bg-panel px-3 py-2 text-[13px] leading-[18px] text-ink-secondary"
        >
          <p>{notice.text}</p>
          {notice.reading ? <CheckLine label="Reading" check={{ state: "done", detail: notice.reading }} /> : null}
          {notice.sending ? (
            <CheckLine
              label="Sending"
              check={notice.sending.ok
                ? { state: "done", ...(notice.sending.host ? { detail: notice.sending.host } : {}) }
                : { state: "failed", detail: notice.sending.problem ?? "Sending didn't pass its check." }}
            />
          ) : null}
        </div>
      ) : null}

      {authLink ? (
        <p className="mt-2 text-[12px] leading-4 text-ink-secondary">
          <a href={authLink} target="_blank" rel="noopener noreferrer" className="break-all rounded underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus">
            {authLink}
          </a>
        </p>
      ) : null}

      <StepActions>
        {onBack ? <button type="button" className={QUIET_BUTTON} onClick={onBack} disabled={busy !== null}>Back</button> : null}
        {hasConnected && onNext ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={onNext} disabled={busy !== null}>Continue</button>
        ) : null}
        <button type="button" className={QUIET_BUTTON} onClick={onSkip} disabled={busy !== null}>
          {hasConnected ? "Skip" : "Skip for now"}
        </button>
      </StepActions>
    </section>
  );
}
