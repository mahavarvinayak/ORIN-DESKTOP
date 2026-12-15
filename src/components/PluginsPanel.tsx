import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ExternalLink, Loader2, Mail, RefreshCw, Search, X } from "lucide-react";

import { api } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { cn } from "@/lib/cn";
import { openExternalLink } from "@/lib/app-links";
import { EmailCard } from "./EmailCard";
import { McpServersPanel } from "./McpServersPanel";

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

export function PluginsPanel() {
  const dispatch = useStoreDispatch();
  const [cards, setCards] = useState<ToolkitCard[]>([]);
  const [connected, setConnected] = useState<ConnectedMap>({});
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [composioKey, setComposioKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cat, conn] = await Promise.all([
        api<{ configured: boolean; cards: ToolkitCard[] }>("/api/connectors/catalog"),
        api<{ configured: boolean; services: ConnectedMap }>("/api/connectors/connected"),
      ]);
      setConfigured(Boolean(cat?.configured || conn?.configured));
      const allCards = Array.isArray(cat?.cards) ? cat.cards : [];
      const emailCards = allCards.filter((c) => /mail|gmail|outlook|imap|smtp|proton|zoho|yahoo/i.test(`${c.slug} ${c.label} ${c.blurb}`));
      setCards(
        emailCards.length > 0
          ? emailCards
          : [
              { slug: "gmail", label: "Gmail", blurb: "Connect any Gmail / Google Workspace inbox via Composio OAuth", domain: "gmail.com" },
              { slug: "outlook", label: "Outlook / Microsoft 365", blurb: "Connect any Outlook / Office 365 inbox via Composio", domain: "outlook.com" },
            ],
      );
      setConnected(conn?.services ?? {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load Email connectors");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connectComposio = async (slug: string) => {
    setBusySlug(slug);
    setError(null);
    try {
      const res = await api<{ redirectUrl?: string; url?: string; error?: string }>("/api/connectors/authorize", {
        method: "POST",
        body: JSON.stringify({ service: slug }),
      });
      const authUrl = res?.redirectUrl ?? res?.url;
      if (authUrl) {
        await openExternalLink(authUrl);
      } else if (res?.error) {
        setError(res.error);
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Could not connect ${slug}`);
    } finally {
      setBusySlug(null);
    }
  };

  const saveComposioKey = async () => {
    const trimmed = composioKey.trim();
    if (!trimmed) return;
    setSavingKey(true);
    setError(null);
    try {
      await api("/api/config", {
        method: "PUT",
        body: JSON.stringify({ composio: { apiKey: trimmed } }),
      });
      setComposioKey("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save Composio API key");
    } finally {
      setSavingKey(false);
    }
  };

  const filtered = cards.filter((c) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return c.label.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q) || c.blurb.toLowerCase().includes(q);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs" onMouseDown={(e) => {
      if (e.target === e.currentTarget) dispatch({ type: "togglePlugins", open: false });
    }}>
      <div role="dialog" aria-modal="true" aria-label="Email & LinkedIn Connections" className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-hairline bg-panel text-ink shadow-2xl">
        <header className="flex items-center justify-between border-b border-hairline px-5 py-4">
          <div>
            <h2 className="text-[16px] font-semibold">Email & LinkedIn Connections</h2>
            <p className="text-[12px] text-ink-secondary">Connect universal Email (Composio OAuth or SMTP/IMAP) and LinkedIn via MCP.</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void load()} className="rounded-lg p-2 text-ink-secondary hover:bg-raised hover:text-ink" title="Refresh">
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            </button>
            <button type="button" onClick={() => dispatch({ type: "togglePlugins", open: false })} className="rounded-lg p-2 text-ink-secondary hover:bg-raised hover:text-ink" aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-2.5 text-[13px] text-danger">
              {error}
            </div>
          )}

          {/* Direct SMTP / IMAP Mailbox */}
          <section className="space-y-2">
            <h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-secondary">Direct Mailbox (Any SMTP / IMAP Email)</h3>
            <EmailCard />
          </section>

          {/* Composio Universal Email */}
          <section className="space-y-3 rounded-xl border border-hairline bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mail size={16} className="text-accent" />
                <div>
                  <h3 className="text-[14px] font-semibold">Universal Email via Composio</h3>
                  <p className="text-[12px] text-ink-secondary">OAuth connection for Gmail, Outlook, Microsoft 365 & more.</p>
                </div>
              </div>
              <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-medium", configured ? "bg-success/15 text-success" : "bg-ink/10 text-ink-secondary")}>
                {configured ? "Composio Ready" : "API Key Needed"}
              </span>
            </div>

            {!configured && (
              <div className="flex gap-2">
                <input
                  type="password"
                  value={composioKey}
                  onChange={(e) => setComposioKey(e.target.value)}
                  placeholder="Paste Composio API Key (ak_...) to enable OAuth mail..."
                  className="min-w-0 flex-1 rounded-lg border border-hairline bg-inset px-3 py-1.5 text-[13px] text-ink outline-none focus:border-accent"
                />
                <button
                  type="button"
                  disabled={savingKey || !composioKey.trim()}
                  onClick={() => void saveComposioKey()}
                  className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50"
                >
                  {savingKey ? "Saving..." : "Save Key"}
                </button>
              </div>
            )}

            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-secondary" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter email providers (gmail, outlook...)"
                className="w-full rounded-lg border border-hairline bg-inset py-1.5 pl-8 pr-3 text-[13px] text-ink outline-none focus:border-accent"
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {filtered.map((card) => {
                const accounts = connected[card.slug]?.accounts ?? [];
                const isConnected = accounts.some((a) => !a.status || a.status.toUpperCase() === "ACTIVE");
                return (
                  <div key={card.slug} className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-panel px-3.5 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[13px] font-medium">
                        <span>{card.label}</span>
                        {isConnected && <CheckCircle2 size={14} className="text-success" />}
                      </div>
                      <p className="truncate text-[11px] text-ink-secondary">{card.blurb}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busySlug !== null || !configured}
                      onClick={() => void connectComposio(card.slug)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-raised px-2.5 py-1.5 text-[12px] font-medium text-ink hover:bg-raised-hover disabled:opacity-45"
                    >
                      {busySlug === card.slug ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={13} />}
                      {isConnected ? "Reconnect" : "Connect"}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* LinkedIn & Custom MCP Servers */}
          <section className="space-y-2">
            <h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-secondary">LinkedIn MCP & Custom MCP Servers</h3>
            <McpServersPanel />
          </section>
        </div>
      </div>
    </div>
  );
}
