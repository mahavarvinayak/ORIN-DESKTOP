import { normalizeOpenAiCompatBaseUrl } from "../../shared/ai-provider-presets";

/** The ways a person can bring an engine the app does not ship. */
export type CustomProviderKind = "cli" | "api" | "ide" | "acp";

export const CUSTOM_PROVIDER_KINDS: ReadonlyArray<{ id: CustomProviderKind; label: string }> = [
  { id: "cli", label: "CLI binary" },
  { id: "api", label: "API endpoint" },
  { id: "ide", label: "IDE" },
  { id: "acp", label: "ACP agent" },
];

export interface CustomProviderDraft {
  displayName: string;
  kind: CustomProviderKind;
  /** The CLI binary and its arguments, for a CLI or IDE engine. */
  command: string;
  /** The OpenAI-compatible base URL, for an API endpoint. */
  baseUrl: string;
  /** The key sent to that endpoint. */
  apiKey: string;
  /** Comma- or space-separated model IDs. */
  modelIds: string;
  /** One KEY=value per line. */
  envVars: string;
}

export const EMPTY_CUSTOM_PROVIDER: CustomProviderDraft = {
  displayName: "", kind: "api", command: "", baseUrl: "", apiKey: "", modelIds: "", envVars: "",
};

export interface CustomProviderErrors {
  displayName?: string;
  command?: string;
  baseUrl?: string;
  apiKey?: string;
  modelIds?: string;
  envVars?: string;
}

export interface CustomProviderValue {
  displayName: string;
  kind: CustomProviderKind;
  command?: string;
  baseUrl?: string;
  apiKey?: string;
  models: string[];
  environment: Record<string, string>;
}

export type CustomProviderCheck =
  | { ok: true; value: CustomProviderValue }
  | { ok: false; errors: CustomProviderErrors };

/** At most this many model IDs, each this long: the server's own limit for an added endpoint. */
export const MODEL_ID_LIMITS = { count: 64, length: 200 } as const;
/** The tighter list limit for a custom CLI, IDE or ACP engine (POST /api/instances/custom). */
export const CUSTOM_MODEL_LIMITS = { count: 20, length: 200 } as const;

const CONTROL_CHARACTERS = /\p{Cc}/u;
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

export function parseModelIds(text: string): string[] {
  return [...new Set(text.split(/[,，、\s]+/).map((id) => id.trim()).filter(Boolean))];
}

export function modelIdError(ids: readonly string[], count: number = MODEL_ID_LIMITS.count): string | undefined {
  if (ids.length > count) return `Use at most ${count} model IDs.`;
  if (ids.some((id) => id.length > MODEL_ID_LIMITS.length)) return `Each model ID can be at most ${MODEL_ID_LIMITS.length} characters.`;
  return undefined;
}

/** The first word of a command, keeping a quoted path with spaces in it whole. */
export function firstCommandToken(command: string): string {
  const text = command.trim();
  if (!text) return "";
  const quote = text[0];
  if (quote === '"' || quote === "'") {
    const end = text.indexOf(quote, 1);
    return end > 0 ? text.slice(1, end) : text.slice(1);
  }
  return text.split(/\s+/)[0] ?? "";
}

/** A path the server can start: a POSIX path, a Windows drive path or a UNC share, never a bare name from PATH. */
export function isAbsoluteCliPath(command: string): boolean {
  const token = firstCommandToken(command);
  return token.startsWith("/") || /^[A-Za-z]:[\\/]/.test(token) || token.startsWith("\\\\");
}

export function baseUrlError(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return "Enter a full http or https URL, such as https://api.example.com/v1.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "Use an http or https URL.";
  if (url.username || url.password) return "Remove the user name and password from the URL.";
  if (url.search || url.hash) return "Remove the query string and fragment from the URL.";
  return undefined;
}

export type EnvVarsCheck = { ok: true; value: Record<string, string> } | { ok: false; error: string };

export function parseEnvVars(text: string): EnvVarsCheck {
  const value: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (!line || line.startsWith("#")) continue;
    const equals = line.indexOf("=");
    if (equals <= 0) return { ok: false, error: `Line ${index + 1}: use NAME=value.` };
    const name = line.slice(0, equals).trim();
    const entry = line.slice(equals + 1).trim();
    if (!ENV_NAME.test(name)) return { ok: false, error: `Line ${index + 1}: "${name}" is not a valid variable name.` };
    if (!entry) return { ok: false, error: `Line ${index + 1}: ${name} has no value.` };
    if (Object.hasOwn(value, name)) return { ok: false, error: `Line ${index + 1}: ${name} is set twice.` };
    value[name] = entry;
  }
  return { ok: true, value };
}

