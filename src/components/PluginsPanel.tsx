import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Mail,
  Plug,
  RefreshCw,
  ShieldCheck,
  Unplug,
  Wifi,
  X,
} from "lucide-react";

import { api } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { cn } from "@/lib/cn";
import { openExternalLink } from "@/lib/app-links";
import { crmClient } from "@/crm/api/client";
import type { ConnectionView } from "@/crm/types";
import { EmailCard } from "./EmailCard";
import { GmailLogo, LinkedInLogo, OutlookLogo } from "./BrandLogos";

interface ToolkitCard {
  slug: string;
  label: string;
  blurb: string;
  domain: string | null;
}

interface ConnectedMap {
  [slug: string]: {
    accounts?: Array<{ id: string; alias?: string; status?: string }>;
  };
}

const DEFAULT_EMAIL_PROVIDERS: ToolkitCard[] = [
  {
    slug: "gmail",
    label: "Gmail & Google Workspace",
    blurb: "Personal Gmail or custom-domain Google Workspace via OAuth",
    domain: "gmail.com",
  },
  {
    slug: "outlook",
    label: "Outlook & Microsoft 365",
    blurb: "Outlook, Hotmail, or Microsoft 365 business mail via OAuth",
    domain: "outlook.com",
  },
];

const COMPOSIO_EMAIL_SLUGS = new Set([
  "gmail",
  "outlook",
  "zohomail",
  "zoho_mail",
  "yahoomail",
  "yahoo_mail",
  "protonmail",
  "fastmail",
  "icloud_mail",
  "mailgun",
  "sendgrid",
  "postmark",
  "resend",
]);

function EmailProviderMark({ slug }: { slug: string }) {
  const lower = slug.toLowerCase();
  if (lower.includes("gmail") || lower.includes("google")) return <GmailLogo size={20} />;
  if (lower.includes("outlook") || lower.includes("microsoft") || lower.includes("office")) return <OutlookLogo size={20} />;
  return <Mail size={18} className="text-accent" aria-hidden="true" />;
}

