import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  Target,
  Unplug,
  Wifi,
} from "lucide-react";

import { api } from "@/state/store";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { openExternalLink } from "@/lib/app-links";
import { crmClient } from "@/crm/api/client";
import { LinkedInGuardCard } from "@/crm/components/LinkedInGuardCard";
import type { ConnectionView } from "@/crm/types";
import { AboutMeSettings } from "../../AboutMeSettings";
import { ChatTextSizeRow, ChatWidthRow, FontRow, SidebarToolsLayoutRow, UsageIndicatorRow } from "../../AppearanceSelectRows";
import { GmailLogo, LinkedInLogo, OutlookLogo } from "../../BrandLogos";
import { DisplayNameSetting } from "../../DisplayNameSetting";
import { EmailCard } from "../../EmailCard";
import { EnginesSettings } from "../../EnginesSettings";
import { LayersSection } from "../../layers/LayersSection";
import { SettingRow, SettingsGroup, SettingsRows } from "../../SettingsPrimitives";
import { ThemeRow } from "../../ThemeRow";
import { KeysPage } from "../../keys/KeysPage";
import { UniversalApiConnectCard } from "../../UniversalApiConnectCard";

export function OrinEnginesPage() {
  return (
    <div className="space-y-6">
      <UniversalApiConnectCard />
      <EnginesSettings />
      <SettingsGroup label="API Provider Keys" block="ai-keys">
        <div className="pt-1">
          <KeysPage />
        </div>
      </SettingsGroup>
    </div>
  );
}

interface EmailToolkit {
  slug: string;
  label: string;
  blurb: string;
}

const EMAIL_PROVIDERS: EmailToolkit[] = [
  { slug: "gmail", label: "Gmail & Google Workspace", blurb: "Personal Gmail or custom-domain Google Workspace via OAuth" },
  { slug: "outlook", label: "Outlook & Microsoft 365", blurb: "Outlook, Hotmail, or Microsoft 365 business mail via OAuth" },
];

