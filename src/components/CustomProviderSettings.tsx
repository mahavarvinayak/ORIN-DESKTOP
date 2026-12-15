import { useState } from "react";
import { Check, Loader2, Pencil, Plus, Trash2, TriangleAlert, X } from "lucide-react";

import { api, type InstanceInfo } from "@/state/store";
import { useStoreActions, useStoreSelector } from "@/state/store-select";
import { addedServers } from "@/lib/openai-compat-endpoints";
import { cn } from "@/lib/cn";
import {
  CUSTOM_PROVIDER_KINDS,
  EMPTY_CUSTOM_PROVIDER,
  baseUrlError,
  checkCustomProvider,
  customInstanceRequest,
  isCustomEngineInstance,
  modelIdError,
  parseEnvVars,
  parseModelIds,
  type CustomProviderDraft,
  type CustomProviderErrors,
} from "@/lib/custom-provider";
import { Select } from "./Select";

const INPUT = "w-full rounded-lg border border-hairline/40 bg-inset px-3 py-2 text-[13px] text-ink placeholder:text-ink-secondary focus:outline-none disabled:opacity-50";
const LABEL = "flex flex-col gap-1 text-[12px] leading-4 text-ink-secondary";
const FIELD_ERROR = "text-[12px] leading-4 text-danger";
const NOTE = "text-[12px] leading-4 text-ink-secondary";

function messageOf(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : String(cause);
}

function FieldError({ children }: { children?: string }) {
  return children ? <p role="alert" className={FIELD_ERROR}>{children}</p> : null;
}

interface EditDraft {
  instanceId: string;
  mode: "api" | "custom";
  displayName: string;
  url: string;
  apiKey: string;
  modelIds: string;
  envVars: string;
}

/** Adds a custom engine (an OpenAI-compatible server, a CLI, an IDE or an ACP agent), and edits or removes the ones
 * added before. */
