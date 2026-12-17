// Typed, no-shell MCP wrappers for ORIN's 6 optional local lead-generation CLI
// engines (obscura, check-if-email-exists, checkdmarc, google-maps-scraper,
// jobspy, theHarvester) plus an orin_engines_status readiness check.
//
// Security boundaries:
// - Every subprocess runs via execFile with shell: false and windowsHide: true.
// - No user/model argument is interpolated into a shell or Python source string.
// - Every URL, domain, email, and flag-sensitive argument is validated upfront;
//   private, loopback, link-local, metadata, and reserved hosts are refused.
// - Subprocesses receive a minimal OS environment so API keys and tokens stay out.
import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addressClass, namesThisMachine, ownAddresses } from "./browser/egress/policy.ts";
import { DATA_DIR } from "./config.ts";
import { venvScriptPath } from "./layers/install-mcp.ts";
import { browserExecutableName, reacherExecutableName } from "./layers/pins.ts";
import { createLayerStateStore } from "./layers/store.ts";

export const ENGINES_INTERNAL_MCP_PATH = "/api/internal/engines/mcp";

export const ENGINE_INSTRUCTIONS =
  "Read-only local lead-generation engines: check installed engines with orin_engines_status, fetch public webpages with orin_fetch_page, verify email deliverability with orin_verify_email, inspect SPF/DKIM/DMARC/MX with orin_check_domain_dns, search local businesses with orin_search_google_maps, search job postings with orin_search_jobs, and gather passive public domain OSINT with orin_search_domain_osint. If an engine is missing or disabled, tell the user to install or enable it in Settings -> CRM & Tools.";

const DEFAULT_MAX_OUTPUT_CHARS = 20_000;
const MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const ALLOWED_DUMP_MODES = new Set(["html", "text", "links", "markdown"]);
const ALLOWED_JOB_SITES = new Set([
  "indeed",
  "linkedin",
  "zip_recruiter",
  "glassdoor",
  "google",
  "bayt",
  "naukri",
  "bdjobs",
]);
const ALLOWED_JOB_TYPES = new Set(["fulltime", "parttime", "internship", "contract"]);
const DEFAULT_HARVESTER_SOURCES = [
  "anubis",
  "crtsh",
  "duckduckgo",
  "hackertarget",
  "rapiddns",
  "subdomaincenter",
  "urlscan",
] as const;

const SAFE_ENV_KEYS = [
  "PATH",
  "Path",
  "SYSTEMROOT",
  "SystemRoot",
  "COMSPEC",
  "ComSpec",
  "TEMP",
  "TMP",
  "LOCALAPPDATA",
  "APPDATA",
  "USERPROFILE",
  "HOME",
  "PATHEXT",
  "WINDIR",
  "OS",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
] as const;

export interface EnginePaths {
  readonly obscura: string;
  readonly checkIfEmailExists: string;
  readonly googleMapsScraper: string;
  readonly corePython: string;
  readonly theHarvester: string;
}

export interface EngineExecOptions {
  readonly shell: false;
  readonly windowsHide: true;
  readonly timeoutMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd?: string;
}

export interface EngineExecResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut?: boolean;
}

export type EngineExecFn = (
  file: string,
  args: readonly string[],
  options: EngineExecOptions,
) => Promise<EngineExecResult>;

export interface EngineRpcDeps {
  readonly dataDir?: string;
  readonly platform?: NodeJS.Platform;
  readonly maxOutputChars?: number;
  readonly assertActive?: () => void;
  readonly exists?: (filePath: string) => boolean;
  readonly isEnabled?: (layerId: string) => boolean;
  readonly exec?: EngineExecFn;
  readonly resolveHost?: (host: string) => Promise<readonly string[]>;
}

export interface EngineToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
}

export interface EngineToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: EngineToolAnnotations;
}

export interface EngineToolsList {
  readonly tools: readonly EngineToolDefinition[];
  readonly instructions: string;
}