export function PluginsPanel() {
  const dispatch = useStoreDispatch();
  const [emailCards, setEmailCards] = useState<ToolkitCard[]>(DEFAULT_EMAIL_PROVIDERS);
  const [connectedMap, setConnectedMap] = useState<ConnectedMap>({});
  const [brokerReady, setBrokerReady] = useState(false);
  const [linkedin, setLinkedin] = useState<ConnectionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [linkedinBusy, setLinkedinBusy] = useState<"connect" | "test" | "disconnect" | null>(null);
  const [showSmtp, setShowSmtp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catRes, connRes, crmConns] = await Promise.allSettled([
        api<{ configured: boolean; cards: ToolkitCard[] }>("/api/connectors/catalog"),
        api<{ configured: boolean; services: ConnectedMap }>("/api/connectors/connected"),
        crmClient.connections.list(),
      ]);

      const cat = catRes.status === "fulfilled" ? catRes.value : null;
      const conn = connRes.status === "fulfilled" ? connRes.value : null;
      const isConfigured = Boolean(cat?.configured || conn?.configured);
      setBrokerReady(isConfigured);

      const catalogCards = Array.isArray(cat?.cards) ? cat.cards : [];
      const extraEmailCards = catalogCards.filter(
        (c) =>
          COMPOSIO_EMAIL_SLUGS.has(c.slug.toLowerCase()) &&
          c.slug.toLowerCase() !== "gmail" &&
          c.slug.toLowerCase() !== "outlook",
      );
      setEmailCards([...DEFAULT_EMAIL_PROVIDERS, ...extraEmailCards]);
      setConnectedMap(conn?.services ?? {});

      if (crmConns.status === "fulfilled") {
        setLinkedin(crmConns.value.find((c) => c.kind === "linkedin") ?? null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load app connections.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connectEmailOAuth = async (slug: string, label: string) => {
    setBusySlug(slug);
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ redirectUrl?: string; url?: string; error?: string }>(
        `/api/connectors/${encodeURIComponent(slug)}/authorize`,
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      const authUrl = res?.redirectUrl ?? res?.url;
      if (authUrl) {
        await openExternalLink(authUrl);
        setNotice(`Opened ${label} sign-in in your browser. Complete sign-in, then click Refresh.`);
      } else if (res?.error) {
        setError(res.error);
      } else {
        setError(`Could not obtain a sign-in link for ${label}.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : `Could not connect ${label}.`);
    } finally {
      setBusySlug(null);
    }
  };

  const handleLinkedInAction = async (action: "connect" | "test" | "disconnect") => {
    setLinkedinBusy(action);
    setError(null);
    setNotice(null);
    try {
      const result =
        action === "connect"
          ? await crmClient.connections.connect("linkedin")
          : action === "test"
            ? await crmClient.connections.test("linkedin")
            : await crmClient.connections.disconnect("linkedin");

      if (result.ok) {
        setNotice(
          action === "connect"
            ? "LinkedIn connected."
            : action === "test"
              ? "LinkedIn connection verified."
              : "LinkedIn disconnected.",
        );
      } else {
        setError(
          result.needs === "linkedin-mcp"
            ? "LinkedIn Connector is not ready yet. Finish ORIN Engine installation or restart ORIN."
            : `LinkedIn ${action} did not succeed.`,
        );
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `LinkedIn ${action} failed.`);
    } finally {
      setLinkedinBusy(null);
    }
  };

  const linkedinConnected = linkedin?.status === "connected";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) dispatch({ type: "togglePlugins", open: false });
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Connect Apps"
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-hairline bg-panel text-ink shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-hairline px-5 py-4">
          <div>
            <h2 className="text-[16px] font-semibold tracking-tight">Connect Apps</h2>
            <p className="text-[12px] text-ink-secondary">
              Connect your Email inbox and LinkedIn account for ORIN outreach.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void load()}
              className="rounded-lg p-2 text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
              title="Refresh connections"
              aria-label="Refresh connections"
            >
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "togglePlugins", open: false })}
              className="rounded-lg p-2 text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {error ? (
            <div role="alert" className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-2.5 text-[13px] text-danger">
              {error}
            </div>
          ) : null}

          {notice ? (
            <div role="status" className="rounded-xl border border-success/35 bg-success/10 px-4 py-2.5 text-[13px] text-success">
              {notice}
            </div>
          ) : null}

          {/* 1. EMAIL (Composio OAuth + SMTP/IMAP) */}
          <section className="space-y-3 rounded-xl border border-hairline bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-panel">
                  <GmailLogo size={20} />
                </span>
                <div>
                  <h3 className="text-[14px] font-semibold text-ink">Email</h3>
                  <p className="text-[12px] text-ink-secondary">
                    1-click OAuth for Gmail, Google Workspace, Outlook & Microsoft 365.
                  </p>
                </div>
              </div>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                  brokerReady ? "bg-success/15 text-success" : "bg-ink/10 text-ink-secondary",
                )}
              >
                {brokerReady ? "OAuth Ready" : "SMTP Available"}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {emailCards.map((card) => {
                const accounts = connectedMap[card.slug]?.accounts ?? [];
                const isConnected = accounts.some((a) => !a.status || a.status.toUpperCase() === "ACTIVE");
                return (
                  <div
                    key={card.slug}
                    className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-panel px-3.5 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-card">
                        <EmailProviderMark slug={card.slug} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                          <span className="truncate">{card.label}</span>
                          {isConnected ? <CheckCircle2 size={14} className="shrink-0 text-success" /> : null}
                        </div>
                        <p className="truncate text-[11px] text-ink-tertiary">{card.blurb}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busySlug !== null || !brokerReady}
                      title={!brokerReady ? "OAuth broker is not configured on this build — use SMTP/IMAP below" : undefined}
                      onClick={() => void connectEmailOAuth(card.slug, card.label)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-raised px-2.5 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-raised-hover disabled:opacity-45"
                    >
                      {busySlug === card.slug ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={13} />}
                      {isConnected ? "Reconnect" : "Connect"}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-hairline pt-3">
              <button
                type="button"
                onClick={() => setShowSmtp((v) => !v)}
                className="flex w-full items-center justify-between text-left text-[12px] font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                <span>Or connect any custom email via SMTP / IMAP App Password</span>
                {showSmtp ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              {showSmtp ? (
                <div className="mt-3">
                  <EmailCard />
                </div>
              ) : null}
            </div>
          </section>

          {/* 2. LINKEDIN (Official Blue Logo + Local LinkedIn MCP) */}
          <section className="space-y-3 rounded-xl border border-hairline bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-hairline bg-panel">
                  <LinkedInLogo size={24} />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[14px] font-semibold text-ink">LinkedIn</h3>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-medium",
                        linkedinConnected ? "bg-success/15 text-success" : "bg-ink/10 text-ink-secondary",
                      )}
                    >
                      {linkedinConnected ? "Connected" : "Disconnected"}
                    </span>
                  </div>
                  <p className="truncate text-[12px] text-ink-secondary">
                    {linkedin?.account || "Powered by ORIN's local LinkedIn Connector."}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {linkedinConnected ? (
                  <button
                    type="button"
                    disabled={linkedinBusy !== null}
                    onClick={() => void handleLinkedInAction("disconnect")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-panel px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-raised disabled:opacity-45"
                  >
                    {linkedinBusy === "disconnect" ? <Loader2 size={13} className="animate-spin" /> : <Unplug size={13} />}
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={linkedinBusy !== null}
                    onClick={() => void handleLinkedInAction("connect")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A66C2] px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#0958A8] disabled:opacity-45"
                  >
                    {linkedinBusy === "connect" ? <Loader2 size={13} className="animate-spin" /> : <Plug size={13} />}
                    Connect LinkedIn
                  </button>
                )}
                <button
                  type="button"
                  disabled={linkedinBusy !== null}
                  onClick={() => void handleLinkedInAction("test")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-raised px-2.5 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-raised-hover disabled:opacity-45"
                >
                  {linkedinBusy === "test" ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
                  Test
                </button>
              </div>
            </div>

            <p className="flex items-center gap-2 border-t border-hairline pt-2.5 text-[11px] text-ink-tertiary">
              <ShieldCheck size={13} className="shrink-0" aria-hidden="true" />
              Your LinkedIn session runs locally on this machine via ORIN&apos;s LinkedIn Connector. No cloud credentials are stored.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