export function CustomProviderSettings() {
  const { dispatch, refreshInstances } = useStoreActions();
  const instances = useStoreSelector((state) => state.instances);
  const servers = addedServers(instances);
  const customEngines = instances.filter(isCustomEngineInstance);
  const added = [
    ...servers.map((server) => ({ instanceId: server.instanceId, displayName: server.displayName, mode: "api" as const, url: server.url, managedModels: server.managedModels })),
    ...customEngines.map((engine) => ({ instanceId: engine.instanceId, displayName: engine.displayName, mode: "custom" as const, url: undefined, managedModels: undefined })),
  ];
  const [draft, setDraft] = useState<CustomProviderDraft>(EMPTY_CUSTOM_PROVIDER);
  const [errors, setErrors] = useState<CustomProviderErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<EditDraft | null>(null);

  const apply = async (answer: { instances?: unknown }) => {
    if (Array.isArray(answer.instances)) {
      dispatch({ type: "instances", instances: answer.instances as InstanceInfo[] });
      return;
    }
    await refreshInstances({ reportErrors: true });
  };

  const field = (patch: Partial<CustomProviderDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const next: CustomProviderErrors = { ...current };
      for (const key of Object.keys(patch) as Array<keyof CustomProviderDraft>) {
        if (key === "kind") {
          delete next.command;
          delete next.baseUrl;
          delete next.apiKey;
        }
        if (key in next) delete next[key as keyof CustomProviderErrors];
      }
      return next;
    });
    setServerError(null);
  };

  const submit = () => {
    if (busy) return;
    const checked = checkCustomProvider(draft);
    if (!checked.ok) {
      setErrors(checked.errors);
      setServerError(null);
      return;
    }
    setErrors({});
    setServerError(null);
    const custom = checked.value.kind === "api" ? null : customInstanceRequest(checked.value);
    if (!custom && checked.value.kind !== "api") return;
    setBusy(true);
    const request = checked.value.kind === "api"
      ? {
          path: "/api/instances/openai-compat",
          body: {
            displayName: checked.value.displayName,
            url: checked.value.baseUrl,
            key: checked.value.apiKey,
            ...(checked.value.models.length ? { models: checked.value.models } : {}),
          },
        }
      : { path: "/api/instances/custom", body: custom };
    api(request.path, { method: "POST", body: JSON.stringify(request.body) })
      .then(async (answer) => {
        await apply(answer);
        setDraft(EMPTY_CUSTOM_PROVIDER);
      })
      .catch((cause: unknown) => setServerError(messageOf(cause)))
      .finally(() => setBusy(false));
  };

  const save = (edit: EditDraft) => {
    if (busy) return;
    const name = edit.displayName.trim();
    if (!name) {
      setServerError("Enter a display name.");
      return;
    }
    if (edit.mode === "custom") {
      const env = parseEnvVars(edit.envVars);
      if (!env.ok) {
        setServerError(env.error);
        return;
      }
      setBusy(true);
      setServerError(null);
      api(`/api/instances/${encodeURIComponent(edit.instanceId)}`, {
        method: "PATCH",
        body: JSON.stringify({ displayName: name, ...(edit.envVars.trim() ? { env: env.value } : {}) }),
      })
        .then(async (answer) => {
          await apply(answer);
          setEditing(null);
        })
        .catch((cause: unknown) => setServerError(messageOf(cause)))
        .finally(() => setBusy(false));
      return;
    }
    const models = parseModelIds(edit.modelIds);
    const urlError = baseUrlError(edit.url);
    const modelsError = modelIdError(models);
    if (urlError || modelsError) {
      setServerError(urlError ?? modelsError ?? null);
      return;
    }
    setBusy(true);
    setServerError(null);
    api(`/api/instances/${encodeURIComponent(edit.instanceId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        displayName: name,
        url: edit.url.trim(),
        models,
        ...(edit.apiKey.trim() ? { apiKey: edit.apiKey.trim() } : {}),
      }),
    })
      .then(async (answer) => {
        await apply(answer);
        setEditing(null);
      })
      .catch((cause: unknown) => setServerError(messageOf(cause)))
      .finally(() => setBusy(false));
  };

  const remove = (instanceId: string) => {
    if (busy) return;
    setBusy(true);
    setServerError(null);
    api(`/api/instances/${encodeURIComponent(instanceId)}`, { method: "DELETE" })
      .then(async (answer) => {
        await apply(answer);
        if (editing?.instanceId === instanceId) setEditing(null);
      })
      .catch((cause: unknown) => setServerError(messageOf(cause)))
      .finally(() => setBusy(false));
  };

  return (
    <section data-custom-providers="" className="flex min-w-0 flex-col gap-3 px-4">
      <div>
        <h2 className="text-[15px] font-medium text-ink">Custom providers</h2>
        <p className={cn(NOTE, "mt-1 max-w-lg")}>Bring an engine the app does not ship: an OpenAI-compatible server, a CLI agent or an IDE.</p>
      </div>
      <form
        data-custom-provider-form=""
        className="flex flex-col gap-2 rounded-xl border border-hairline/40 p-3"
        onSubmit={(event) => { event.preventDefault(); submit(); }}
      >
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={LABEL}>
            Display name
            <input
              name="displayName"
              value={draft.displayName}
              onChange={(event) => field({ displayName: event.target.value })}
              placeholder="My provider"
              disabled={busy}
              className={INPUT}
            />
            <FieldError>{errors.displayName}</FieldError>
          </label>
          <label className={LABEL}>
            Kind
            <Select name="kind" value={draft.kind} onChange={(event) => field({ kind: CUSTOM_PROVIDER_KINDS.find((kind) => kind.id === event.target.value)?.id ?? "api" })} disabled={busy}>
              {CUSTOM_PROVIDER_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.label}</option>)}
            </Select>
          </label>
        </div>
        {draft.kind === "api" ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className={LABEL}>
              Base URL
              <input
                name="baseUrl"
                value={draft.baseUrl}
                onChange={(event) => field({ baseUrl: event.target.value })}
                placeholder="https://api.example.com/v1"
                spellCheck={false}
                disabled={busy}
                className={cn(INPUT, "font-mono")}
              />
              <FieldError>{errors.baseUrl}</FieldError>
            </label>
            <label className={LABEL}>
              API key
              <input
                name="apiKey"
                type="password"
                value={draft.apiKey}
                onChange={(event) => field({ apiKey: event.target.value })}
                placeholder="sk-…"
                autoComplete="off"
                disabled={busy}
                className={INPUT}
              />
              <FieldError>{errors.apiKey}</FieldError>
            </label>
          </div>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {draft.kind !== "cli" && (
                <label className={LABEL}>
                  Base URL
                  <input
                    name="baseUrl"
                    value={draft.baseUrl}
                    onChange={(event) => field({ baseUrl: event.target.value })}
                    placeholder="https://127.0.0.1:8080"
                    spellCheck={false}
                    disabled={busy}
                    className={cn(INPUT, "font-mono")}
                  />
                  <FieldError>{errors.baseUrl}</FieldError>
                </label>
              )}
              <label className={LABEL}>
                Command{draft.kind === "cli" ? "" : " (optional)"}
                <input
                  name="command"
                  value={draft.command}
                  onChange={(event) => field({ command: event.target.value })}
                  placeholder="/usr/local/bin/my-agent acp"
                  spellCheck={false}
                  disabled={busy}
                  className={cn(INPUT, "font-mono")}
                />
                <FieldError>{errors.command}</FieldError>
              </label>
            </div>
            <label className={LABEL}>
              Environment variables
              <textarea
                name="envVars"
                value={draft.envVars}
                onChange={(event) => field({ envVars: event.target.value })}
                placeholder={"MY_AGENT_TOKEN=…\nMY_AGENT_HOME=/opt/my-agent"}
                rows={2}
                spellCheck={false}
                disabled={busy}
                className={cn(INPUT, "font-mono")}
              />
              <FieldError>{errors.envVars}</FieldError>
            </label>
          </>
        )}
        <label className={LABEL}>
          Model IDs
          <input
            name="modelIds"
            value={draft.modelIds}
            onChange={(event) => field({ modelIds: event.target.value })}
            placeholder="model-one, model-two"
            spellCheck={false}
            disabled={busy}
            className={cn(INPUT, "font-mono")}
          />
          <FieldError>{errors.modelIds}</FieldError>
        </label>
        {serverError && (
          <div role="alert" className="flex gap-1.5 rounded-lg border border-warning/25 bg-warning/10 px-2.5 py-2 text-[12px] leading-relaxed text-warning">
            <TriangleAlert size={13} className="mt-0.5 shrink-0" />
            <span>{serverError}</span>
          </div>
        )}
        <div className="flex justify-end">
          <button type="submit" disabled={busy} className="ui-button flex items-center gap-1.5">
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
            {busy ? "Saving…" : "Add provider"}
          </button>
        </div>
      </form>

      <div className="flex flex-col gap-1.5">
        <h3 className="text-[13px] font-medium text-ink">Added providers</h3>
        {added.length === 0 && <p className={NOTE}>No custom providers added yet.</p>}
        {added.map((server) => (
          <div key={server.instanceId} data-custom-provider={server.instanceId} className="rounded-lg border border-hairline/40 px-3 py-2">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] leading-5 text-ink">{server.displayName}</div>
                {server.url && <div className="truncate font-mono text-[11px] leading-4 text-ink-secondary">{server.url}</div>}
              </div>
              <button
                type="button"
                onClick={() => setEditing(editing?.instanceId === server.instanceId ? null : {
                  instanceId: server.instanceId, mode: server.mode, displayName: server.displayName, url: server.url ?? "",
                  apiKey: "", modelIds: (server.managedModels ?? []).join(", "), envVars: "",
                })}
                disabled={busy}
                aria-label={`Edit ${server.displayName}`}
                aria-expanded={editing?.instanceId === server.instanceId}
                className="ui-icon-button shrink-0"
              >
                <Pencil size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => remove(server.instanceId)}
                disabled={busy}
                aria-label={`Remove ${server.displayName}`}
                className="ui-icon-button shrink-0 hover:bg-danger/10 hover:text-danger"
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </div>
            {editing?.instanceId === server.instanceId && (
              <div data-custom-provider-edit="" className="mt-2 flex flex-col gap-1.5">
                <label className={LABEL}>
                  Display name
                  <input name="editDisplayName" value={editing.displayName} onChange={(event) => setEditing({ ...editing, displayName: event.target.value })} disabled={busy} className={INPUT} />
                </label>
                {editing.mode === "api" ? (
                  <>
                    <label className={LABEL}>
                      Base URL
                      <input name="editUrl" value={editing.url} onChange={(event) => setEditing({ ...editing, url: event.target.value })} spellCheck={false} disabled={busy} className={cn(INPUT, "font-mono")} />
                    </label>
                    <label className={LABEL}>
                      API key
                      <input name="editApiKey" type="password" value={editing.apiKey} onChange={(event) => setEditing({ ...editing, apiKey: event.target.value })} placeholder="Keep the saved key" autoComplete="off" disabled={busy} className={INPUT} />
                    </label>
                    <label className={LABEL}>
                      Model IDs
                      <input name="editModelIds" value={editing.modelIds} onChange={(event) => setEditing({ ...editing, modelIds: event.target.value })} spellCheck={false} disabled={busy} className={cn(INPUT, "font-mono")} />
                    </label>
                  </>
                ) : (
                  <label className={LABEL}>
                    Environment variables
                    <textarea name="editEnvVars" value={editing.envVars} onChange={(event) => setEditing({ ...editing, envVars: event.target.value })} placeholder={"Keep the saved environment, or add NAME=value lines\nMY_AGENT_TOKEN=…"} rows={2} spellCheck={false} disabled={busy} className={cn(INPUT, "font-mono")} />
                  </label>
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditing(null)} disabled={busy} className="rounded-lg px-3 py-1.5 text-[13px] text-ink-secondary hover:bg-raised/50 hover:text-ink disabled:opacity-50">
                    <X size={13} aria-hidden="true" /> Cancel
                  </button>
                  <button type="button" onClick={() => save(editing)} disabled={busy} className="ui-button flex items-center gap-1.5">
                    {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