export interface EngineToolResult {
  readonly content: ReadonlyArray<{ readonly type: "text"; readonly text: string }>;
  readonly isError?: boolean;
}

const READ_LOCAL: EngineToolAnnotations = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const READ_OPEN: EngineToolAnnotations = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
});

export const ENGINE_TOOL_DEFINITIONS: readonly EngineToolDefinition[] = [
  {
    name: "orin_engines_status",
    description:
      "Check which optional local lead-generation engines are installed and enabled on this machine before calling them.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_LOCAL,
  },
  {
    name: "orin_fetch_page",
    description:
      "Fetch a public webpage using the local Web Page Reader engine (obscura) and return extracted markdown, text, links, or HTML.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Public HTTP or HTTPS URL to fetch." },
        dump: {
          type: "string",
          enum: ["markdown", "text", "links", "html"],
          description: "Output format. Defaults to markdown.",
        },
        selector: { type: "string", description: "Optional CSS selector to narrow extracted content." },
        wait_seconds: { type: "integer", minimum: 0, maximum: 15, description: "Optional seconds to wait after load (0-15)." },
        timeout_seconds: { type: "integer", minimum: 5, maximum: 90, description: "Request timeout in seconds (5-90, default 30)." },
        stealth: { type: "boolean", description: "Enable stealth browser flags when needed." },
        obey_robots: { type: "boolean", description: "Respect robots.txt rules (default true)." },
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: READ_OPEN,
  },
  {
    name: "orin_verify_email",
    description:
      "Verify whether an email address is syntactically valid and reachable using the local Email Verification engine (check-if-email-exists).",
    inputSchema: {
      type: "object",
      properties: {
        email: { type: "string", description: "Email address to verify." },
        from_email: { type: "string", description: "Optional sender email address for the SMTP probe." },
        check_gravatar: { type: "boolean", description: "Whether to check Gravatar existence (default false)." },
      },
      required: ["email"],
      additionalProperties: false,
    },
    annotations: READ_OPEN,
  },
  {
    name: "orin_check_domain_dns",
    description:
      "Inspect a domain's DNS, MX, SPF, and DMARC deliverability records using the local Email Domain Checker engine (checkdmarc).",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Public domain name to inspect (for example, acme.com)." },
        skip_tls: { type: "boolean", description: "Skip TLS certificate checks on MX hosts for faster results (default false)." },
      },
      required: ["domain"],
      additionalProperties: false,
    },
    annotations: READ_OPEN,
  },
  {
    name: "orin_search_google_maps",
    description:
      "Search local businesses on Google Maps using the local Google Maps Finder engine (google-maps-scraper).",
    inputSchema: {
      type: "object",
      properties: {
        queries: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 5,
          description: "1 to 5 search queries (for example, ['dental clinics in Austin, TX']).",
        },
        depth: { type: "integer", minimum: 1, maximum: 5, description: "Scroll depth per query (1-5, default 1)." },
        concurrency: { type: "integer", minimum: 1, maximum: 4, description: "Worker concurrency (1-4, default 2)." },
        lang: { type: "string", description: "Two-letter or BCP-47 language code (default en)." },
        extract_email: { type: "boolean", description: "Also visit listing websites to look for public emails (default false)." },
        max_results: { type: "integer", minimum: 1, maximum: 100, description: "Maximum results to return (1-100, default 25)." },
      },
      required: ["queries"],
      additionalProperties: false,
    },
    annotations: READ_OPEN,
  },
  {
    name: "orin_search_jobs",
    description:
      "Search recent public job postings across supported boards using the local JobSpy engine to spot hiring signals.",
    inputSchema: {
      type: "object",
      properties: {
        search_term: { type: "string", description: "Role or keyword to search for." },
        location: { type: "string", description: "Optional city, state, or region." },
        country_indeed: { type: "string", description: "Country name for Indeed/Glassdoor (default USA)." },
        sites: {
          type: "array",
          items: {
            type: "string",
            enum: ["indeed", "linkedin", "zip_recruiter", "glassdoor", "google", "bayt", "naukri", "bdjobs"],
          },
          description: "Job boards to query. Defaults to ['indeed', 'google'].",
        },
        results_wanted: { type: "integer", minimum: 1, maximum: 40, description: "Number of postings per site (1-40, default 15)." },
        hours_old: { type: "integer", minimum: 1, maximum: 720, description: "Only include jobs posted within this many hours (default 168)." },
        is_remote: { type: "boolean", description: "Filter for remote roles only." },
        job_type: {
          type: "string",
          enum: ["fulltime", "parttime", "internship", "contract"],
          description: "Optional employment type filter.",
        },
      },
      required: ["search_term"],
      additionalProperties: false,
    },
    annotations: READ_OPEN,
  },
  {
    name: "orin_search_domain_osint",
    description:
      "Run passive public domain lookup (subdomains, hosts, emails) using the local Company & Domain Lookup engine (theHarvester).",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Public domain to inspect (for example, acme.com)." },
        sources: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 12,
          description: "Optional keyless theHarvester source names. Defaults to a fast keyless set.",
        },
        limit: { type: "integer", minimum: 10, maximum: 500, description: "Result limit per source (10-500, default 100)." },
      },
      required: ["domain"],
      additionalProperties: false,
    },
    annotations: READ_OPEN,
  },
];

