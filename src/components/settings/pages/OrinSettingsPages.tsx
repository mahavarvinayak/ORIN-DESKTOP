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
import { installUpdate, UPDATES_DISABLED_MESSAGE, updaterConfigured, updaterMessage, useUpdaterState } from "@/lib/updater";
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
import { fetchIcp, saveIcp } from "@/onboarding/icp-api";
import {
  createEmptyIcpProfile,
  formatIcpSummary,
  ICP_FIELDS,
  isIcpValid,
  validateIcp,
  type IcpField,
  type IcpProfile,
} from "@/onboarding/icp-types";
import { IcpFormFields } from "@/onboarding/steps/IcpStep";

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
  { slug: "gmail", label: "Gmail & Google Workspace", blurb: "Personal Gmail or custom-domain Google Workspace" },
  { slug: "outlook", label: "Outlook & Microsoft 365", blurb: "Outlook, Hotmail, or Microsoft 365 business mail" },
];

export function OrinEmailLinkedInPage() {
  const [brokerReady, setBrokerReady] = useState(false);
  const [licensed, setLicensed] = useState<boolean | null>(null);
  const [connectedMap, setConnectedMap] = useState<Record<string, { connected?: boolean; pending?: boolean; accounts?: Array<{ id: string; status?: string; alias?: string }> }>>({});
  const [linkedin, setLinkedin] = useState<ConnectionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [linkedinBusy, setLinkedinBusy] = useState<"connect" | "test" | "disconnect" | null>(null);
  const [linkedinPending, setLinkedinPending] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; pending?: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [connRes, liRes, licRes] = await Promise.allSettled([
        api<{ configured?: boolean; error?: string; services?: Record<string, { connected?: boolean; pending?: boolean; accounts?: Array<{ id: string; status?: string; alias?: string }> }> }>("/api/connectors/connected"),
        crmClient.connections.list(),
        api<LicenseStatusResponse>("/api/license"),
      ]);
      if (connRes.status === "fulfilled" && connRes.value) {
        setBrokerReady(Boolean(connRes.value.configured));
        setConnectedMap(connRes.value.services ?? {});
        if (connRes.value.error) setStatusMsg({ ok: false, text: connRes.value.error });
      } else if (connRes.status === "rejected") {
        setStatusMsg({ ok: false, text: connRes.reason instanceof Error ? connRes.reason.message : "Could not load connected email accounts." });
      }
      if (liRes.status === "fulfilled" && Array.isArray(liRes.value)) {
        const found = liRes.value.find((c) => c.kind === "linkedin") ?? null;
        setLinkedin(found);
      } else if (liRes.status === "rejected") {
        setStatusMsg({ ok: false, text: liRes.reason instanceof Error ? liRes.reason.message : "Could not load LinkedIn connection status." });
      }
      if (licRes.status === "fulfilled" && licRes.value) {
        setLicensed(Boolean(licRes.value.orin?.active));
      } else {
        setLicensed(false);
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
      const msg = e instanceof Error ? e.message : "Authorization failed";
      const isLic = /403|license/i.test(msg);
      setStatusMsg({
        ok: false,
        text: isLic ? "One-click sign-in requires an active ORIN license. Activate your license first, or use SMTP / IMAP below." : msg,
      });
    } finally {
      setConnecting(null);
    }
  };

  const disconnectMail = async (slug: string, accountId: string, display: string) => {
    const busyKey = `${slug}:${accountId}`;
    setDisconnecting(busyKey);
    setStatusMsg(null);
    try {
      const res = await api<{ ok?: boolean; removed?: string[]; error?: string }>(
        `/api/connectors/${encodeURIComponent(slug)}/accounts/${encodeURIComponent(accountId)}`,
        { method: "DELETE" },
      );
      if (res?.ok === false || (Array.isArray(res?.removed) && res.removed.length === 0)) {
        setStatusMsg({ ok: false, text: res?.error ?? `Could not confirm disconnecting ${display}. Refresh and try again.` });
      } else {
        setStatusMsg({ ok: true, text: `Disconnected ${display}.` });
      }
      await load();
    } catch (e) {
      setStatusMsg({ ok: false, text: e instanceof Error ? e.message : `Could not disconnect ${display}.` });
    } finally {
      setDisconnecting(null);
    }
  };

  useEffect(() => {
    if (!linkedinPending) return;
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks += 1;
      if (ticks > 100) {
        setLinkedinPending(false);
        window.clearInterval(timer);
        void crmClient.connections.list().then((rows) => {
          const li = rows.find((c) => c.kind === "linkedin") ?? null;
          setLinkedin(li);
          if (li?.status === "connected") {
            setStatusMsg({ ok: true, text: "LinkedIn session verified and connected." });
          } else {
            setStatusMsg({ ok: false, text: "Sign-in check timed out. If you finished signing in, click Check connection to refresh." });
          }
        }).catch(() => {
          setStatusMsg({ ok: false, text: "Sign-in check timed out. Click Check connection to refresh." });
        });
        return;
      }
      void crmClient.connections.list().then((rows) => {
        const li = rows.find((c) => c.kind === "linkedin") ?? null;
        setLinkedin(li);
        if (li?.status === "connected") {
          setLinkedinPending(false);
          setStatusMsg({ ok: true, text: "LinkedIn session verified and connected." });
          window.clearInterval(timer);
        }
      }).catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [linkedinPending]);

  const handleLinkedinAction = async (action: "connect" | "test" | "disconnect") => {
    setLinkedinBusy(action);
    setStatusMsg(null);
    if (action === "disconnect") setLinkedinPending(false);
    try {
      const res =
        action === "connect"
          ? await crmClient.connections.connect("linkedin")
          : action === "test"
            ? await crmClient.connections.test("linkedin")
            : await crmClient.connections.disconnect("linkedin");
      if (res.pending) {
        setLinkedinPending(true);
        setStatusMsg({
          ok: false,
          pending: true,
          text: res.reason || "A LinkedIn sign-in browser window is opening. Finish signing in there to connect.",
        });
      } else {
        if (res.ok || action === "test") setLinkedinPending(false);
        setStatusMsg({
          ok: res.ok,
          text: res.reason || (res.ok
            ? action === "connect"
              ? "LinkedIn connected."
              : action === "test"
                ? "LinkedIn session verified and ready."
                : "LinkedIn disconnected."
            : `LinkedIn ${action} failed.`),
        });
      }
      await load();
    } catch (e) {
      setLinkedinPending(false);
      setStatusMsg({ ok: false, text: e instanceof Error ? e.message : `LinkedIn ${action} failed.` });
    } finally {
      setLinkedinBusy(null);
    }
  };

  const liConnected = linkedin?.status === "connected";
  const oauthReady = brokerReady && licensed === true;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12.5px] text-ink-secondary">
          Connect your outbound email accounts and an optional read-only LinkedIn session. One-click sign-in runs securely through ORIN.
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
              : statusMsg.pending
                ? "border-warning/35 bg-warning/10 text-warning"
                : "border-danger/30 bg-danger/10 text-danger",
          )}
        >
          {statusMsg.text}
        </div>
      )}

      {/* 1. Email OAuth via ORIN Managed Composio Broker */}
      <SettingsGroup label="Email (One-Click Sign In)" block="composio-email">
        <SettingsRows>
          <SettingRow
            title="One-Click Email Sign-In"
            subtitle={
              licensed === false
                ? "Activate your ORIN license to enable one-click Gmail and Outlook sign-in (or use SMTP / IMAP below)"
                : oauthReady
                  ? "Ready — click any provider below to connect in one click"
                  : loading
                    ? "Checking sign-in service status..."
                    : "One-click email sign-in is unavailable right now"
            }
          >
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                oauthReady ? "bg-success/15 text-success" : "bg-ink/10 text-ink-secondary",
              )}
            >
              {licensed === false ? "License needed" : oauthReady ? "Ready" : "Unavailable"}
            </span>
          </SettingRow>

          {EMAIL_PROVIDERS.map((provider) => {
            const rawAccounts = connectedMap[provider.slug]?.accounts ?? [];
            const accounts = rawAccounts.filter((acc) => !acc.status || acc.status.toUpperCase() === "ACTIVE");
            const count = accounts.length;
            const pendingOnly = count === 0 && Boolean(connectedMap[provider.slug]?.pending);
            const isBusy = connecting === provider.slug;
            return (
              <div key={provider.slug}>
                <SettingRow title={provider.label} subtitle={provider.blurb}>
                  <div className="flex items-center gap-2">
                    {provider.slug === "gmail" ? <GmailLogo size={18} /> : provider.slug === "outlook" ? <OutlookLogo size={18} /> : <Mail size={16} />}
                    {count > 0 ? (
                      <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                        {count} connected
                      </span>
                    ) : pendingOnly ? (
                      <span className="rounded-full bg-ink/10 px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                        Sign-in pending
                      </span>
                    ) : null}
                    <button
                      type="button"
                      disabled={!oauthReady || connecting !== null}
                      onClick={() => void authorizeMail(provider.slug, provider.label)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-raised px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-raised-hover disabled:opacity-45"
                    >
                      {isBusy ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={12} />}
                      {count > 0 ? "Add account" : "Connect"}
                    </button>
                  </div>
                </SettingRow>
                {accounts.length > 0 && (
                  <div className="flex flex-wrap gap-2 px-4 pb-3">
                    {accounts.map((acc) => {
                      const rawAlias = acc.alias?.trim() || "";
                      const looksOpaque = /^(?:[0-9a-f]{8}-[0-9a-f-]{27}|ca_[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{20,})$/u.test(rawAlias);
                      const display = rawAlias && !looksOpaque
                        ? rawAlias
                        : accounts.length > 1
                          ? `${provider.label} (${acc.id.slice(0, 6)})`
                          : `${provider.label} account`;
                      const busyKey = `${provider.slug}:${acc.id}`;
                      const removing = disconnecting === busyKey;
                      return (
                        <div key={acc.id} className="inline-flex items-center gap-2 rounded-lg border border-hairline bg-panel px-2.5 py-1 text-[12px] text-ink">
                          <span className="max-w-[220px] truncate">{display}</span>
                          <button
                            type="button"
                            disabled={disconnecting !== null}
                            onClick={() => void disconnectMail(provider.slug, acc.id, display)}
                            className="inline-flex items-center gap-1 text-[11px] text-ink-secondary hover:text-danger disabled:opacity-45"
                          >
                            {removing ? <Loader2 size={11} className="animate-spin" /> : <Unplug size={11} />}
                            Disconnect
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </SettingsRows>
      </SettingsGroup>

      {/* 2. Direct SMTP / IMAP Mailbox */}
      <SettingsGroup label="Direct Mailbox (SMTP / IMAP)" block="direct-email">
        <SettingsRows>
          <EmailCard />
        </SettingsRows>
      </SettingsGroup>

      {/* 3. LinkedIn Connector (Local Session) */}
      <SettingsGroup label="LinkedIn Connector (Read-Only)" block="linkedin-mcp">
        <SettingsRows>
          <SettingRow
            title="LinkedIn Account"
            subtitle={
              liConnected
                ? "Connected via local LinkedIn session"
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
          <LinkedInGuardCard compact connected={liConnected} />
        </div>
      </SettingsGroup>
    </div>
  );
}

export function OrinCrmLayersPage() {
  const [savedIcp, setSavedIcp] = useState<IcpProfile | null>(null);
  const [draft, setDraft] = useState<IcpProfile>(() => createEmptyIcpProfile());
  const [icpLoaded, setIcpLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<IcpField, boolean>>>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void fetchIcp()
      .then((res) => {
        if (!active) return;
        if (res.ok) {
          setSavedIcp(res.profile);
          setDraft(res.profile ?? createEmptyIcpProfile());
        } else {
          setNotice({ ok: false, text: res.error });
        }
        setIcpLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setNotice({ ok: false, text: "Couldn't load your saved ICP." });
        setIcpLoaded(true);
      });
    return () => { active = false; };
  }, []);

  const icpSummary = savedIcp ? formatIcpSummary(savedIcp) : "";
  const errors = validateIcp(draft);
  const touch = (field: IcpField) => setTouched((cur) => ({ ...cur, [field]: true }));

  const toggleEdit = () => {
    setNotice(null);
    if (editing) {
      setDraft(savedIcp ?? createEmptyIcpProfile());
      setTouched({});
      setEditing(false);
      return;
    }
    setDraft(savedIcp ?? createEmptyIcpProfile());
    setTouched({});
    setEditing(true);
  };

  const handleSave = async () => {
    if (saving) return;
    if (!isIcpValid(draft)) {
      const all: Partial<Record<IcpField, boolean>> = {};
      for (const field of ICP_FIELDS) all[field] = true;
      setTouched(all);
      setNotice({ ok: false, text: "Please finish the highlighted fields before saving." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const res = await saveIcp(draft);
      if (res.ok) {
        setSavedIcp(draft);
        setEditing(false);
        setTouched({});
        setNotice({ ok: true, text: "Saved. Applies to your next chat and new lead scores." });
      } else {
        setNotice({ ok: false, text: res.error });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "Couldn't save your ICP." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsGroup label="Ideal Customer Profile (ICP)" block="crm-icp">
        <SettingsRows>
          <SettingRow
            title="Saved Target ICP"
            subtitle={icpLoaded ? (icpSummary || "No ICP saved yet. Click Set up to guide lead research and scoring.") : "Loading..."}
          >
            <button
              type="button"
              disabled={!icpLoaded || saving}
              onClick={toggleEdit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline/60 bg-raised/60 px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-raised disabled:opacity-50"
            >
              <Target size={13} aria-hidden="true" />
              {editing ? "Close" : savedIcp ? "Edit" : "Set up"}
              {editing ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
            </button>
          </SettingRow>
          {notice && !editing ? (
            <div className={cn("px-4 py-2 text-[12px]", notice.ok ? "text-success" : "text-danger")}>
              {notice.text}
            </div>
          ) : null}
          {editing ? (
            <div className="px-4 py-4">
              <IcpFormFields
                profile={draft}
                onChange={setDraft}
                errors={errors}
                touched={touched}
                onTouch={touch}
                idPrefix="settings-icp"
                compact
              />
              {notice ? (
                <p role="alert" className={cn("mt-3 text-[12px]", notice.ok ? "text-success" : "text-danger")}>
                  {notice.text}
                </p>
              ) : null}
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                >
                  {saving ? <Loader2 size={13} className="animate-spin" /> : null}
                  {saving ? "Saving..." : "Save ICP"}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={toggleEdit}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-hairline/60 px-3 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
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

function AppUpdatesRow() {
  const updater = useUpdaterState();
  const [checkedOnce, setCheckedOnce] = useState(false);
  const hasBridge = typeof window !== "undefined" && Boolean(window.ogb?.updater);
  const configured = hasBridge && updater !== null && updaterConfigured(updater);
  const unconfigured = !hasBridge || (updater !== null && !updaterConfigured(updater));
  const status = updater?.status ?? "idle";
  const busy = status === "checking" || status === "downloading" || status === "preparing" || status === "installing";
  let subtitle = unconfigured
    ? `${UPDATES_DISABLED_MESSAGE.replace(/\.$/, "")}. Install newer releases manually unless an update feed URL is configured at build time.`
    : updater === null
      ? "Checking update settings..."
      : "Checks automatically when a release feed is configured";
  if (!unconfigured) {
    if (status === "checking") subtitle = "Checking for updates...";
    else if (status === "downloading") {
      const pct = typeof updater?.percent === "number" ? ` (${Math.round(updater.percent)}%)` : "";
      subtitle = `Downloading ORIN ${updater?.version ?? ""}${pct}`.trim();
    } else if (status === "preparing") subtitle = "Preparing update...";
    else if (status === "downloaded") subtitle = `ORIN ${updater?.version ?? "new version"} is ready to install`;
    else if (status === "installing") subtitle = "Restarting to apply update...";
    else if (status === "error") subtitle = updaterMessage(updater) ?? "Could not check for updates.";
    else if (checkedOnce && status === "idle" && configured) subtitle = "You are on the latest version";
  }
  return (
    <SettingRow title="App Updates" subtitle={subtitle}>
      {configured && status === "downloaded" ? (
        <button
          type="button"
          onClick={() => void installUpdate()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[12px] font-medium text-white"
        >
          Restart to update
        </button>
      ) : unconfigured ? (
        <span className="rounded-full bg-ink/10 px-2.5 py-0.5 text-[12px] font-medium text-ink-secondary">
          Not enabled
        </span>
      ) : (
        <button
          type="button"
          disabled={busy || !configured}
          onClick={() => { setCheckedOnce(true); void window.ogb?.updater?.check(); }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-hairline/60 bg-raised/60 px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-raised disabled:opacity-50"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          {busy ? "Checking..." : "Check for updates"}
        </button>
      )}
    </SettingRow>
  );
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
      <SettingsGroup label="ORIN License" block="orin-license">
        <SettingsRows>
          <SettingRow
            title="License Status"
            subtitle={
              loading
                ? "Checking your license..."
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

      <SettingsGroup label="App & Updates" block="diagnostics">
        <SettingsRows>
          <SettingRow title="ORIN Version" subtitle="Local workstation build">
            <span className="font-mono text-[12px] text-ink-secondary">{health?.version ?? "0.1.0"}</span>
          </SettingRow>
          <AppUpdatesRow />
          <details className="px-4 py-2.5 text-[12px] text-ink-secondary">
            <summary className="cursor-pointer select-none font-medium text-ink-secondary hover:text-ink">
              Technical diagnostics
            </summary>
            <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-1 font-mono text-[11px] text-ink-tertiary">
              <span>Process PID: {health?.pid ?? "running"}</span>
              <span>Local port: {window.location.port || "local"}</span>
            </div>
          </details>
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
            <p className="mb-2 text-[12px] text-ink-secondary">
              ORIN automatically includes this context in every conversation so agents understand who you are, what you sell, and how to write in your voice.
            </p>
            <AboutMeSettings />
          </div>
        </SettingsRows>
      </SettingsGroup>
    </div>
  );
}