export function OrinEmailLinkedInPage() {
  const [brokerReady, setBrokerReady] = useState(false);
  const [connectedMap, setConnectedMap] = useState<Record<string, { accounts?: Array<{ id: string; alias?: string }> }>>({});
  const [linkedin, setLinkedin] = useState<ConnectionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [linkedinBusy, setLinkedinBusy] = useState<"connect" | "test" | "disconnect" | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [connRes, liRes] = await Promise.allSettled([
        api<{ configured?: boolean; services?: Record<string, { accounts?: Array<{ id: string; alias?: string }> }> }>("/api/connectors/connected"),
        crmClient.connections.list(),
      ]);
      if (connRes.status === "fulfilled" && connRes.value) {
        setBrokerReady(Boolean(connRes.value.configured));
        setConnectedMap(connRes.value.services ?? {});
      }
      if (liRes.status === "fulfilled" && Array.isArray(liRes.value)) {
        const found = liRes.value.find((c) => c.kind === "linkedin") ?? null;
        setLinkedin(found);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const authorizeMail = async (slug: string, label: string) => {
    setConnecting(slug);
    setStatusMsg(null);
    try {
      const res = await api<{ redirectUrl?: string; url?: string; error?: string }>(
        `/api/connectors/${encodeURIComponent(slug)}/authorize`,
        { method: "POST", body: JSON.stringify({}) },
      );
      const url = res?.redirectUrl ?? res?.url;
      if (url) {
        await openExternalLink(url);
        setStatusMsg({ ok: true, text: `Opened ${label} sign-in in your browser. Click Refresh once finished.` });
      } else {
        setStatusMsg({ ok: false, text: res?.error ?? `Could not start ${label} authorization.` });
      }
    } catch (e) {
      setStatusMsg({ ok: false, text: e instanceof Error ? e.message : "Authorization failed" });
    } finally {
      setConnecting(null);
    }
  };

  const handleLinkedinAction = async (action: "connect" | "test" | "disconnect") => {
    setLinkedinBusy(action);
    setStatusMsg(null);
    try {
      const res =
        action === "connect"
          ? await crmClient.connections.connect("linkedin")
          : action === "test"
            ? await crmClient.connections.test("linkedin")
            : await crmClient.connections.disconnect("linkedin");
      setStatusMsg({
        ok: res.ok,
        text: res.ok
          ? action === "connect"
            ? "LinkedIn MCP connected."
            : action === "test"
              ? "LinkedIn MCP session verified and ready."
              : "LinkedIn disconnected."
          : ("reason" in res && typeof res.reason === "string" ? res.reason : `LinkedIn ${action} failed.`),
      });
      await load();
    } catch (e) {
      setStatusMsg({ ok: false, text: e instanceof Error ? e.message : `LinkedIn ${action} failed.` });
    } finally {
      setLinkedinBusy(null);
    }
  };

  const liConnected = linkedin?.status === "connected";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12.5px] text-ink-secondary">
          Connect your outbound Email accounts and an optional LinkedIn session (read-only). Managed OAuth runs securely through ORIN Cloud Broker.
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-panel px-2.5 py-1.5 text-[12px] text-ink hover:bg-raised disabled:opacity-50"
        >
          <RefreshCw size={12} className={cn(loading && "animate-spin")} />
          Refresh
        </button>
      </div>

      {statusMsg && (
        <div
          className={cn(
            "rounded-xl border px-3.5 py-2.5 text-[12.5px]",
            statusMsg.ok
              ? "border-success/30 bg-success/10 text-success"
              : "border-danger/30 bg-danger/10 text-danger",
          )}
        >
          {statusMsg.text}
        </div>
      )}

      {/* 1. Email OAuth via ORIN Managed Composio Broker */}
      <SettingsGroup label="Email (Managed OAuth)" block="composio-email">
        <SettingsRows>
          <SettingRow
            title="ORIN Email OAuth Bridge"
            subtitle={brokerReady ? "Ready — click any provider below to authorize in one click" : "Activate your ORIN license to enable managed OAuth"}
          >
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                brokerReady ? "bg-success/15 text-success" : "bg-ink/10 text-ink-secondary",
              )}
            >
              {brokerReady ? "Ready" : "Unavailable"}
            </span>
          </SettingRow>

          {EMAIL_PROVIDERS.map((provider) => {
            const count = connectedMap[provider.slug]?.accounts?.length ?? 0;
            const isBusy = connecting === provider.slug;
            return (
              <SettingRow key={provider.slug} title={provider.label} subtitle={provider.blurb}>
                <div className="flex items-center gap-2">
                  {provider.slug === "gmail" ? <GmailLogo size={18} /> : provider.slug === "outlook" ? <OutlookLogo size={18} /> : <Mail size={16} />}
                  {count > 0 && (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                      {count} connected
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!brokerReady || connecting !== null}
                    onClick={() => void authorizeMail(provider.slug, provider.label)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-raised px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-raised-hover disabled:opacity-45"
                  >
                    {isBusy ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={12} />}
                    {count > 0 ? "Add account" : "Connect"}
                  </button>
                </div>
              </SettingRow>
            );
          })}
        </SettingsRows>
      </SettingsGroup>

      {/* 2. Direct SMTP / IMAP Mailbox */}
      <SettingsGroup label="Direct Mailbox (Any Custom SMTP / IMAP Domain)" block="direct-email">
        <EmailCard />
      </SettingsGroup>

      {/* 3. LinkedIn (Local MCP Session) */}
      <SettingsGroup label="LinkedIn (Read-Only · Optional)" block="linkedin-mcp">
        <SettingsRows>
          <SettingRow
            title="LinkedIn Account"
            subtitle={
              liConnected
                ? "Connected via local LinkedIn MCP"
                : "Sign in locally for read-only profile verification, posts, and jobs. Automated sending is disabled in v1."
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <LinkedInLogo size={18} />
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[11.5px] font-medium",
                  liConnected ? "bg-success/15 text-success" : "bg-ink/10 text-ink-secondary",
                )}
              >
                {liConnected ? "Connected" : "Not connected"}
              </span>
              {!liConnected ? (
                <button
                  type="button"
                  disabled={linkedinBusy !== null}
                  onClick={() => void handleLinkedinAction("connect")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A66C2] px-3 py-1.5 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-50"
                >
                  {linkedinBusy === "connect" ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={12} />}
                  Connect LinkedIn
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={linkedinBusy !== null}
                    onClick={() => void handleLinkedinAction("test")}
                    className="inline-flex items-center gap-1 rounded-lg bg-raised px-2.5 py-1.5 text-[12px] font-medium text-ink hover:bg-raised-hover disabled:opacity-50"
                  >
                    {linkedinBusy === "test" ? <Loader2 size={12} className="animate-spin" /> : <Wifi size={12} />}
                    Test
                  </button>
                  <button
                    type="button"
                    disabled={linkedinBusy !== null}
                    onClick={() => void handleLinkedinAction("disconnect")}
                    className="inline-flex items-center gap-1 rounded-lg border border-danger/30 px-2.5 py-1.5 text-[12px] font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
                  >
                    {linkedinBusy === "disconnect" ? <Loader2 size={12} className="animate-spin" /> : <Unplug size={12} />}
                    Disconnect
                  </button>
                </>
              )}
            </div>
          </SettingRow>
        </SettingsRows>
        <div className="mt-3">
          <LinkedInGuardCard compact />
        </div>
      </SettingsGroup>
    </div>
  );
}