export const ENGINE_TOOL_NAMES: ReadonlySet<string> = new Set(
  ENGINE_TOOL_DEFINITIONS.map((entry) => entry.name),
);

export function resolveEnginePaths(
  dataDir = DATA_DIR,
  platform: NodeJS.Platform = process.platform,
): EnginePaths {
  return {
    obscura: join(dataDir, "engines", "obscura", browserExecutableName("obscura", platform)),
    checkIfEmailExists: join(dataDir, "engines", "check-if-email-exists", reacherExecutableName(platform)),
    googleMapsScraper: join(
      dataDir,
      "engines",
      "google-maps-scraper",
      platform === "win32" ? "google-maps-scraper.exe" : "google-maps-scraper",
    ),
    corePython: venvScriptPath(join(dataDir, "venvs", "core313"), "python", platform),
    theHarvester: venvScriptPath(join(dataDir, "venvs", "harvester"), "theHarvester", platform),
  };
}

function defaultExec(
  file: string,
  args: readonly string[],
  options: EngineExecOptions,
): Promise<EngineExecResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        shell: false,
        windowsHide: true,
        timeout: options.timeoutMs,
        maxBuffer: MAX_BUFFER_BYTES,
        env: options.env,
        ...(options.cwd ? { cwd: options.cwd } : {}),
      },
      (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { killed?: boolean; signal?: string }) | null;
        const timedOut = Boolean(err?.killed && (err.signal === "SIGTERM" || err.code === "ETIMEDOUT"));
        const code = typeof err?.code === "number" ? err.code : err ? 1 : 0;
        resolve({
          code,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          ...(timedOut ? { timedOut: true } : {}),
        });
      },
    );
  });
}

async function defaultResolveHost(host: string): Promise<readonly string[]> {
  const records = await lookup(host, { all: true, verbatim: true });
  return records.map((entry) => entry.address);
}

function minimalEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const key of SAFE_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) out[key] = value;
  }
  return extra ? { ...out, ...extra } : out;
}

function ok(text: string): EngineToolResult {
  return { content: [{ type: "text", text }] };
}

function fail(text: string): EngineToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

