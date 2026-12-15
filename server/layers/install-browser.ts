// Installs the pinned browser engines below DATA_DIR/engines/<engine>. The
// download is verified against the pin before anything reaches the engine
// directory, and a target with no digest is a refusal, never a skipped check.
// A second run whose record and executable are already in place does nothing.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { DATA_DIR } from "../config.ts";
import { installBinary, type Downloader, type InstallResult } from "./installer.ts";
import { browserExecutableName, resolveBrowserPin, type BrowserPin } from "./pins.ts";
import type { LayerStateStore } from "./store.ts";

export const BROWSER_ENGINE_IDS = ["obscura", "agent-browser"] as const;
export type BrowserEngineId = (typeof BROWSER_ENGINE_IDS)[number];

export type BrowserInstallFailureReason =
  | "pin-missing"
  | "checksum-mismatch"
  | "size-mismatch"
  | "download-failed";

export interface BrowserInstallSuccess {
  ok: true;
  status: "installed" | "already-installed";
  engine: string;
  version: string;
  executable: string;
  size: number;
}

export interface BrowserInstallFailure {
  ok: false;
  engine: string;
  reason: BrowserInstallFailureReason;
  detail: string;
}

export type BrowserInstallResult = BrowserInstallSuccess | BrowserInstallFailure;

export interface BrowserInstallReport {
  ok: boolean;
  results: readonly BrowserInstallResult[];
}

export interface BrowserInstallOptions {
  downloader: Downloader;
  store: LayerStateStore;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  /** The engines to install; defaults to every browser engine. */
  engines?: readonly string[];
  /** The pin for one engine; tests override it, production resolves the table. */
  resolvePin?: (engine: string) => BrowserPin | null;
  now?: () => Date;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function installBrowserEngine(
  engine: string,
  options: BrowserInstallOptions,
): Promise<BrowserInstallResult> {
  const dataDir = options.dataDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const now = options.now ?? (() => new Date());
  const pin = (options.resolvePin ?? ((id) => resolveBrowserPin(id, platform, arch)))(engine);

  if (
    pin === null ||
    pin.version === null ||
    pin.url === null ||
    pin.sha256 === null ||
    pin.size === null
  ) {
    return {
      ok: false,
      engine,
      reason: "pin-missing",
      detail: `no pinned ${engine} build for ${platform}-${arch}; refusing to install an unverified binary`,
    };
  }

  const engineDir = join(dataDir, "engines", engine);
  const executable = join(engineDir, browserExecutableName(engine, platform));
  const version = pin.version;
  const installed = options.store.read(engine)?.installed;
  if (installed?.version === version && installed.directory === engineDir && existsSync(executable)) {
    return {
      ok: true,
      status: "already-installed",
      engine,
      version,
      executable,
      size: statSync(executable).size,
    };
  }

  let result: InstallResult;
  try {
    result = await installBinary(options.downloader, [pin.url], executable, pin.sha256, pin.size);
  } catch (error) {
    return { ok: false, engine, reason: "download-failed", detail: message(error) };
  }
  if (!result.ok) {
    return { ok: false, engine, reason: result.reason, detail: result.detail };
  }

  const at = now().toISOString();
  options.store.updateWith(engine, (state) => {
    const previous = state.installed;
    return {
      ...state,
      version,
      enabled: true,
      installed: {
        ...previous,
        installedAt: at,
        version,
        directory: engineDir,
        engines: { ...previous?.engines, [engine]: at },
        binary: true,
      },
    };
  });

  return {
    ok: true,
    status: result.skipped ? "already-installed" : "installed",
    engine,
    version,
    executable,
    size: result.size,
  };
}

export async function installBrowserLayers(options: BrowserInstallOptions): Promise<BrowserInstallReport> {
  const results: BrowserInstallResult[] = [];
  for (const engine of options.engines ?? BROWSER_ENGINE_IDS) {
    results.push(await installBrowserEngine(engine, options));
  }
  return { ok: results.every((result) => result.ok), results };
}