export function OrinCrmLayersPage() {
  const [icpSummary, setIcpSummary] = useState("");
  const [icpLoaded, setIcpLoaded] = useState(false);

  useEffect(() => {
    void api<{ icp?: { targetBuyer?: string; offer?: string } | null }>("/api/icp")
      .then((res) => {
        if (res?.icp) {
          setIcpSummary([res.icp.targetBuyer, res.icp.offer].filter(Boolean).join(" — "));
        }
        setIcpLoaded(true);
      })
      .catch(() => setIcpLoaded(true));
  }, []);

  return (
    <div className="space-y-6">
      <SettingsGroup label="Ideal Customer Profile (ICP)" block="crm-icp">
        <SettingsRows>
          <SettingRow title="Saved Target ICP" subtitle={icpLoaded ? (icpSummary || "Configured during onboarding or via /api/icp") : "Loading..."}>
            <Target size={16} className="text-ink-secondary" />
          </SettingRow>
        </SettingsRows>
      </SettingsGroup>
      <LayersSection />
    </div>
  );
}

interface LicenseStatusResponse {
  hardwareId?: string | null;
  orin?: {
    active: boolean;
    status: string;
    holder: string | null;
    plan: string | null;
    seats: number | null;
    expiresAt: string | null;
    lifetime: boolean;
  };
}

