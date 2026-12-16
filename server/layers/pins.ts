// The pinned uv runtime. Each entry names the official release archive for one
// platform and architecture, with the SHA-256 GitHub reports for that asset and
// its byte count. A pin with a null digest or size is not installable: the
// installer refuses it rather than trusting an unverified download.
import {
  agentBrowserReleaseUrl,
  agentBrowserReleaseVersion,
  resolveAgentBrowserReleaseAsset,
} from "../browser-engine-release.ts";

export interface UvPin {
  version: string;
  /** Ordered mirrors; the GitHub release comes first and every entry must serve the same bytes. */
  urls: string[];
  sha256: string | null;
  size: number | null;
}

export const UV_VERSION = "0.13.15";

const RELEASE = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}`;

// Official Astral CDN mirror (HEAD 200 verified on 2026-12-16 for uv 0.13.15).
const ASTRAL_MIRROR_ORIGIN = "https://releases.astral.sh";
const ASTRAL_RELEASE = `${ASTRAL_MIRROR_ORIGIN}/github/uv/releases/download/${UV_VERSION}`;

/** Prepends an optional self-hosted mirror URL (from ORIN_MIRROR_URL) when configured. */
export function withOptionalMirror(urls: readonly string[], assetSubpath?: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const base = env.ORIN_MIRROR_URL?.trim().replace(/\/+$/, "");
  if (!base || !assetSubpath) return [...urls];
  const mirrored = `${base}/${assetSubpath.replace(/^\/+/, "")}`;
  return urls.includes(mirrored) ? [...urls] : [mirrored, ...urls];
}

// Official Astral CDN first (fast globally), with GitHub release as fallback.
// Every download is still strictly verified against the pinned SHA-256 digest and byte size.
function uvUrls(asset: string): string[] {
  return [`${ASTRAL_RELEASE}/${asset}`, `${RELEASE}/${asset}`];
}

export const UV_PINS: Readonly<Record<string, UvPin>> = {
  "darwin-x64": {
    version: UV_VERSION,
    urls: uvUrls("uv-x86_64-apple-darwin.tar.gz"),
    sha256: "75e3ab5a3697d6dcc63c1a164d22e1737b7f3d14f81ee0a139eae6727f95def5",
    size: 18025455,
  },
  "darwin-arm64": {
    version: UV_VERSION,
    urls: uvUrls("uv-aarch64-apple-darwin.tar.gz"),
    sha256: "fd5de59c5e2bb987ee79ecfc4176973a0ad0befa8a8833e2dbf09a17678a6c21",
    size: 14977747,
  },
  "linux-x64": {
    version: UV_VERSION,
    urls: uvUrls("uv-x86_64-unknown-linux-gnu.tar.gz"),
    sha256: "0bfe1e1319fcf977189b2cae1e39de6525f9412714a580b5c6d209d03e7dceab",
    size: 17665243,
  },
  "linux-arm64": {
    version: UV_VERSION,
    urls: uvUrls("uv-aarch64-unknown-linux-gnu.tar.gz"),
    sha256: "9c7ffc5ef480251577f6388ef1c09b5d717a61df5b23bdbd03ebf63ee9102767",
    size: 16705348,
  },
  "win32-x64": {
    version: UV_VERSION,
    urls: uvUrls("uv-x86_64-pc-windows-msvc.zip"),
    sha256: "acd56d3aa1f34368c52f7f5d3230abdf3e17f43247c396c0096821f5219b5c6c",
    size: 16060919,
  },
  "win32-arm64": {
    version: UV_VERSION,
    urls: uvUrls("uv-aarch64-pc-windows-msvc.zip"),
    sha256: "3992b7145b046670430ef0b7797c6df30072f934c944cc3cd0ef67630eef2055",
    size: 16191729,
  },
};

export function uvTargetKey(platform: NodeJS.Platform, arch: string): string {
  return `${platform}-${arch}`;
}

/** The pin for this machine, or null where uv publishes no build for it. */
export function resolveUvPin(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): UvPin | null {
  const pin = UV_PINS[uvTargetKey(platform, arch)];
  if (!pin) return null;
  const asset = pin.urls[0]?.split("/").pop();
  return { ...pin, urls: withOptionalMirror(pin.urls, asset ? `uv/${pin.version}/${asset}` : undefined) };
}

export function uvExecutableName(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "uv.exe" : "uv";
}

export function uvArchiveKind(url: string): "zip" | "tar.gz" | null {
  if (url.endsWith(".zip")) return "zip";
  if (url.endsWith(".tar.gz")) return "tar.gz";
  return null;
}

/** The pinned Go toolchain release for one platform and architecture. */
export interface GoPin {
  version: string;
  url: string;
  sha256: string;
  size: number;
}

export const GO_VERSION = "go1.27.5";

const GO_RELEASE = "https://go.dev/dl";

// go.dev publishes windows-amd64 as a zip; the digest and size are the ones its
// release index reports for that asset.
export const GO_PINS: Readonly<Record<string, GoPin>> = {
  "win32-x64": {
    version: GO_VERSION,
    url: `${GO_RELEASE}/${GO_VERSION}.windows-amd64.zip`,
    sha256: "d32fac0b088b92c35df5c230fd5e8a71f3b68c5196c5c53dd349cbcb989e1847",
    size: 79174232,
  },
};

export function goTargetKey(platform: NodeJS.Platform, arch: string): string {
  return `${platform}-${arch}`;
}

/** The pin for this machine, or null where Go publishes no build for it. */
export function resolveGoPin(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): GoPin | null {
  return GO_PINS[goTargetKey(platform, arch)] ?? null;
}

export function goExecutableName(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "go.exe" : "go";
}

/** The Go module the maps engine is built from, pinned to an upstream tag. */
export const MAPS_SCRAPER_MODULE = "github.com/gosom/google-maps-scraper";
export const MAPS_SCRAPER_VERSION = "v1.30.1";

/** Prebuilt verified release binary for google-maps-scraper, avoiding slow Go compilation. */
export interface MapsScraperPin {
  version: string;
  url: string;
  sha256: string;
  size: number;
}

const MAPS_SCRAPER_REPO = "https://github.com/gosom/google-maps-scraper";

export const MAPS_SCRAPER_PINS: Readonly<Record<string, MapsScraperPin>> = {
  "win32-x64": {
    version: MAPS_SCRAPER_VERSION,
    url: `${MAPS_SCRAPER_REPO}/releases/download/${MAPS_SCRAPER_VERSION}/google_maps_scraper-1.30.1-windows-amd64.exe`,
    sha256: "6d99f69cb8d38a35cba7addd5b791fd16585d938ffb8f4fe44c1ec79feb3e773",
    size: 74519552,
  },
};

export function resolveMapsScraperPin(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): MapsScraperPin | null {
  return MAPS_SCRAPER_PINS[`${platform}-${arch}`] ?? null;
}

/** The pinned Reacher email-verification release for one platform and architecture. */
export interface ReacherPin {
  version: string;
  url: string;
  sha256: string;
  size: number;
}

export const REACHER_VERSION = "0.9.1";

const REACHER_RELEASE = `https://github.com/reacherhq/check-if-email-exists/releases/download/v${REACHER_VERSION}`;