function truncateOutput(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const kept = text.slice(0, maxChars);
  return `${kept}\n\n[Output truncated at ${maxChars} characters; ${text.length - maxChars} additional characters omitted.]`;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function cleanString(
  value: unknown,
  label: string,
  options: { required?: boolean; maxLen?: number; allowLeadingDash?: boolean } = {},
): { ok: true; value: string } | { ok: false; error: string } {
  if (value === undefined || value === null) {
    if (options.required) return { ok: false, error: `${label} is required.` };
    return { ok: true, value: "" };
  }
  if (typeof value !== "string") return { ok: false, error: `${label} must be a string.` };
  const trimmed = value.trim();
  if (!trimmed) {
    if (options.required) return { ok: false, error: `${label} cannot be empty.` };
    return { ok: true, value: "" };
  }
  if (hasControlChars(trimmed)) return { ok: false, error: `${label} contains invalid control characters.` };
  if (options.maxLen !== undefined && trimmed.length > options.maxLen) {
    return { ok: false, error: `${label} exceeds the ${options.maxLen}-character limit.` };
  }
  if (!options.allowLeadingDash && trimmed.startsWith("-")) {
    return { ok: false, error: `${label} cannot start with '-'.` };
  }
  return { ok: true, value: trimmed };
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function validateDomain(raw: unknown, label = "domain"): { ok: true; value: string } | { ok: false; error: string } {
  const checked = cleanString(raw, label, { required: true, maxLen: 253 });
  if (!checked.ok) return checked;
  const domain = checked.value.toLowerCase().replace(/\.+$/u, "");
  if (!domain || isIP(domain) !== 0) return { ok: false, error: `${label} must be a public hostname, not an IP address.` };
  if (
    domain === "localhost" ||
    domain.endsWith(".localhost") ||
    domain.endsWith(".local") ||
    domain.endsWith(".internal") ||
    namesThisMachine(domain)
  ) {
    return { ok: false, error: `${label} must be a public domain, not a local or internal host.` };
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u.test(domain)) {
    return { ok: false, error: `${label} is not a valid domain name.` };
  }
  return { ok: true, value: domain };
}

function validateEmail(raw: unknown, label: string, required: boolean): { ok: true; value: string } | { ok: false; error: string } {
  const checked = cleanString(raw, label, { required, maxLen: 254 });
  if (!checked.ok || !checked.value) return checked;
  const at = checked.value.indexOf("@");
  if (at <= 0 || at !== checked.value.lastIndexOf("@")) {
    return { ok: false, error: `${label} must be a valid email address.` };
  }
  const local = checked.value.slice(0, at);
  const host = checked.value.slice(at + 1);
  if (local.length > 64 || !/^[A-Za-z0-9.!#$%&'*+/=?^_{|}~-]+$/u.test(local)) {
    return { ok: false, error: `${label} has an invalid local part.` };
  }
  const domain = validateDomain(host, `${label} domain`);
  if (!domain.ok) return domain;
  return { ok: true, value: `${local}@${domain.value}` };
}

async function validatePublicUrl(
  raw: unknown,
  resolveHost: (host: string) => Promise<readonly string[]>,
): Promise<{ ok: true; value: string } | { ok: false; error: string }> {
  const checked = cleanString(raw, "url", { required: true, maxLen: 2_048 });
  if (!checked.ok) return checked;
  let parsed: URL;
  try {
    parsed = new URL(checked.value);
  } catch {
    return { ok: false, error: "url must be a valid HTTP or HTTPS URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "url must use the http or https protocol." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "url must not embed credentials." };
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  if (!bareHost) return { ok: false, error: "url is missing a hostname." };
  if (
    bareHost === "localhost" ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".local") ||
    bareHost.endsWith(".internal") ||
    namesThisMachine(bareHost)
  ) {
    return { ok: false, error: "Refused: url targets a local or internal host." };
  }
  const own = ownAddresses();
  if (isIP(bareHost) !== 0) {
    const cls = addressClass(bareHost, own);
    if (cls !== "public") {
      return { ok: false, error: `Refused: url targets a non-public address (${cls}).` };
    }
    return { ok: true, value: parsed.toString() };
  }
  let addresses: readonly string[];
  try {
    addresses = await resolveHost(bareHost);
  } catch {
    return { ok: false, error: `Could not resolve hostname "${bareHost}".` };
  }
  if (addresses.length === 0) {
    return { ok: false, error: `Hostname "${bareHost}" resolved to no addresses.` };
  }
  for (const addr of addresses) {
    const cls = addressClass(addr, own);
    if (cls !== "public") {
      return { ok: false, error: `Refused: "${bareHost}" resolves to a non-public address (${cls}).` };
    }
  }
  return { ok: true, value: parsed.toString() };
}

function summarizeFailure(label: string, result: EngineExecResult): EngineToolResult {
  if (result.timedOut) {
    return fail(`${label} timed out before finishing. Try narrowing the query or reducing depth/limits.`);
  }
  const detail = (result.stderr || result.stdout).trim().slice(0, 1_500);
  if (/ModuleNotFoundError/u.test(detail)) {
    return fail(`${label} Python package is not installed yet. Reinstall it in Settings -> CRM & Tools.\n${detail}`);
  }
  return fail(`${label} failed (exit ${result.code ?? 1})${detail ? `: ${detail}` : "."}`);
}

export async function enginesRpc(
  request: unknown,
  deps: EngineRpcDeps = {},
): Promise<EngineToolsList | EngineToolResult> {
  const message =
    request !== null && typeof request === "object" && !Array.isArray(request)
      ? (request as { method?: unknown; params?: unknown })
      : {};

  if (message.method === "tools/list") {
    deps.assertActive?.();
    return { tools: ENGINE_TOOL_DEFINITIONS, instructions: ENGINE_INSTRUCTIONS };
  }
  if (message.method !== "tools/call") {
    throw Object.assign(new Error("unsupported engines method"), { status: 400 });
  }

  const params =
    message.params !== null && typeof message.params === "object" && !Array.isArray(message.params)
      ? (message.params as { name?: unknown; arguments?: unknown })
      : {};
  const name = typeof params.name === "string" ? params.name : "";
  if (!ENGINE_TOOL_NAMES.has(name)) {
    return fail(`Unknown engine tool: ${String(params.name)}.`);
  }
  const args =
    params.arguments !== null && typeof params.arguments === "object" && !Array.isArray(params.arguments)
      ? (params.arguments as Record<string, unknown>)
      : {};

  const dataDir = deps.dataDir ?? DATA_DIR;
  const platform = deps.platform ?? process.platform;
  const maxOutputChars = deps.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;
  const exists = deps.exists ?? ((filePath: string) => existsSync(filePath));
  const isEnabled =
    deps.isEnabled ??
    (() => {
      const store = createLayerStateStore({ dataDir });
      return (layerId: string) => store.isEnabled(layerId);
    })();
  const exec = deps.exec ?? defaultExec;
  const resolveHost = deps.resolveHost ?? defaultResolveHost;
  const paths = resolveEnginePaths(dataDir, platform);

  const checkReady = (layerId: string, label: string, binaryPath: string): EngineToolResult | null => {
    if (!isEnabled(layerId)) {
      return fail(`Engine "${label}" (${layerId}) is disabled. Enable it in Settings -> CRM & Tools.`);
    }
    if (!exists(binaryPath)) {
      return fail(`Engine "${label}" (${layerId}) is not installed yet. Install it in Settings -> CRM & Tools.`);
    }
    return null;
  };

  deps.assertActive?.();

  if (name === "orin_engines_status") {
    const entries = [
      { id: "obscura", label: "Web Page Reader", tool: "orin_fetch_page", path: paths.obscura },
      { id: "check-if-email-exists", label: "Email Verification", tool: "orin_verify_email", path: paths.checkIfEmailExists },
      { id: "checkdmarc", label: "Email Domain Checker", tool: "orin_check_domain_dns", path: paths.corePython },
      { id: "google-maps-scraper", label: "Google Maps Finder", tool: "orin_search_google_maps", path: paths.googleMapsScraper },
      { id: "jobspy", label: "JobSpy", tool: "orin_search_jobs", path: paths.corePython },
      { id: "theharvester", label: "Company & Domain Lookup", tool: "orin_search_domain_osint", path: paths.theHarvester },
    ].map((item) => {
      const enabled = isEnabled(item.id);
      const installed = exists(item.path);
      return { id: item.id, label: item.label, tool: item.tool, enabled, installed, ready: enabled && installed };
    });
    return ok(JSON.stringify({ engines: entries }, null, 2));
  }

  if (name === "orin_fetch_page") {
    const blocked = checkReady("obscura", "Web Page Reader", paths.obscura);
    if (blocked) return blocked;
    const urlCheck = await validatePublicUrl(args.url, resolveHost);
    if (!urlCheck.ok) return fail(urlCheck.error);
    const dumpRaw = typeof args.dump === "string" ? args.dump.trim().toLowerCase() : "markdown";
    const dump = ALLOWED_DUMP_MODES.has(dumpRaw) ? dumpRaw : "markdown";
    const selectorCheck = cleanString(args.selector, "selector", { maxLen: 200 });
    if (!selectorCheck.ok) return fail(selectorCheck.error);
    const waitSeconds = clampInt(args.wait_seconds, 0, 0, 15);
    const timeoutSeconds = clampInt(args.timeout_seconds, 30, 5, 90);
    const stealth = args.stealth === true;
    const obeyRobots = args.obey_robots !== false;

    const argv = ["fetch", urlCheck.value, "--dump", dump, "--timeout", String(timeoutSeconds)];
    if (selectorCheck.value) argv.push("--selector", selectorCheck.value);
    if (waitSeconds > 0) argv.push("--wait", String(waitSeconds));
    if (stealth) argv.push("--stealth");
    if (obeyRobots) argv.push("--obey-robots");

    const res = await exec(paths.obscura, argv, {
      shell: false,
      windowsHide: true,
      timeoutMs: (timeoutSeconds + 15) * 1_000,
      env: minimalEnv(),
    });
    deps.assertActive?.();
    if (res.code !== 0) return summarizeFailure("Web Page Reader", res);
    const body = res.stdout.trim();
    return ok(truncateOutput(body || "Page fetched, but no matching content was returned.", maxOutputChars));
  }

  if (name === "orin_verify_email") {
    const blocked = checkReady("check-if-email-exists", "Email Verification", paths.checkIfEmailExists);
    if (blocked) return blocked;
    const emailCheck = validateEmail(args.email, "email", true);
    if (!emailCheck.ok) return fail(emailCheck.error);
    const fromCheck = validateEmail(args.from_email, "from_email", false);
    if (!fromCheck.ok) return fail(fromCheck.error);
    const checkGravatar = args.check_gravatar === true;

    const argv: string[] = [];
    if (fromCheck.value) argv.push("--from-email", fromCheck.value);
    if (args.check_gravatar !== undefined) argv.push("--check-gravatar", checkGravatar ? "true" : "false");
    argv.push(emailCheck.value);

    const res = await exec(paths.checkIfEmailExists, argv, {
      shell: false,
      windowsHide: true,
      timeoutMs: 45_000,
      env: minimalEnv(),
    });
    deps.assertActive?.();
    if (res.code !== 0) return summarizeFailure("Email Verification", res);
    return ok(truncateOutput(res.stdout.trim() || "{}", maxOutputChars));
  }

  if (name === "orin_check_domain_dns") {
    const blocked = checkReady("checkdmarc", "Email Domain Checker", paths.corePython);
    if (blocked) return blocked;
    const domainCheck = validateDomain(args.domain, "domain");
    if (!domainCheck.ok) return fail(domainCheck.error);
    const skipTls = args.skip_tls === true;
    const script =
      "import json, sys, checkdmarc\nprint(json.dumps(checkdmarc.check_domains([sys.argv[1]], skip_tls=sys.argv[2]=='1'), default=str))";

    const res = await exec(paths.corePython, ["-c", script, domainCheck.value, skipTls ? "1" : "0"], {
      shell: false,
      windowsHide: true,
      timeoutMs: 45_000,
      env: minimalEnv({ PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }),
    });
    deps.assertActive?.();
    if (res.code !== 0) return summarizeFailure("Email Domain Checker", res);
    return ok(truncateOutput(res.stdout.trim() || "{}", maxOutputChars));
  }

  if (name === "orin_search_google_maps") {
    const blocked = checkReady("google-maps-scraper", "Google Maps Finder", paths.googleMapsScraper);
    if (blocked) return blocked;
    if (!Array.isArray(args.queries) || args.queries.length === 0 || args.queries.length > 5) {
      return fail("queries must be an array of 1 to 5 search strings.");
    }
    const queries: string[] = [];
    for (const rawQuery of args.queries) {
      const checked = cleanString(rawQuery, "query", { required: true, maxLen: 160 });
      if (!checked.ok) return fail(checked.error);
      queries.push(checked.value);
    }
    const depth = clampInt(args.depth, 1, 1, 5);
    const concurrency = clampInt(args.concurrency, 2, 1, 4);
    const maxResults = clampInt(args.max_results, 25, 1, 100);
    const langCheck = cleanString(args.lang, "lang", { maxLen: 12 });
    if (!langCheck.ok) return fail(langCheck.error);
    const lang = langCheck.value || "en";
    if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,4})?$/u.test(lang)) {
      return fail("lang must be a valid language code (for example, en or en-US).");
    }
    const extractEmail = args.extract_email === true;

    const workDir = mkdtempSync(join(tmpdir(), "orin-maps-"));
    try {
      const inputPath = join(workDir, "queries.txt");
      const resultsPath = join(workDir, "results.jsonl");
      writeFileSync(inputPath, `${queries.join("\n")}\n`, "utf8");
      writeFileSync(resultsPath, "", "utf8");

      const argv = [
        "-input",
        inputPath,
        "-results",
        resultsPath,
        "-json",
        "-depth",
        String(depth),
        "-c",
        String(concurrency),
        "-lang",
        lang,
        "-exit-on-inactivity",
        "45s",
      ];
      if (extractEmail) argv.push("-email");

      const res = await exec(paths.googleMapsScraper, argv, {
        shell: false,
        windowsHide: true,
        timeoutMs: 150_000,
        env: minimalEnv(),
        cwd: workDir,
      });
      deps.assertActive?.();
      const fileText = existsSync(resultsPath) ? readFileSync(resultsPath, "utf8").trim() : "";
      const rawOutput = fileText || res.stdout.trim();
      if (res.code !== 0 && !rawOutput) return summarizeFailure("Google Maps Finder", res);
      if (!rawOutput) return ok(JSON.stringify({ count: 0, results: [] }));

      const lines = rawOutput.split(/\r?\n/u).filter((line) => line.trim().length > 0);
      const parsed: unknown[] = [];
      for (const line of lines.slice(0, maxResults)) {
        try {
          parsed.push(JSON.parse(line));
        } catch {
          parsed.push({ raw: line });
        }
      }
      return ok(
        truncateOutput(
          JSON.stringify({ count: parsed.length, totalLines: lines.length, results: parsed }, null, 2),
          maxOutputChars,
        ),
      );
    } finally {
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch {}
    }
  }

  if (name === "orin_search_jobs") {
    const blocked = checkReady("jobspy", "JobSpy", paths.corePython);
    if (blocked) return blocked;
    const termCheck = cleanString(args.search_term, "search_term", { required: true, maxLen: 160 });
    if (!termCheck.ok) return fail(termCheck.error);
    const locationCheck = cleanString(args.location, "location", { maxLen: 120 });
    if (!locationCheck.ok) return fail(locationCheck.error);
    const countryCheck = cleanString(args.country_indeed, "country_indeed", { maxLen: 60 });
    if (!countryCheck.ok) return fail(countryCheck.error);

    let sites: string[] = ["indeed", "google"];
    if (args.sites !== undefined) {
      if (!Array.isArray(args.sites) || args.sites.length === 0) {
        return fail("sites must be a non-empty array of supported job board names.");
      }
      const next: string[] = [];
      for (const rawSite of args.sites) {
        if (typeof rawSite !== "string" || !ALLOWED_JOB_SITES.has(rawSite.trim().toLowerCase())) {
          return fail(`Unsupported job site: ${String(rawSite)}.`);
        }
        next.push(rawSite.trim().toLowerCase());
      }
      sites = [...new Set(next)];
    }

    const jobTypeRaw = typeof args.job_type === "string" ? args.job_type.trim().toLowerCase() : "";
    if (jobTypeRaw && !ALLOWED_JOB_TYPES.has(jobTypeRaw)) {
      return fail(`Unsupported job_type: ${jobTypeRaw}.`);
    }

    const payload: Record<string, unknown> = {
      site_name: sites,
      search_term: termCheck.value,
      results_wanted: clampInt(args.results_wanted, 15, 1, 40),
      hours_old: clampInt(args.hours_old, 168, 1, 720),
    };
    if (locationCheck.value) payload.location = locationCheck.value;
    if (countryCheck.value) payload.country_indeed = countryCheck.value;
    if (typeof args.is_remote === "boolean") payload.is_remote = args.is_remote;
    if (jobTypeRaw) payload.job_type = jobTypeRaw;

    const script =
      "import json, sys\nfrom jobspy import scrape_jobs\ndf = scrape_jobs(**json.loads(sys.argv[1]))\nprint(df.to_json(orient='records', date_format='iso'))";

    const res = await exec(paths.corePython, ["-c", script, JSON.stringify(payload)], {
      shell: false,
      windowsHide: true,
      timeoutMs: 120_000,
      env: minimalEnv({ PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }),
    });
    deps.assertActive?.();
    if (res.code !== 0) return summarizeFailure("JobSpy", res);
    return ok(truncateOutput(res.stdout.trim() || "[]", maxOutputChars));
  }

  // orin_search_domain_osint
  const blocked = checkReady("theharvester", "Company & Domain Lookup", paths.theHarvester);
  if (blocked) return blocked;
  const domainCheck = validateDomain(args.domain, "domain");
  if (!domainCheck.ok) return fail(domainCheck.error);
  let sources: string[] = [...DEFAULT_HARVESTER_SOURCES];
  if (args.sources !== undefined) {
    if (!Array.isArray(args.sources) || args.sources.length === 0 || args.sources.length > 12) {
      return fail("sources must be an array of 1 to 12 source names.");
    }
    const next: string[] = [];
    for (const rawSource of args.sources) {
      const checked = cleanString(rawSource, "source", { required: true, maxLen: 32 });
      if (!checked.ok) return fail(checked.error);
      const token = checked.value.toLowerCase();
      if (!/^[a-z0-9_-]{2,32}$/u.test(token)) {
        return fail(`Invalid theHarvester source name: "${checked.value}".`);
      }
      next.push(token);
    }
    sources = [...new Set(next)];
  }
  const limit = clampInt(args.limit, 100, 10, 500);

  const workDir = mkdtempSync(join(tmpdir(), "orin-harv-"));
  try {
    const outBase = join(workDir, "out");
    const jsonPath = `${outBase}.json`;
    const argv = ["-d", domainCheck.value, "-b", sources.join(","), "-l", String(limit), "-f", outBase];
    const res = await exec(paths.theHarvester, argv, {
      shell: false,
      windowsHide: true,
      timeoutMs: 120_000,
      env: minimalEnv({ PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }),
      cwd: workDir,
    });
    deps.assertActive?.();
    const fileText = existsSync(jsonPath) ? readFileSync(jsonPath, "utf8").trim() : "";
    const rawOutput = fileText || res.stdout.trim();
    if (res.code !== 0 && !rawOutput) return summarizeFailure("Company & Domain Lookup", res);
    return ok(truncateOutput(rawOutput || "{}", maxOutputChars));
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}
