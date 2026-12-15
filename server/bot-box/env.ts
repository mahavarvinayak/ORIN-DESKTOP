// The environment a boxed process gets: an allow-list, never the server's whole environment. The drivers already strip
// the workspace credentials and every ORIN_CLOUD_ setting before a spawn (server/config.ts stripWorkspaceCredentialEnv);
// this is the second gate, applied at the box boundary, so a name a driver forgot never reaches a bot's shell.

/** Names a bot's engine, its tools and the proxies ORIN starts inside the box may read. */
export const BOX_ENV_NAMES: ReadonlySet<string> = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "HOSTNAME", "PWD",
  "LANG", "LANGUAGE", "TZ", "TERM", "COLORTERM", "TMPDIR", "NO_COLOR", "FORCE_COLOR", "CI", "DEBUG",
  "NODE_ENV", "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "NODE_USE_ENV_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "DISPLAY", "WAYLAND_DISPLAY",
  "AGENT_BROWSER_EXECUTABLE_PATH", "BROWSER", "BASH_MAX_TIMEOUT_MS", "ELECTRON_RUN_AS_NODE", "PYTHONUNBUFFERED", "PYTHONDONTWRITEBYTECODE",
  "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL",
  // Antigravity's native CLI keeps each profile's Google sign-in in that profile's own file only while this is set
  // (server/drivers/antigravity-acp.ts sets a fixed value); without it, it waits on an OS keyring the box does not have.
  "SSH_CONNECTION",
  // The engines' own telemetry opt-outs, set while usage data is off.
  "QWEN_TELEMETRY_ENABLED", "QWEN_USAGE_STATISTICS_ENABLED",
]);

/** The one SSH_CONNECTION value a box may see (server/drivers/antigravity-acp.ts starts the native CLI with it). */
export const BOX_SSH_CONNECTION = "127.0.0.1 0 127.0.0.1 0";

/** ORIN's own variables a boxed process reads: what the harness sets for a bot's engine, its hooks and the MCP
 * proxies it starts. Security: no other `ORIN_` name passes, whatever the operator set on the server (an SMTP URL, a
 * token); env.test.ts lists every `ORIN_` name the server knows, so a new one needs a decision. */
export const BOX_ENV_ORIN_NAMES: ReadonlySet<string> = new Set([
  "ORIN_HARNESS_URL", "ORIN_BOT_ID", "ORIN_THREAD_ID", "ORIN_COMMS_TOKEN", "ORIN_EXTERNAL_RUNTIME",
  "ORIN_CHIEF_OF_STAFF", "ORIN_BOT", "ORIN_SKILL_AUTHORING_ENABLED", "ORIN_SKILL_BURGER", "ORIN_MEMORY_ENABLED", "ORIN_SHARED_COMPUTERS_ENABLED",
  "ORIN_VOICE_NOTES", "ORIN_SPEECH", "ORIN_X_RESEARCH", "ORIN_RESEARCH", "ORIN_TEAM_PEOPLE", "ORIN_TEAM_BOARD", "ORIN_COMPUTER_SELECTION", "ORIN_ROOM",
  "ORIN_IMAGE_GENERATION", "ORIN_VIDEO_GENERATION", "ORIN_MEETINGS", "ORIN_APP_HOSTING", "ORIN_TOOLS_OFF", "ORIN_LOCAL_VM", "ORIN_TEAMMATE_SKILLS", "ORIN_AGENTS_TOOL_BRIDGE", "ORIN_AGENTS_DEFER_TOOLS", "ORIN_TOOL_LIMIT", "ORIN_TOOL_SCHEMA_PROFILE",
  "ORIN_TOOL_LIST_SHARE", "ORIN_TOOL_LIST_RECORD", "ORIN_MCP_TEXT_ONLY", "ORIN_MCP_CLOCK_DIR",
  "ORIN_MCP_CONFIG", "ORIN_MCP_RESTART", "ORIN_MCP_RESULT_BUDGET",
  "ORIN_HOOK_URL", "ORIN_HOOK_TOKEN_FILE", "ORIN_HOOK_TIMEOUT_MS", "ORIN_PERMISSION_TOOL_SCOPE",
  "ORIN_CONNECTOR_UPSTREAM_URL", "ORIN_CONNECTOR_UPSTREAM_HEADERS", "ORIN_CONNECTOR_TOKEN", "ORIN_CONNECTOR_ALLOWED_TOOLS",
  "ORIN_CONNECTOR_SERVICE_SLUGS", "ORIN_CONNECTOR_APP_TOOLS", "ORIN_CONNECTOR_APP_TOOL_NAMES",
  "ORIN_GATE_NAME", "ORIN_GATE_UPSTREAM", "ORIN_GATE_BUDGET", "ORIN_GATE_SPILL_DIR", "ORIN_GATE_SPILL_HINT", "ORIN_GATE_TOOL_SCOPE",
  "ORIN_GATE_DIRECTORY", "ORIN_GATE_SEARCH", "ORIN_GATE_RECORD", "ORIN_GATE_APPS", "ORIN_REMOTE_MCP_SERVER", "ORIN_REMOTE_MCP_DIRECTORY", "ORIN_REMOTE_MCP_APPS",
  "ORIN_CONTROL_URL", "ORIN_CONTROL_TOKEN", "ORIN_COMPUTER_JOURNAL", "ORIN_CUA_ARGS", "ORIN_CUA_COMMAND", "ORIN_CUA_PLATFORM", "ORIN_HOST_FILES",
  "ORIN_PHONE_TOKEN", "ORIN_ADB_PATH", "ORIN_RESOURCES_PATH", "ORIN_CODEX_AUTH_SOCKET", "ORIN_CODEX_AUTH_SECRET",
  "ORIN_COPILOT_MCP_CONFIG", "ORIN_BROWSER_PROFILE", "ORIN_BOX_PROBE", "ORIN_EXTRA_PATH", "ORIN_TEST_SEALED_PATH",
]);
/** Families of the same, one variable per server or kind: a harness MCP server's token, a gated or remote server's config,
 * and a saved Skill Burger's inputs, which its shell steps read as ORIN_ARG_<NAME> (set per step, never from the server's own environment). */
