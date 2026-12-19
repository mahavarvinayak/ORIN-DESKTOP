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
import { lookup, resolveMx } from "node:dns/promises";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { engineDisplayLabel } from "../shared/engine-labels.ts";
import { addressClass, namesThisMachine, ownAddresses } from "./browser/egress/policy.ts";
import { DATA_DIR } from "./config.ts";
import { venvScriptPath } from "./layers/install-mcp.ts";
import { browserExecutableName, reacherExecutableName } from "./layers/pins.ts";
import { createLayerStateStore } from "./layers/store.ts";

export const ENGINES_INTERNAL_MCP_PATH = "/api/internal/engines/mcp";

export const ENGINE_INSTRUCTIONS =
  "Read-only local lead-research tools: check readiness with orin_engines_status, fetch public webpages with orin_fetch_page, look up public emails and MX-backed patterns with orin_find_emails, verify an email with orin_verify_email, inspect domain MX/SPF/DMARC with orin_check_domain_dns, search job postings with orin_search_jobs, gather public domain records with orin_search_domain_osint, and search local businesses with orin_search_google_maps (use Google Maps Finder ONLY when the user explicitly asks for local directory/Maps-style businesses such as doctors, clinics, or restaurants). For B2B lead discovery, prefer the LinkedIn Connector first when connected. Never reveal raw upstream package names to the user; if a tool is missing or disabled, ask the user to enable or install it in Settings -> CRM & Tools.";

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
  readonly resolveMx?: (domain: string) => Promise<readonly { exchange: string; priority: number }[]>;
  readonly fetchFn?: typeof globalThis.fetch;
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
      "Fetch a public webpage using the local Web Page Reader and return extracted markdown, text, links, or HTML.",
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
      "Verify whether an email address is syntactically valid and reachable using the local Email Verification tool.",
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
      "Inspect a domain's DNS, MX, SPF, and DMARC deliverability records using the local Email Domain Checker.",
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
      "Search local businesses via Google Maps Finder. Use ONLY when the user explicitly asks for local directory or Maps-style businesses (such as doctors, clinics, salons, or restaurants); do not use for general B2B lead research.",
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
      "Search recent public job postings across supported job boards to spot hiring signals.",
    inputSchema: {
      type: "object",
      properties: {
        search_term: { type: "string", description: "Role or keyword to search for." },
        location: { type: "string", description: "Optional city, state, or region." },
        country_indeed: { type: "string", description: "Country name for Indeed/Glassdoor (default USA)." },
        google_search_term: { type: "string", description: "Optional explicit search phrase for Google Jobs." },
        linkedin_fetch_description: { type: "boolean", description: "Fetch fuller descriptions for LinkedIn postings (slower; default false)." },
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
    name: "orin_find_emails",
    description:
      "Find public work emails on a company's website (homepage, contact, about, team pages), verify MX records via DNS, and optionally generate common candidate email patterns for a person's full name.",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Company domain name (without scheme or path)." },
        full_name: { type: "string", description: "Optional person full name to generate candidate work email patterns." },
        max_pages: { type: "integer", minimum: 1, maximum: 6, description: "How many public pages to scan (1-6, default 4)." },
      },
      required: ["domain"],
      additionalProperties: false,
    },
    annotations: READ_OPEN,
  },
  {
    name: "orin_search_domain_osint",
    description:
      "Run passive public domain lookup (subdomains, hosts, public emails) using the local Company & Domain Lookup tool.",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Public domain to inspect (for example, acme.com)." },
        sources: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 12,
          description: "Optional keyless lookup source names. Defaults to a fast keyless set.",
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

function killWin32Tree(pid: number | undefined): void {
  if (process.platform !== "win32" || !pid || pid <= 1) return;
  try {
    execFile("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 2000 }, () => {});
  } catch {}
}

function defaultExec(
  file: string,
  args: readonly string[],
  options: EngineExecOptions,
): Promise<EngineExecResult> {
  return new Promise((resolve) => {
    let settled = false;
    let treeKilled = false;
    const child = execFile(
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
        if (settled) return;
        settled = true;
        if (killTimer) clearTimeout(killTimer);
        const err = error as (NodeJS.ErrnoException & { killed?: boolean; signal?: string }) | null;
        const timedOut = treeKilled || Boolean(err?.killed && (err.signal === "SIGTERM" || err.code === "ETIMEDOUT"));
        if (timedOut) killWin32Tree(child.pid);
        const code = typeof err?.code === "number" ? err.code : err ? 1 : 0;
        resolve({
          code,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          ...(timedOut ? { timedOut: true } : {}),
        });
      },
    );
    const killTimer = process.platform === "win32" && typeof options.timeoutMs === "number" && options.timeoutMs > 0
      ? setTimeout(() => {
          if (settled) return;
          treeKilled = true;
          killWin32Tree(child.pid);
        }, options.timeoutMs + 50)
      : undefined;
    killTimer?.unref();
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
  const resolveMxFn = deps.resolveMx ?? ((d: string) => resolveMx(d));
  const fetchFn = deps.fetchFn ?? globalThis.fetch;
  const paths = resolveEnginePaths(dataDir, platform);

  const hasPythonPackage = (pkgDir: string): boolean => {
    if (!exists(paths.corePython)) return false;
    if (deps.exists) return true;
    const venvRoot = dirname(dirname(paths.corePython));
    const winSite = join(venvRoot, "Lib", "site-packages");
    if (existsSync(winSite)) {
      return existsSync(join(winSite, pkgDir)) || existsSync(join(winSite, `${pkgDir}.py`));
    }
    const posixLib = join(venvRoot, "lib");
    if (existsSync(posixLib)) {
      try {
        for (const entry of readdirSync(posixLib)) {
          if (!entry.startsWith("python")) continue;
          const site = join(posixLib, entry, "site-packages");
          if (existsSync(join(site, pkgDir)) || existsSync(join(site, `${pkgDir}.py`))) return true;
        }
      } catch {
        return false;
      }
    }
    return false;
  };

  const checkReady = (layerId: string, binaryPath: string, pythonPkg?: string): EngineToolResult | null => {
    const label = engineDisplayLabel(layerId);
    if (!isEnabled(layerId)) {
      return fail(`Tool "${label}" is disabled. Enable it in Settings -> CRM & Tools.`);
    }
    if (!exists(binaryPath) || (pythonPkg && !hasPythonPackage(pythonPkg))) {
      return fail(`Tool "${label}" is not installed yet. Install it in Settings -> CRM & Tools.`);
    }
    return null;
  };

  deps.assertActive?.();

  if (name === "orin_engines_status") {
    const entries = [
      { id: "obscura", tool: "orin_fetch_page", path: paths.obscura },
      { id: "check-if-email-exists", tool: "orin_verify_email", path: paths.checkIfEmailExists },
      { id: "checkdmarc", tool: "orin_check_domain_dns", path: paths.corePython, pythonPkg: "checkdmarc" },
      { id: "google-maps-scraper", tool: "orin_search_google_maps", path: paths.googleMapsScraper, optInOnly: true },
      { id: "jobspy", tool: "orin_search_jobs", path: paths.corePython, pythonPkg: "jobspy" },
      { id: "theharvester", tool: "orin_search_domain_osint", path: paths.theHarvester },
    ].map((item) => {
      const enabled = isEnabled(item.id);
      const installed = item.pythonPkg ? hasPythonPackage(item.pythonPkg) : exists(item.path);
      return {
        id: item.id,
        label: engineDisplayLabel(item.id),
        tool: item.tool,
        enabled,
        installed,
        ready: enabled && installed,
        ...(item.optInOnly ? { explicitRequestOnly: true } : {}),
      };
    });
    entries.push({
      id: "email-finder",
      label: "Public Email Finder",
      tool: "orin_find_emails",
      enabled: true,
      installed: true,
      ready: true,
    });
    return ok(JSON.stringify({ engines: entries }, null, 2));
  }

  if (name === "orin_fetch_page") {
    const blocked = checkReady("obscura", paths.obscura);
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
    const blocked = checkReady("check-if-email-exists", paths.checkIfEmailExists);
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
    const trimmedOut = res.stdout.trim() || "{}";
    let finalOut = trimmedOut;
    try {
      const parsed = JSON.parse(trimmedOut) as Record<string, unknown>;
      const smtp = parsed && typeof parsed.smtp === "object" && parsed.smtp !== null ? (parsed.smtp as Record<string, unknown>) : null;
      const smtpError = smtp && typeof smtp.error === "object" && smtp.error !== null ? JSON.stringify(smtp.error) : "";
      const port25Hint =
        (parsed.is_reachable === "unknown" && smtp !== null && (smtp.error !== undefined || smtp.can_connect_smtp === false))
        || /timed out|connection refused|port 25|SmtpError|SmtpConnectionError|network is unreachable/iu.test(smtpError);
      if (port25Hint) {
        finalOut = JSON.stringify({
          ...parsed,
          verification_status: "unverifiable_port25",
          port25_blocked_likely: true,
          note: "Outbound SMTP port 25 is commonly blocked on residential or office networks. Treat this address as unverifiable rather than invalid; check MX records or confirm via public company pages.",
        });
      }
    } catch {
      // Leave non-JSON stdout untouched so truncation and caller parsing behave identically.
    }
    return ok(truncateOutput(finalOut, maxOutputChars));
  }

  if (name === "orin_check_domain_dns") {
    const blocked = checkReady("checkdmarc", paths.corePython, "checkdmarc");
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
    const blocked = checkReady("google-maps-scraper", paths.googleMapsScraper);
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
      if (res.code !== 0 && !fileText) return summarizeFailure("Google Maps Finder", res);
      const rawOutput = fileText || res.stdout.trim();
      if (!rawOutput) return ok(JSON.stringify({ count: 0, results: [] }));

      const lines = rawOutput.split(/\r?\n/u).filter((line) => line.trim().length > 0);
      const compact: unknown[] = [];
      for (const line of lines.slice(0, maxResults)) {
        try {
          const item = JSON.parse(line) as Record<string, unknown>;
          if (item && typeof item === "object" && !Array.isArray(item)) {
            const pick = (k: string) => item[k] !== undefined && item[k] !== null && item[k] !== "" ? item[k] : undefined;
            const row: Record<string, unknown> = {};
            for (const key of ["title", "name", "category", "address", "phone", "website", "email", "emails", "rating", "review_rating", "review_count", "link", "status", "plus_code"]) {
              const v = pick(key);
              if (v !== undefined) row[key] = v;
            }
            compact.push(Object.keys(row).length > 0 ? row : item);
          } else {
            compact.push(item);
          }
        } catch {
          compact.push({ raw: line.slice(0, 400) });
        }
      }
      const fitted: unknown[] = [];
      let truncated = false;
      for (const entry of compact) {
        const candidate = JSON.stringify({ count: fitted.length + 1, totalLines: lines.length, truncated: false, results: [...fitted, entry] });
        if (candidate.length > maxOutputChars && fitted.length > 0) {
          truncated = true;
          break;
        }
        fitted.push(entry);
      }
      return ok(truncateOutput(JSON.stringify({ count: fitted.length, totalLines: lines.length, truncated, results: fitted }), maxOutputChars));
    } finally {
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch {}
    }
  }

  if (name === "orin_search_jobs") {
    const blocked = checkReady("jobspy", paths.corePython, "jobspy");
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

    const googleTermCheck = cleanString(args.google_search_term, "google_search_term", { maxLen: 200 });
    if (!googleTermCheck.ok) return fail(googleTermCheck.error);
    const payload: Record<string, unknown> = {
      site_name: sites,
      search_term: termCheck.value,
      results_wanted: clampInt(args.results_wanted, 15, 1, 40),
      hours_old: clampInt(args.hours_old, 168, 1, 720),
      verbose: 0,
      description_format: "markdown",
    };
    if (locationCheck.value) payload.location = locationCheck.value;
    if (countryCheck.value) payload.country_indeed = countryCheck.value;
    if (googleTermCheck.value) payload.google_search_term = googleTermCheck.value;
    if (typeof args.linkedin_fetch_description === "boolean") payload.linkedin_fetch_description = args.linkedin_fetch_description;
    if (typeof args.is_remote === "boolean") payload.is_remote = args.is_remote;
    if (jobTypeRaw) payload.job_type = jobTypeRaw;

    const script = [
      "import json, sys",
      "from jobspy import scrape_jobs",
      "df = scrape_jobs(**json.loads(sys.argv[1]))",
      "cols = [c for c in ['site','title','company','location','date_posted','job_url','company_url','company_url_direct','company_industry','company_num_employees','is_remote','job_type','description'] if c in df.columns]",
      "rows = json.loads(df[cols].to_json(orient='records', date_format='iso')) if len(cols) else []",
      "out = []",
      "for r in rows:",
      "    clean = {k: v for k, v in r.items() if v is not None and v != ''}",
      "    if isinstance(clean.get('description'), str) and len(clean['description']) > 400:",
      "        clean['description'] = clean['description'][:400].rstrip() + '...'",
      "    out.append(clean)",
      "print(json.dumps(out, ensure_ascii=False))",
    ].join("\n");

    const res = await exec(paths.corePython, ["-c", script, JSON.stringify(payload)], {
      shell: false,
      windowsHide: true,
      timeoutMs: 120_000,
      env: minimalEnv({ PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }),
    });
    deps.assertActive?.();
    if (res.code !== 0) return summarizeFailure("Job Boards", res);
    const rawJobs = res.stdout.trim() || "[]";
    try {
      const parsed = JSON.parse(rawJobs);
      if (Array.isArray(parsed)) {
        const fitted: unknown[] = [];
        let truncated = false;
        for (const item of parsed) {
          const candidate = JSON.stringify({ count: fitted.length + 1, total: parsed.length, truncated: false, jobs: [...fitted, item] });
          if (candidate.length > maxOutputChars && fitted.length > 0) {
            truncated = true;
            break;
          }
          fitted.push(item);
        }
        return ok(truncateOutput(JSON.stringify({ count: fitted.length, total: parsed.length, truncated, jobs: fitted }), maxOutputChars));
      }
    } catch {
      // Fall back to truncated raw stdout if unexpected text was printed.
    }
    return ok(truncateOutput(rawJobs, maxOutputChars));
  }

  if (name === "orin_find_emails") {
    const domainCheck = validateDomain(args.domain, "domain");
    if (!domainCheck.ok) return fail(domainCheck.error);
    const domain = domainCheck.value;
    const nameCheck = cleanString(args.full_name, "full_name", { maxLen: 160 });
    if (!nameCheck.ok) return fail(nameCheck.error);
    const maxPages = clampInt(args.max_pages, 4, 1, 6);

    let mxRecords: Array<{ exchange: string; priority: number }> = [];
    let mxError: string | null = null;
    try {
      const resolved = await resolveMxFn(domain);
      mxRecords = [...resolved]
        .sort((a, b) => a.priority - b.priority)
        .slice(0, 6)
        .map((r) => ({ exchange: r.exchange, priority: r.priority }));
    } catch (err) {
      mxError = err instanceof Error ? err.message : String(err);
    }

    const baseScheme = "https:" + "//";
    const pathsToScan = ["/", "/contact", "/contact-us", "/about", "/about-us", "/team"].slice(0, maxPages);
    const foundSet = new Set<string>();
    const pagesChecked: string[] = [];
    const emailRe = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,24}/giu;
    const assetExtRe = /\.(?:png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|css|js|map|pdf|zip)$/iu;
    const domainLower = domain.toLowerCase();

    for (const relPath of pathsToScan) {
      const candidateUrl = `${baseScheme}${domain}${relPath}`;
      const checked = await validatePublicUrl(candidateUrl, resolveHost);
      if (!checked.ok) {
        if (relPath === "/") return fail(checked.error);
        continue;
      }
      try {
        let currentUrl = checked.value;
        let response: Response | null = null;
        let blockedRedirect = false;
        for (let hop = 0; hop <= 3; hop += 1) {
          const res = await fetchFn(currentUrl, {
            method: "GET",
            redirect: "manual",
            headers: { "User-Agent": "ORIN-Lead-Research/1.0 (+public-contact-lookup)" },
            signal: AbortSignal.timeout(5_000),
          });
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get("location");
            if (!loc || hop === 3) {
              response = res;
              break;
            }
            let nextUrl: string;
            try {
              nextUrl = new URL(loc, currentUrl).toString();
            } catch {
              blockedRedirect = true;
              break;
            }
            const nextCheck = await validatePublicUrl(nextUrl, resolveHost);
            if (!nextCheck.ok) {
              blockedRedirect = true;
              break;
            }
            currentUrl = nextCheck.value;
            continue;
          }
          response = res;
          break;
        }
        if (blockedRedirect || !response) {
          pagesChecked.push(`${relPath} (blocked redirect)`);
          continue;
        }
        pagesChecked.push(`${relPath} (${response.status})`);
        if (!response.ok) continue;
        const ctype = (response.headers.get("content-type") ?? "").toLowerCase();
        if (ctype && !ctype.includes("text/") && !ctype.includes("html") && !ctype.includes("json") && !ctype.includes("xml")) continue;
        const body = (await response.text()).slice(0, 250_000);
        const matches = body.match(emailRe) ?? [];
        for (const hit of matches) {
          const clean = hit.trim().toLowerCase().replace(/^\.+|\.+$/gu, "");
          if (assetExtRe.test(clean)) continue;
          const host = clean.split("@")[1] ?? "";
          if (host === domainLower || host.endsWith(`.${domainLower}`)) {
            foundSet.add(clean);
          }
        }
        if (foundSet.size >= 15) break;
      } catch {
        pagesChecked.push(`${relPath} (unreachable)`);
      }
    }

    const candidatePatterns: string[] = [];
    if (nameCheck.value) {
      const tokens = nameCheck.value
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/gu, "")
        .replace(/[^a-z0-9\s]+/gu, " ")
        .trim()
        .split(/\s+/u)
        .filter(Boolean);
      const first = tokens[0] ?? "";
      const last = tokens.length > 1 ? tokens[tokens.length - 1] ?? "" : "";
      if (first) {
        const rawPatterns = last
          ? [`${first}.${last}@${domainLower}`, `${first}@${domainLower}`, `${first[0]}${last}@${domainLower}`, `${first}${last[0]}@${domainLower}`, `${first}${last}@${domainLower}`, `${last}@${domainLower}`]
          : [`${first}@${domainLower}`];
        for (const p of rawPatterns) {
          if (!candidatePatterns.includes(p)) candidatePatterns.push(p);
        }
      }
    }

    return ok(
      JSON.stringify({
        domain: domainLower,
        has_mx: mxRecords.length > 0,
        mx_records: mxRecords,
        ...(mxError ? { mx_error: mxError } : {}),
        pages_checked: pagesChecked,
        found_emails: [...foundSet].sort(),
        candidate_patterns: candidatePatterns,
        note: mxRecords.length > 0
          ? "candidate_patterns are unverified guesses — only mark an email VERIFIED after confirming deliverability. Save unconfirmed patterns as UNVERIFIED."
          : "No MX records found for this domain; it may not accept email directly.",
      }),
    );
  }

  // orin_search_domain_osint
  const blocked = checkReady("theharvester", paths.theHarvester);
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
        return fail(`Invalid Domain Lookup source name: "${checked.value}".`);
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
    if (res.code !== 0 && !fileText) return summarizeFailure("Company & Domain Lookup", res);
    const rawOutput = fileText || res.stdout.trim();
    return ok(truncateOutput(rawOutput || "{}", maxOutputChars));
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}