export function checkCustomProvider(draft: CustomProviderDraft): CustomProviderCheck {
  const errors: CustomProviderErrors = {};
  const displayName = draft.displayName.trim();
  if (!displayName) errors.displayName = "Enter a display name.";
  else if (displayName.length > 80) errors.displayName = "Use 80 characters or fewer.";
  else if (CONTROL_CHARACTERS.test(displayName)) errors.displayName = "Remove control characters.";

  const models = parseModelIds(draft.modelIds);
  const modelError = modelIdError(models, draft.kind === "api" ? MODEL_ID_LIMITS.count : CUSTOM_MODEL_LIMITS.count);
  if (modelError) errors.modelIds = modelError;

  const environment = parseEnvVars(draft.envVars);
  if (!environment.ok) errors.envVars = environment.error;

  if (draft.kind === "api") {
    const urlError = baseUrlError(draft.baseUrl);
    if (!draft.baseUrl.trim()) errors.baseUrl = "Enter a base URL.";
    else if (urlError) errors.baseUrl = urlError;
    if (!draft.apiKey.trim()) errors.apiKey = "Enter an API key.";
  } else if (draft.kind === "cli") {
    const command = draft.command.trim();
    if (!command) errors.command = "Enter the command that starts this provider.";
    else if (!isAbsoluteCliPath(command)) errors.command = "Use the full path to the CLI, such as /usr/local/bin/agent or C:\\Tools\\agent.exe.";
    else if (CONTROL_CHARACTERS.test(command)) errors.command = "Remove control characters.";
  } else {
    const urlError = baseUrlError(draft.baseUrl);
    if (!draft.baseUrl.trim()) errors.baseUrl = "Enter a base URL.";
    else if (urlError) errors.baseUrl = urlError;
    const command = draft.command.trim();
    if (command && !isAbsoluteCliPath(command)) errors.command = "Use the full path to the CLI, such as /usr/local/bin/agent or C:\\Tools\\agent.exe.";
    else if (command && CONTROL_CHARACTERS.test(command)) errors.command = "Remove control characters.";
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      displayName,
      kind: draft.kind,
      ...(draft.kind === "api"
        ? { baseUrl: normalizeOpenAiCompatBaseUrl(draft.baseUrl), apiKey: draft.apiKey.trim() }
        : { ...(draft.command.trim() ? { command: draft.command.trim() } : {}), ...(draft.kind !== "cli" ? { baseUrl: draft.baseUrl.trim() } : {}) }),
      models,
      environment: environment.ok ? environment.value : {},
    },
  };
}

/** The config.json entry for a CLI or IDE provider, which the server only reads at boot. */
export function customProviderConfig(value: CustomProviderValue): Record<string, unknown> {
  return {
    driver: "customAcp",
    displayName: value.displayName,
    ...(Object.keys(value.environment).length ? { environment: value.environment } : {}),
    config: {
      ...(value.command ? { cli: value.command } : {}),
      ...(value.baseUrl ? { baseUrl: value.baseUrl } : {}),
    },
  };
}

/** The body POST /api/instances/custom takes for a CLI, IDE or ACP engine; null for an API endpoint. */
export interface CustomInstanceRequest {
  kind: "cli" | "ide" | "acp";
  name: string;
  command?: string;
  baseUrl?: string;
  models: string[];
  env?: Record<string, string>;
}

export function isCustomEngineInstance(instance: { instanceId: string; driverKind: string }): boolean {
  return instance.driverKind === "customAcp" && instance.instanceId.startsWith("custom-");
}

export function customInstanceRequest(value: CustomProviderValue): CustomInstanceRequest | null {
  if (value.kind === "api") return null;
  return {
    kind: value.kind,
    name: value.displayName,
    ...(value.command ? { command: value.command } : {}),
    ...(value.baseUrl ? { baseUrl: value.baseUrl } : {}),
    models: value.models,
    ...(Object.keys(value.environment).length ? { env: value.environment } : {}),
  };
}
