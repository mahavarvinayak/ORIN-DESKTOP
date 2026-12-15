import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Copy, KeyRound, Loader2, Mail, ShieldCheck, Target } from "lucide-react";

import { api } from "@/state/store";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { AboutMeSettings } from "../../AboutMeSettings";
import { ChatTextSizeRow, ChatWidthRow, FontRow, SidebarToolsLayoutRow, UsageIndicatorRow } from "../../AppearanceSelectRows";
import { DisplayNameSetting } from "../../DisplayNameSetting";
import { EmailCard } from "../../EmailCard";
import { EnginesSettings } from "../../EnginesSettings";
import { LayersSection } from "../../layers/LayersSection";
import { LicenceRows } from "../../LicenceCard";
import { McpServersPanel } from "../../McpServersPanel";
import { SettingRow, SettingsGroup, SettingsRows } from "../../SettingsPrimitives";
import { ThemeRow } from "../../ThemeRow";
import { KeysPage } from "../../keys/KeysPage";
import { useLicenceState } from "@/lib/licence-state";
import { openExternalLink } from "@/lib/app-links";

export function OrinEnginesPage() {
  return (
    <div className="space-y-6">
      <EnginesSettings />
      <SettingsGroup label="API Provider Keys" block="ai-keys">
        <div className="pt-1">
          <KeysPage />
        </div>
      </SettingsGroup>
    </div>
  );
}

export function OrinEmailLinkedInPage() {
  const [composioConfigured, setComposioConfigured] = useState(false);
  const [composioKey, setComposioKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const conn = await api<{ configured: boolean }>("/api/connectors/connected");
      setComposioConfigured(Boolean(conn?.configured));
    } catch {}
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveComposioKey = async () => {
    const trimmed = composioKey.trim();
    if (!trimmed) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await api("/api/config", { method: "PUT", body: JSON.stringify({ composio: { apiKey: trimmed } }) });
      setComposioKey("");
      setStatusMsg("Composio API key saved.");
      await load();
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Failed to save key");
    } finally {
      setSaving(false);
    }
  };

  const authorizeMail = async (slug: "gmail" | "outlook") => {
    setConnecting(slug);
    setStatusMsg(null);
    try {
      const res = await api<{ redirectUrl?: string; url?: string; error?: string }>("/api/connectors/authorize", {
        method: "POST",
        body: JSON.stringify({ service: slug }),
      });
      const url = res?.redirectUrl ?? res?.url;
      if (url) await openExternalLink(url);
      else if (res?.error) setStatusMsg(res.error);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Authorization failed");
    } finally {
      setConnecting(null);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsGroup label="Universal Email via Composio" block="composio-email">
        <SettingsRows>
          <SettingRow title="Composio Status" subtitle="OAuth bridge for Gmail, Outlook, and Office 365">
            <span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-medium", composioConfigured ? "bg-success/15 text-success" : "bg-ink/10 text-ink-secondary")}>
              {composioConfigured ? "Configured" : "Not configured"}
            </span>
          </SettingRow>
          <div className="flex flex-col gap-2 px-4 py-3">
            <div className="flex gap-2">
              <input
                type="password"
                value={composioKey}
                onChange={(e) => setComposioKey(e.target.value)}
                placeholder="Paste Composio API Key (ak_...)"
                className="min-w-0 flex-1 rounded-lg border border-hairline bg-inset px-3 py-1.5 text-[13px] text-ink outline-none focus:border-accent"
              />
              <button
                type="button"
                disabled={saving || !composioKey.trim()}
                onClick={() => void saveComposioKey()}
                className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={!composioConfigured || connecting !== null}
                onClick={() => void authorizeMail("gmail")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-raised px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-raised-hover disabled:opacity-45"
              >
                {connecting === "gmail" ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />} Connect Gmail
              </button>
              <button
                type="button"
                disabled={!composioConfigured || connecting !== null}
                onClick={() => void authorizeMail("outlook")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-raised px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-raised-hover disabled:opacity-45"
              >
                {connecting === "outlook" ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />} Connect Outlook / 365
              </button>
            </div>
            {statusMsg && <p className="text-[12px] text-ink-secondary">{statusMsg}</p>}
          </div>
        </SettingsRows>
      </SettingsGroup>

      <SettingsGroup label="Direct Mailbox (Any SMTP / IMAP Domain)" block="direct-email">
        <EmailCard />
      </SettingsGroup>

      <SettingsGroup label="LinkedIn MCP & Custom MCP Servers" block="linkedin-mcp">
        <McpServersPanel />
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

export function OrinLicenseDiagnosticsPage() {
  const licence = useLicenceState(true);
  const [hwId, setHwId] = useState<string>("");
  const [keyDraft, setKeyDraft] = useState("");
  const [activating, setActivating] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [health, setHealth] = useState<{ version?: string; pid?: number } | null>(null);

  useEffect(() => {
    void api<{ hardwareId?: string }>("/api/config")
      .then((c) => { if (c?.hardwareId) setHwId(c.hardwareId); })
      .catch(() => {});
    void api<{ version?: string; pid?: number }>("/api/health")
      .then((h) => setHealth(h))
      .catch(() => {});
  }, []);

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
        setMessage({ ok: true, text: `Activated (${res.plan ?? "ORIN Pro"})` });
        setKeyDraft("");
      } else {
        setMessage({ ok: false, text: res?.error ?? `Activation status: ${res?.status ?? "invalid"}` });
      }
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Activation failed" });
    } finally {
      setActivating(false);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsGroup label="Hardware-Bound ORIN License (Ed25519)" block="orin-license">
        <SettingsRows>
          <SettingRow title="Machine Hardware ID" subtitle="Share this ID to issue a hardware-locked ORIN license key">
            <div className="flex items-center gap-2">
              <code className="rounded bg-inset px-2 py-1 font-mono text-[12px] text-ink">{hwId || "..."}</code>
              {hwId && (
                <button type="button" onClick={() => void copyText(hwId)} className="rounded-lg p-1.5 text-ink-secondary hover:bg-raised hover:text-ink" title="Copy Hardware ID">
                  <Copy size={14} />
                </button>
              )}
            </div>
          </SettingRow>
          <div className="flex flex-col gap-2 px-4 py-3">
            <label htmlFor="orin-license-key" className="text-[13px] font-medium text-ink">Activate License Key</label>
            <div className="flex gap-2">
              <input
                id="orin-license-key"
                type="text"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                placeholder="Paste ORIN1-... license key"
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
        </SettingsRows>
      </SettingsGroup>

      {licence && <LicenceRows state={licence} />}

      <SettingsGroup label="Local Server Diagnostics" block="diagnostics">
        <SettingsRows>
          <SettingRow title="ORIN Version" subtitle="Local workstation build">
            <span className="font-mono text-[12px] text-ink-secondary">{health?.version ?? "0.1.0"}</span>
          </SettingRow>
          <SettingRow title="Server Process PID" subtitle="Isolated loopback engine on port 9799">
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