export const BOX_ENV_ORIN_PREFIXES: readonly string[] = ["ORIN_MCP_TOKEN_", "ORIN_GATE_CONFIG_", "ORIN_REMOTE_MCP_CONFIG_", "ORIN_ARG_"];

/** Prefixes of the engines' own settings and keys (T0b replaces the keys with per-turn broker tokens). */
export const BOX_ENV_PREFIXES: readonly string[] = [
  "LC_", "ORIN_", "NPM_CONFIG_", "npm_config_",
  "ANTHROPIC_", "CLAUDE_", "CODEX_", "OPENAI_", "OPENCODE_", "OPENROUTER_", "GEMINI_", "GOOGLE_", "GROK_", "XAI_",
  "MISTRAL_", "CEREBRAS_", "GROQ_", "GREENFERENCE_", "MODELGO_", "META_", "MINIMAX_", "KIMI_", "MOONSHOT_", "CURSOR_", "FACTORY_", "CLINE_", "HERMES_",
  "QODER_", "MUSE_", "PI_", "DWEB_", "UNSLOTH_", "FAKE_CLAUDE_", "MCP_", "ANTIGRAVITY_", "AGY_",
];

/** Never, whatever the allow-list says: the control plane's settings and secrets, and the server's own placement. The
 * CLI's session token and server address (server/headless/client.ts) too: nothing in a box reads them, and one an
 * operator set on the server would otherwise pass under the engines' ORIN_ prefix. */
export const BOX_ENV_NEVER: ReadonlySet<string> = new Set([
  "ORIN_LICENSE_KEY", "ORIN_INSTALLATION_CREDENTIAL", "ORIN_LOOPBACK_TRUST", "ORIN_CLOUD_SECRETS_FD", "ORIN_CLOUD_CLOCK_FD",
  "ORIN_DATA_DIR", "ORIN_STATIC_DIR", "ORIN_DUCKDB_DIR", "ORIN_PORT", "ORIN_WEBHOOK_PORT",
  "ORIN_TOKEN", "ORIN_URL",
]);
export const BOX_ENV_NEVER_PREFIXES: readonly string[] = ["ORIN_CLOUD_"];

/** Inherited keys an engine prefix admits, but which belong to that one engine: they pass only into a spawn that lists
 * them in `allow` (its driver's credentialEnv), so a boxed Codex never gets Qoder's token. */
export const BOX_ENV_OWN_ENGINE_ONLY: ReadonlySet<string> = new Set(["QODER_PERSONAL_ACCESS_TOKEN"]);


/** `allow` is what one spawn vouches for: the keys the person saved for its engine, under whatever name that engine reads
 * (NANO_GPT_API_KEY, OPENCODE_API_KEY). Security: it lifts the allow-list and `deny` for that process only, and never for
 * a name of ORIN's own (`ORIN_`) or one on the never-list. */
export function boxEnvironmentAllows(name: string, deny: ReadonlySet<string> = new Set(), allow: ReadonlySet<string> = new Set()): boolean {
  if (BOX_ENV_NEVER.has(name) || BOX_ENV_NEVER_PREFIXES.some((prefix) => name.startsWith(prefix))) return false;
  if (allow.has(name) && !name.startsWith("ORIN_")) return true;
  if (deny.has(name) || BOX_ENV_OWN_ENGINE_ONLY.has(name)) return false;
  if (name.startsWith("ORIN_")) return BOX_ENV_ORIN_NAMES.has(name) || BOX_ENV_ORIN_PREFIXES.some((prefix) => name.startsWith(prefix));
  return BOX_ENV_NAMES.has(name) || BOX_ENV_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** The box's environment: the allowed names of `env` with a value, in a fresh object. `deny` adds names (the workspace
 * credentials) that are refused even when a prefix would allow them. */
export function boxEnvironment(
  env: Record<string, string | undefined>,
  deny: ReadonlySet<string> = new Set(),
  allow: ReadonlySet<string> = new Set(),
): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || !boxEnvironmentAllows(name, deny, allow)) continue;
    // Security: only the fixed value an engine is started with passes, never the server's own SSH session (its addresses).
    if (name === "SSH_CONNECTION" && value !== BOX_SSH_CONNECTION) continue;
    kept[name] = value;
  }
  return kept;
}

/** The names of `env` that hold the value `instance` gave them: what the environment configured for one engine instance
 * (its saved keys) put in a spawn, for that spawn's `allowEnv`. */
export function instanceEnvNames(instance: Readonly<Record<string, string>>, env: Record<string, string | undefined>): string[] {
  return Object.keys(instance).filter((name) => env[name] !== undefined && env[name] === instance[name]);
}

/** One engine spawn's `allowEnv`: the instance's saved keys, and those of the driver's own keys (`credentialEnv`) that are
 * set in `env` and pass only where that engine vouches for them. */
export function spawnAllowEnv(instance: Readonly<Record<string, string>>, env: Record<string, string | undefined>, credentialEnv: readonly string[] = []): string[] {
  return [...instanceEnvNames(instance, env), ...credentialEnv.filter((name) => BOX_ENV_OWN_ENGINE_ONLY.has(name) && env[name] !== undefined)];
}
