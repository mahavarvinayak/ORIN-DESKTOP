import { useCallback, useEffect, useRef, useState } from "react";
import { Check, KeyRound, Plus, RefreshCw } from "lucide-react";
import { InstanceProviderMark } from "@/components/ProviderIcons";
import { cn } from "@/lib/cn";
import { serverFetch } from "@/lib/relay-server";
import { installCommandFor, type EngineInstall } from "@/state/engine-install";
import { FIELD_CLASS, PRIMARY_BUTTON, QUIET_BUTTON, Spinner, StepActions, StepHeading } from "./step-ui";

const API_KEY_PRESETS = [
  { id: "openai", label: "OpenAI", url: "https://api.openai.com/v1", defaultModel: "gpt-4o", placeholder: "sk-..." },
  { id: "openrouter", label: "OpenRouter", url: "https://openrouter.ai/api/v1", defaultModel: "anthropic/claude-sonnet-4", placeholder: "sk-or-v1-..." },
  { id: "gemini", label: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", defaultModel: "gemini-2.5-pro", placeholder: "AIza..." },
  { id: "groq", label: "Groq", url: "https://api.groq.com/openai/v1", defaultModel: "llama-3.3-70b-versatile", placeholder: "gsk_..." },
  { id: "deepseek", label: "DeepSeek", url: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", placeholder: "sk-..." },
  { id: "custom", label: "Custom OpenAI-Compatible", url: "", defaultModel: "", placeholder: "sk-..." },
] as const;

export const AGENT_PROVIDERS = [
  { id: "claude", name: "Claude", maker: "Anthropic" },
  { id: "codex", name: "Codex", maker: "OpenAI" },
  { id: "opencode", name: "OpenCode", maker: "Open source" },
  { id: "antigravity", name: "Antigravity", maker: "Google" },
  { id: "freebuff", name: "Freebuff", maker: "Free tier" },
  { id: "other", name: "Other ways", maker: "Bring your own model" },
] as const;

export type AgentProviderId = (typeof AGENT_PROVIDERS)[number]["id"];

export function agentProviderName(id: string | undefined): string | null {
  return AGENT_PROVIDERS.find((provider) => provider.id === id)?.name ?? null;
}

export function agentProviderForDriver(driverKind: string): AgentProviderId {
  switch (driverKind) {
    case "claudeAgent": return "claude";
    case "codex": return "codex";
    case "opencodeGo": return "opencode";
    case "antigravityAgent": return "antigravity";
    case "freebuff": return "freebuff";
    default: return "other";
  }
}

/** What the agent step reads of `GET /api/instances`: enough to group, mark and connect each AI. */
export interface AgentInstance {
  instanceId: string;
  driverKind: string;
  displayName: string;
  access?: "subscription" | "custom" | "api";
  snapshot: {
    state: "available" | "unavailable";
    authenticated?: boolean;
    unverified?: true;
    reason?: string;
    accountEmail?: string;
  };
  install?: EngineInstall;
}

export type AgentGroup = "ready" | "sign-in" | "missing";

export function agentGroup(instance: AgentInstance): AgentGroup {
  if (instance.snapshot.state !== "available") return "missing";
  if (instance.snapshot.unverified === true) return "sign-in";
  if (instance.driverKind === "clineAgent") return instance.snapshot.authenticated === true ? "ready" : "sign-in";
  return instance.access === "custom" || instance.snapshot.authenticated !== false ? "ready" : "sign-in";
}

const GROUPS = [
  { id: "ready", title: "Ready to use" },
  { id: "sign-in", title: "Installed, needs sign-in" },
  { id: "missing", title: "Not installed" },
] as const;

export interface AgentSelection {
  instanceId: string;
  provider: AgentProviderId;
  name: string;
}

export interface AgentStepProps {
  provider: AgentProviderId | null;
  instanceId?: string | null;
  onSelect: (selection: AgentSelection) => void;
  onNext: () => void;
  onSkip: () => void;
  onBack?: () => void;
}

type ListState =
  | { kind: "loading" }
  | { kind: "loaded"; instances: AgentInstance[] }
  | { kind: "error"; message: string };

type TestState =
  | { kind: "idle" }
  | { kind: "testing" }
  | { kind: "passed"; message: string }
  | { kind: "failed"; message: string }
  | { kind: "not-wired"; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function messageOf(body: unknown): string | null {
  if (!isRecord(body)) return null;
  if (typeof body.error === "string") return body.error;
  if (isRecord(body.errors)) {
    for (const value of Object.values(body.errors)) {
      if (typeof value === "string") return value;
    }
  }
  return null;
}

function parseInstall(value: unknown): EngineInstall | undefined {
  if (!isRecord(value)) return undefined;
  const install: EngineInstall = {};
  if (typeof value.signInCommand === "string") install.signInCommand = value.signInCommand;
  if (isRecord(value.command)) {
    const command: EngineInstall["command"] = {};
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const line = value.command[platform];
      if (typeof line === "string") command[platform] = line;
    }
    if (Object.keys(command).length > 0) install.command = command;
  }
  return Object.keys(install).length > 0 ? install : undefined;
}

function parseInstance(value: unknown): AgentInstance | null {
  if (!isRecord(value)) return null;
  const { instanceId, driverKind, displayName } = value;
  if (typeof instanceId !== "string" || typeof driverKind !== "string" || typeof displayName !== "string") return null;
  const snapshot = isRecord(value.snapshot) ? value.snapshot : {};
  const account = isRecord(snapshot.account) ? snapshot.account : null;
  const access = value.access === "subscription" || value.access === "custom" || value.access === "api" ? value.access : undefined;
  const install = parseInstall(value.install);
  return {
    instanceId,
    driverKind,
    displayName,
    ...(access ? { access } : {}),
    snapshot: {
      state: snapshot.state === "available" ? "available" : "unavailable",
      ...(typeof snapshot.authenticated === "boolean" ? { authenticated: snapshot.authenticated } : {}),
      ...(snapshot.unverified === true ? { unverified: true } : {}),
      ...(typeof snapshot.reason === "string" ? { reason: snapshot.reason } : {}),
      ...(account && typeof account.email === "string" ? { accountEmail: account.email } : {}),
    },
    ...(install ? { install } : {}),
  };
}

function instancesOf(body: unknown): AgentInstance[] | null {
  if (!isRecord(body) || !Array.isArray(body.instances)) return null;
  return body.instances.map(parseInstance).filter((instance): instance is AgentInstance => instance !== null);
}

function statusLine(instance: AgentInstance): string {
  switch (agentGroup(instance)) {
    case "ready": return instance.snapshot.accountEmail ?? "Ready";
    case "sign-in": return instance.snapshot.unverified ? "Installed, sign-in not confirmed" : "Installed, sign-in needed";
    case "missing": return instance.snapshot.reason ?? "Not installed";
  }
}

export function AgentStep({ provider, instanceId = null, onSelect, onNext, onSkip, onBack }: AgentStepProps) {
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [connectOpen, setConnectOpen] = useState(false);
  const [apiPanelOpen, setApiPanelOpen] = useState(false);
  const [apiPresetId, setApiPresetId] = useState<(typeof API_KEY_PRESETS)[number]["id"]>("openai");
  const [apiName, setApiName] = useState("OpenAI");
  const [apiUrl, setApiUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [apiModel, setApiModel] = useState("gpt-4o");
  const [apiBusy, setApiBusy] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [apiSuccess, setApiSuccess] = useState<string | null>(null);
  const listRequest = useRef(0);
  const testRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++listRequest.current;
    setList({ kind: "loading" });
    try {
      const response = await serverFetch("/api/instances?fresh=1", { signal: AbortSignal.timeout(15_000) });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (request !== listRequest.current) return;
      if (!response.ok) {
        setList({ kind: "error", message: messageOf(body) ?? `The server answered ${response.status}.` });
        return;
      }
      const instances = instancesOf(body);
      if (!instances) {
        setList({ kind: "error", message: "The server's answer didn't list any AIs." });
        return;
      }
      setList({ kind: "loaded", instances });
    } catch {
      if (request !== listRequest.current) return;
      setList({ kind: "error", message: "Couldn't reach the server. Check your connection and try again." });
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      listRequest.current++;
      testRequest.current++;
    };
  }, [load]);

  const instances = list.kind === "loaded" ? list.instances : [];
  const selected = instances.find((instance) => instance.instanceId === instanceId) ?? null;

  useEffect(() => {
    testRequest.current++;
    setTest({ kind: "idle" });
    setConnectOpen(false);
  }, [instanceId]);

  const sendTest = async () => {
    if (!selected || test.kind === "testing") return;
    const request = ++testRequest.current;
    setTest({ kind: "testing" });
    try {
      const response = await serverFetch(`/api/instances/${encodeURIComponent(selected.instanceId)}/check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(120_000),
      });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (request !== testRequest.current) return;
      if (isRecord(body)) {
        if (body.ok === true) {
          setTest({ kind: "passed", message: `${selected.displayName} answered the test message.` });
          return;
        }
        if (body.ok === false) {
          setTest({ kind: "failed", message: typeof body.error === "string" ? body.error : `${selected.displayName} didn't answer the test message.` });
          return;
        }
        if (body.ok === null) {
          setTest({ kind: "not-wired", message: `${selected.displayName} can't answer a test message yet.` });
          return;
        }
      }
      setTest({ kind: "failed", message: messageOf(body) ?? `The server answered ${response.status} without a test result.` });
    } catch {
      if (request !== testRequest.current) return;
      setTest({ kind: "failed", message: "Couldn't reach the server. Check your connection and try again." });
    }
  };

  const selectPreset = (presetId: (typeof API_KEY_PRESETS)[number]["id"]) => {
    setApiPresetId(presetId);
    const preset = API_KEY_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      setApiName(preset.id === "custom" ? "Custom API" : preset.label);
      setApiUrl(preset.url);
      setApiModel(preset.defaultModel);
    }
    setApiError(null);
  };

  const connectApiKey = async () => {
    const trimmedName = apiName.trim();
    const trimmedUrl = apiUrl.trim();
    const trimmedKey = apiKey.trim();
    if (!trimmedName || !trimmedUrl || !trimmedKey) {
      setApiError("Enter provider name, base URL, and API key.");
      return;
    }
    setApiBusy(true);
    setApiError(null);
    setApiSuccess(null);
    try {
      const response = await serverFetch("/api/instances/openai-compat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          displayName: trimmedName,
          url: trimmedUrl,
          key: trimmedKey,
          ...(apiModel.trim() ? { models: [apiModel.trim()] } : {}),
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setApiError(messageOf(body) ?? `Could not add API key (${response.status}).`);
        return;
      }
      const newId = isRecord(body) && typeof body.instanceId === "string" ? body.instanceId : null;
      setApiKey("");
      setApiSuccess(`Connected ${trimmedName}!`);
      setApiPanelOpen(false);
      await load();
      if (newId) {
        onSelect({ instanceId: newId, provider: "other", name: trimmedName });
      }
    } catch {
      setApiError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setApiBusy(false);
    }
  };

  const connectCommand = selected
    ? agentGroup(selected) === "missing"
      ? installCommandFor(selected.install)
      : selected.install?.signInCommand ?? null
    : null;
  const connectHint = selected
    ? agentGroup(selected) === "missing"
      ? "Install this AI, then check again."
      : "Sign in to this AI, then check again."
    : "";

  return (
    <section aria-labelledby="orin-step-agent-title">
      <StepHeading
        id="orin-step-agent-title"
        title="Choose your agent"
        body="Pick the AI that will run your work. You can add more later in Settings."
      />

      {/* Quick Connect via API Key (Zero CLI required) */}
      <div className="mt-5 rounded-xl border border-hairline bg-card p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-panel text-accent">
              <KeyRound size={15} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-ink">Connect with an API Key</p>
              <p className="text-[11px] text-ink-tertiary">OpenAI, OpenRouter, Gemini, Groq, DeepSeek, or any custom endpoint — no CLI needed.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setApiPanelOpen((v) => !v); setApiError(null); }}
            className={QUIET_BUTTON}
          >
            <Plus size={14} aria-hidden="true" />
            {apiPanelOpen ? "Close" : "Add API Key"}
          </button>
        </div>

        {apiSuccess ? (
          <p role="status" className="mt-2.5 text-[12px] text-success">{apiSuccess}</p>
        ) : null}

        {apiPanelOpen ? (
          <div className="mt-3.5 space-y-3 border-t border-hairline pt-3.5">
            <div className="flex flex-wrap gap-1.5">
              {API_KEY_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => selectPreset(preset.id)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors",
                    apiPresetId === preset.id
                      ? "border-accent bg-accent/15 text-ink"
                      : "border-hairline bg-panel text-ink-secondary hover:text-ink",
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="orin-api-name" className="text-[12px] font-medium text-ink">Display Name</label>
                <input
                  id="orin-api-name"
                  type="text"
                  value={apiName}
                  onChange={(e) => setApiName(e.target.value)}
                  placeholder="OpenAI"
                  className={FIELD_CLASS}
                />
              </div>
              <div>
                <label htmlFor="orin-api-model" className="text-[12px] font-medium text-ink">Default Model (optional)</label>
                <input
                  id="orin-api-model"
                  type="text"
                  value={apiModel}
                  onChange={(e) => setApiModel(e.target.value)}
                  placeholder="gpt-4o"
                  className={FIELD_CLASS}
                />
              </div>
            </div>

            <div>
              <label htmlFor="orin-api-url" className="text-[12px] font-medium text-ink">Base URL</label>
              <input
                id="orin-api-url"
                type="url"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className={FIELD_CLASS}
              />
            </div>

            <div>
              <label htmlFor="orin-api-key" className="text-[12px] font-medium text-ink">API Key</label>
              <input
                id="orin-api-key"
                type="password"
                value={apiKey}
                autoComplete="off"
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={API_KEY_PRESETS.find((p) => p.id === apiPresetId)?.placeholder ?? "sk-..."}
                className={FIELD_CLASS}
              />
            </div>

            {apiError ? <p role="alert" className="text-[12px] text-danger">{apiError}</p> : null}

            <div className="flex justify-end">
              <button
                type="button"
                disabled={apiBusy || !apiKey.trim() || !apiUrl.trim()}
                onClick={() => void connectApiKey()}
                className={PRIMARY_BUTTON}
              >
                {apiBusy ? <><Spinner />Connecting…</> : "Save & Select API"}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="mt-5 flex items-center justify-between gap-3">
        <p className="text-[12px] leading-4 text-ink-tertiary">Detected CLIs & local engines on this computer</p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={list.kind === "loading"}
          className="flex items-center gap-1.5 rounded-full px-2 py-1 text-[12px] text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
        >
          <RefreshCw size={12} className={list.kind === "loading" ? "animate-spin" : ""} aria-hidden="true" />
          {list.kind === "loading" ? "Checking…" : "Check again"}
        </button>
      </div>

      {list.kind === "loading" ? (
        <p role="status" data-agent-loading className="mt-3 flex items-center gap-2 text-[13px] text-ink-secondary">
          <Spinner />
          Looking for AIs on this computer…
        </p>
      ) : null}

      {list.kind === "error" ? (
        <div data-agent-error role="alert" className="mt-3 rounded-lg border border-hairline px-3 py-2 text-[13px] leading-[18px] text-danger">
          <p>{list.message}</p>
          <button type="button" className={cn(QUIET_BUTTON, "mt-2")} onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : null}

      {list.kind === "loaded" && list.instances.length === 0 ? (
        <div data-agent-empty className="mt-3 rounded-lg border border-hairline px-3 py-3 text-[13px] leading-[18px] text-ink-secondary">
          <p>No AIs found on this computer yet.</p>
          <button type="button" className={cn(QUIET_BUTTON, "mt-2")} onClick={() => void load()}>
            Check again
          </button>
        </div>
      ) : null}

      {list.kind === "loaded" && list.instances.length > 0 ? (
        <div className="mt-4 space-y-5">
          {GROUPS.map((group) => {
            const rows = list.instances
              .filter((instance) => agentGroup(instance) === group.id)
              .sort((a, b) => a.displayName.localeCompare(b.displayName));
            if (rows.length === 0) return null;
            return (
              <section key={group.id} aria-labelledby={`orin-agent-group-${group.id}`}>
                <h2 id={`orin-agent-group-${group.id}`} className="text-[12px] font-medium uppercase tracking-wide text-ink-tertiary">
                  {group.title}
                </h2>
                <div role="group" aria-label={group.title} className="mt-2 grid grid-cols-1 gap-2">
                  {rows.map((instance) => {
                    const isSelected = instance.instanceId === instanceId;
                    return (
                      <button
                        key={instance.instanceId}
                        type="button"
                        data-agent-instance={instance.instanceId}
                        aria-pressed={isSelected}
                        onClick={() => onSelect({
                          instanceId: instance.instanceId,
                          provider: agentProviderForDriver(instance.driverKind),
                          name: instance.displayName,
                        })}
                        className={cn(
                          "flex min-h-16 items-center gap-3 rounded-xl border px-3 py-2.5 text-start transition-colors focus-visible:outline-2 focus-visible:outline-focus",
                          isSelected ? "border-accent bg-accent/10" : "border-hairline hover:bg-ink/[0.04]",
                        )}
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-hairline/60 bg-panel">
                          <InstanceProviderMark instance={{ driverKind: instance.driverKind }} size={20} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-medium text-ink">{instance.displayName}</span>
                          <span className="mt-0.5 block truncate text-[12px] leading-4 text-ink-tertiary">{statusLine(instance)}</span>
                        </span>
                        <Check className={cn("size-4 shrink-0 text-accent", isSelected ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}

      <div className="mt-5 rounded-xl border border-hairline px-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-ink">Test message</p>
            <p className="mt-0.5 text-[12px] leading-4 text-ink-tertiary">
              {selected ? selected.displayName : "Choose an AI above first."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={QUIET_BUTTON}
              onClick={() => void sendTest()}
              disabled={!selected || test.kind === "testing"}
              aria-busy={test.kind === "testing"}
            >
              {test.kind === "testing" ? <span className="flex items-center gap-2"><Spinner />Testing…</span> : "Test message"}
            </button>
            <button
              type="button"
              className={QUIET_BUTTON}
              onClick={() => setConnectOpen((open) => !open)}
              disabled={!selected}
              aria-expanded={connectOpen}
            >
              Connect
            </button>
          </div>
        </div>

        {test.kind === "passed" ? <p role="status" data-test-state="passed" className="mt-3 text-[13px] leading-[18px] text-success">{test.message}</p> : null}
        {test.kind === "failed" ? <p role="alert" data-test-state="failed" className="mt-3 text-[13px] leading-[18px] text-danger">{test.message}</p> : null}
        {test.kind === "not-wired" ? <p role="status" data-test-state="not-wired" className="mt-3 text-[13px] leading-[18px] text-ink-secondary">{test.message}</p> : null}

        {connectOpen && selected ? (
          <div data-agent-connect="" className="mt-3 rounded-lg bg-ink/[0.04] px-3 py-2 text-[13px] leading-[18px] text-ink-secondary">
            <p>{connectHint}</p>
            {connectCommand ? <code className="mt-1.5 block overflow-x-auto rounded bg-panel px-2 py-1.5 font-mono text-[12px] text-ink">{connectCommand}</code> : null}
          </div>
        ) : null}
      </div>

      <StepActions>
        {onBack ? <button type="button" className={QUIET_BUTTON} onClick={onBack}>Back</button> : null}
        <button type="button" className={PRIMARY_BUTTON} onClick={onNext} disabled={provider === null && instanceId === null}>Continue</button>
        <button type="button" className={QUIET_BUTTON} onClick={onSkip}>Skip</button>
      </StepActions>
    </section>
  );
}