export function OrinLicenseDiagnosticsPage() {
  const [licenseInfo, setLicenseInfo] = useState<LicenseStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [showReplace, setShowReplace] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [activating, setActivating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [health, setHealth] = useState<{ version?: string; pid?: number } | null>(null);

  const loadLicense = useCallback(async () => {
    setLoading(true);
    try {
      const [licRes, healthRes] = await Promise.allSettled([
        api<LicenseStatusResponse>("/api/license"),
        api<{ version?: string; pid?: number }>("/api/health"),
      ]);
      if (licRes.status === "fulfilled" && licRes.value) setLicenseInfo(licRes.value);
      if (healthRes.status === "fulfilled" && healthRes.value) setHealth(healthRes.value);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLicense();
  }, [loadLicense]);

  const activate = async () => {
    const trimmed = keyDraft.trim();
    if (!trimmed) return;
    setActivating(true);
    setMessage(null);
    try {
      const res = await api<{ status?: string; plan?: string; error?: string }>("/api/license/activate", {
        method: "POST",
        body: JSON.stringify({ key: trimmed }),
      });
      if (res?.status === "active" || res?.status === "grace") {
        setMessage({ ok: true, text: `License activated (${res.plan ?? "ORIN Pro"})` });
        setKeyDraft("");
        setShowReplace(false);
        await loadLicense();
      } else {
        setMessage({ ok: false, text: res?.error ?? `Activation status: ${res?.status ?? "invalid"}` });
      }
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Activation failed" });
    } finally {
      setActivating(false);
    }
  };

  const hwId = licenseInfo?.hardwareId ?? "";
  const orin = licenseInfo?.orin;
  const isActive = Boolean(orin?.active);

  const copyHw = async () => {
    if (!hwId) return;
    await copyText(hwId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      <SettingsGroup label="ORIN License (Ed25519 Hardware-Bound)" block="orin-license">
        <SettingsRows>
          <SettingRow
            title="License Status"
            subtitle={
              loading
                ? "Verifying local Ed25519 license..."
                : isActive
                  ? `${orin?.plan ?? "ORIN Pro"}${orin?.holder ? ` · Licensed to ${orin.holder}` : ""}`
                  : "No active ORIN license found on this machine"
            }
          >
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                isActive ? "bg-success/15 text-success" : "bg-warning/15 text-warning",
              )}
            >
              {isActive ? <CheckCircle2 size={13} /> : <ShieldCheck size={13} />}
              {loading ? "Checking" : isActive ? "Active" : "Not Activated"}
            </span>
          </SettingRow>

          {isActive && orin && (
            <>
              <SettingRow title="Plan & Seats" subtitle="Hardware-verified desktop entitlement">
                <span className="font-mono text-[12px] text-ink">
                  {orin.plan ?? "ORIN Pro"} · {orin.seats ?? 1} seat{(orin.seats ?? 1) === 1 ? "" : "s"}
                </span>
              </SettingRow>
              <SettingRow title="Validity" subtitle="Offline cryptographic signature verified">
                <span className="font-mono text-[12px] text-ink">
                  {orin.lifetime ? "Lifetime" : (orin.expiresAt ?? "Active")}
                </span>
              </SettingRow>
            </>
          )}

          <SettingRow title="Machine Hardware ID" subtitle="Unique cryptographic machine fingerprint">
            <div className="flex items-center gap-2">
              <code className="max-w-[220px] truncate rounded bg-inset px-2 py-1 font-mono text-[12px] text-ink" title={hwId}>
                {hwId || "..."}
              </code>
              {hwId && (
                <button
                  type="button"
                  onClick={() => void copyHw()}
                  className="inline-flex items-center gap-1 rounded-lg p-1.5 text-[11px] text-ink-secondary hover:bg-raised hover:text-ink"
                  title="Copy Hardware ID"
                >
                  <Copy size={14} />
                  {copied && <span className="text-success">Copied</span>}
                </button>
              )}
            </div>
          </SettingRow>

          {/* Only show the activation input immediately if unlicensed; otherwise tuck behind a toggle */}
          {isActive ? (
            <div className="px-4 py-2.5">
              <button
                type="button"
                onClick={() => setShowReplace((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-secondary hover:text-ink"
              >
                {showReplace ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                {showReplace ? "Hide license replacement" : "Replace or upgrade license key"}
              </button>
            </div>
          ) : null}

          {(!isActive || showReplace) && (
            <div className="flex flex-col gap-2 px-4 py-3">
              <label htmlFor="orin-license-key" className="text-[13px] font-medium text-ink">
                {isActive ? "Replace License Key" : "Activate License Key"}
              </label>
              <div className="flex gap-2">
                <input
                  id="orin-license-key"
                  type="text"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder="Paste ORIN1.... license key"
                  className="min-w-0 flex-1 rounded-lg border border-hairline bg-inset px-3 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-accent"
                />
                <button
                  type="button"
                  disabled={activating || !keyDraft.trim()}
                  onClick={() => void activate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50"
                >
                  {activating ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
                  Activate
                </button>
              </div>
              {message && (
                <div className={cn("flex items-center gap-1.5 text-[12px]", message.ok ? "text-success" : "text-danger")}>
                  {message.ok ? <CheckCircle2 size={14} /> : <ShieldCheck size={14} />}
                  <span>{message.text}</span>
                </div>
              )}
            </div>
          )}
        </SettingsRows>
      </SettingsGroup>

      <SettingsGroup label="Local Server Diagnostics" block="diagnostics">
        <SettingsRows>
          <SettingRow title="ORIN Version" subtitle="Local workstation build">
            <span className="font-mono text-[12px] text-ink-secondary">{health?.version ?? "0.1.0"}</span>
          </SettingRow>
          <SettingRow title="Server Process PID" subtitle={`Isolated loopback engine on port ${window.location.port || "9899"}`}>
            <span className="font-mono text-[12px] text-ink-secondary">{health?.pid ?? "running"}</span>
          </SettingRow>
        </SettingsRows>
      </SettingsGroup>
    </div>
  );
}

export function OrinAppearancePage() {
  return (
    <div className="space-y-6">
      <SettingsGroup label="Theme & Typography" block="appearance">
        <SettingsRows>
          <ThemeRow />
          <FontRow />
          <ChatWidthRow />
          <ChatTextSizeRow />
          <SidebarToolsLayoutRow />
          <UsageIndicatorRow />
        </SettingsRows>
      </SettingsGroup>

      <SettingsGroup label="Your Profile & Context" block="profile">
        <SettingsRows>
          <DisplayNameSetting />
          <div className="px-4 py-3">
            <AboutMeSettings />
          </div>
        </SettingsRows>
      </SettingsGroup>
    </div>
  );
}