// Upstream stopped publishing Windows builds after v0.9.1, so that is the newest
// Windows x86_64 asset. The digest and size are of the tar.gz that holds
// check_if_email_exists.exe, not of the extracted executable.
export const REACHER_PINS: Readonly<Record<string, ReacherPin>> = {
  "win32-x64": {
    version: REACHER_VERSION,
    url: `${REACHER_RELEASE}/check_if_email_exists-x86_64-pc-windows-msvc.tar.gz`,
    sha256: "6f05f2c52390705aad37f507832573f04a0ebd97f9c8fb7895190c2c2dd329a0",
    size: 4235779,
  },
};

export function reacherTargetKey(platform: NodeJS.Platform, arch: string): string {
  return `${platform}-${arch}`;
}

/** The pin for this machine, or null where Reacher publishes no build for it. */
export function resolveReacherPin(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ReacherPin | null {
  return REACHER_PINS[reacherTargetKey(platform, arch)] ?? null;
}

export function reacherExecutableName(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "check_if_email_exists.exe" : "check_if_email_exists";
}

/** One engine's Python package in the shared layer. */
export interface CorePythonPackage {
  /** The engine id recorded in the layer store. */
  engine: string;
  /** The pip requirement name, which can differ from the engine id (jobspy ships as python-jobspy). */
  requirement: string;
  /** The exact version, or null while the pin is undecided: null is a refusal, never an unpinned install. */
  version: string | null;
}

/** The shared Python layer: one interpreter, one venv and the engines' pinned packages. */
export interface CorePythonPin {
  pythonVersion: string;
  venv: string;
  packages: readonly CorePythonPackage[];
}

export const CORE_PYTHON: CorePythonPin = {
  pythonVersion: "3.13",
  venv: "core313",
  packages: [
    { engine: "jobspy", requirement: "python-jobspy", version: "1.5.0" },
    { engine: "checkdmarc", requirement: "checkdmarc", version: "6.0.4" },
    { engine: "aiosmtplib", requirement: "aiosmtplib", version: "5.1.3" },
    { engine: "imap-tools", requirement: "imap-tools", version: "1.17.2" },
  ],
};

/** The console script inside a venv plus the arguments that make it a stdio MCP server. */
export interface McpCommand {
  script: string;
  args: readonly string[];
}

/** One MCP server's Python package, installed into its own venv. */
export interface McpServerPin {
  pythonVersion: string;
  venv: string;
  package: CorePythonPackage;
  command: McpCommand;
}

export const LINKEDIN_MCP: McpServerPin = {
  pythonVersion: "3.13",
  venv: "linkedin313",
  package: { engine: "linkedin-mcp", requirement: "mcp-server-linkedin", version: "4.32.0" },
  command: { script: "mcp-server-linkedin", args: [] },
};

/**
 * One browser engine release for one `<platform>-<arch>` target, taken from the
 * browser release modules. A null url, digest, size or version is not
 * installable: the installer refuses the target instead of trusting an
 * unverified download.
 */
export interface BrowserPin {
  version: string | null;
  url: string | null;
  sha256: string | null;
  size: number | null;
}

export interface BrowserEnginePin {
  /** Pins by `<platform>-<arch>`; a target with no entry is a refusal. */
  targets: Readonly<Record<string, BrowserPin>>;
}

const UNPINNED_BROWSER: BrowserPin = { version: null, url: null, sha256: null, size: null };

export const OBSCURA_VERSION = "0.2.9";

const OBSCURA_RELEASE = `https://github.com/h4ckf0r0day/obscura/releases/download/v${OBSCURA_VERSION}`;

// Upstream publishes the Windows engine as a zip holding obscura.exe, its
// worker and the VC runtime DLLs; the digest and size are of that zip. The
// browser installer installs one executable, so a consumer extracts
// obscura.exe from the archive before handing it to installBrowserEngine.
const OBSCURA_WIN32_X64: BrowserPin = {
  version: OBSCURA_VERSION,
  url: `${OBSCURA_RELEASE}/obscura-x86_64-windows.zip`,
  sha256: "3f0b770e5eee4aa2f3de8c0fff871cab47f5ec3c315312f7659b420acc9554e9",
  size: 72908826,
};

const AGENT_BROWSER_TARGETS: ReadonlyArray<{
  key: string;
  platform: NodeJS.Platform;
  arch: string;
  musl?: boolean;
}> = [
  { key: "darwin-arm64", platform: "darwin", arch: "arm64" },
  { key: "darwin-x64", platform: "darwin", arch: "x64" },
  { key: "linux-arm64", platform: "linux", arch: "arm64" },
  { key: "linux-musl-arm64", platform: "linux", arch: "arm64", musl: true },
  { key: "linux-musl-x64", platform: "linux", arch: "x64", musl: true },
  { key: "linux-x64", platform: "linux", arch: "x64" },
  { key: "win32-x64", platform: "win32", arch: "x64" },
];

function agentBrowserPin(target: (typeof AGENT_BROWSER_TARGETS)[number]): BrowserPin {
  const asset = resolveAgentBrowserReleaseAsset(target.platform, target.arch, target.musl ?? false);
  if (asset === null) return UNPINNED_BROWSER;
  return {
    version: agentBrowserReleaseVersion(asset),
    url: agentBrowserReleaseUrl(asset),
    sha256: asset.sha256,
    size: asset.bytes,
  };
}

export const BROWSER_ENGINE_PINS: Readonly<Record<string, BrowserEnginePin>> = {
  obscura: { targets: { "win32-x64": OBSCURA_WIN32_X64 } },
  "agent-browser": {
    targets: Object.fromEntries(AGENT_BROWSER_TARGETS.map((target) => [target.key, agentBrowserPin(target)])),
  },
};

export function browserTargetKey(platform: NodeJS.Platform, arch: string): string {
  return `${platform}-${arch}`;
}

/** The pin for this engine on this machine, or null where nothing is pinned. */
export function resolveBrowserPin(
  engine: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): BrowserPin | null {
  return BROWSER_ENGINE_PINS[engine]?.targets[browserTargetKey(platform, arch)] ?? null;
}

export function browserExecutableName(engine: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? `${engine}.exe` : engine;
}
