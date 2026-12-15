// Installs the pinned browser engines below DATA_DIR/engines/<engine>. The
// download is verified against the pin before anything reaches the engine
// directory, and a target with no digest is a refusal, never a skipped check.
// A second run whose record and executable are already in place does nothing.
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, normalize, resolve } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { listZipSync, readZipMemberSync } from "../zip-archive.ts";
import { downloadVerified, installBinary, type Downloader, type InstallResult } from "./installer.ts";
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

function extractZipToDir(archiveBytes: Uint8Array, targetDir: string, expectedExeName: string): { ok: true; executable: string; size: number } | { ok: false; detail: string } {
  mkdirSync(targetDir, { recursive: true });
  const staging = mkdtempSync(join(dirname(targetDir), ".browser-zip-"));
  try {
    const zipPath = join(staging, "archive.zip");
    writeFileSync(zipPath, archiveBytes);
    const { records } = listZipSync(zipPath, { maxEntries: 4096, maxDirectoryBytes: 16 * 1024 * 1024 });
    const rootResolved = resolve(targetDir);
    let foundExe: string | null = null;
    for (const record of records) {
      if (!record.member || record.name.endsWith("/")) continue;
      const cleanRel = normalize(record.name).replace(/^(\.\.(\/|\\|$))+/, "");
      // Flatten single top-level directory if present or preserve relative layout safely inside targetDir
      const parts = cleanRel.split(/[\\/]+/).filter(Boolean);
      const relOut = parts.length > 1 && basename(record.name).toLowerCase() === expectedExeName.toLowerCase()
        ? expectedExeName
        : parts.join("/");
      const outPath = resolve(targetDir, relOut);
      if (!outPath.startsWith(rootResolved)) continue;
      mkdirSync(dirname(outPath), { recursive: true });
      const data = readZipMemberSync(zipPath, record.member);
      writeFileAtomic(outPath, data, { mode: basename(outPath).toLowerCase() === expectedExeName.toLowerCase() ? 0o755 : 0o644 });
      if (basename(outPath).toLowerCase() === expectedExeName.toLowerCase()) {
        foundExe = outPath;
      }
    }
    const finalExe = foundExe ?? join(targetDir, expectedExeName);
    if (!existsSync(finalExe)) {
      return { ok: false, detail: `zip archive did not contain ${expectedExeName}` };
    }
    return { ok: true, executable: finalExe, size: statSync(finalExe).size };
  } catch (error) {
    return { ok: false, detail: message(error) };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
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
  const exeName = browserExecutableName(engine, platform);
  const executable = join(engineDir, exeName);
  const version = pin.version;
  const installed = options.store.read(engine)?.installed;
  if (installed?.version === version && installed.directory === engineDir && existsSync(executable)) {
    const at = now().toISOString();
    options.store.updateWith(engine, (state) => ({
      ...state,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
    }));
    return {
      ok: true,
      status: "already-installed",
      engine,
      version,
      executable,
      size: statSync(executable).size,
    };
  }

  let finalExe = executable;
  let finalSize = 0;
  let skipped = false;

  if (pin.url.toLowerCase().endsWith(".zip")) {
    let verified;
    try {
      verified = await downloadVerified(options.downloader, [pin.url], pin.sha256, pin.size);
    } catch (error) {
      return { ok: false, engine, reason: "download-failed", detail: message(error) };
    }
    if (!verified.ok) {
      return { ok: false, engine, reason: verified.reason, detail: verified.detail };
    }
    const extracted = extractZipToDir(verified.download.bytes, engineDir, exeName);
    if (!extracted.ok) {
      return { ok: false, engine, reason: "download-failed", detail: extracted.detail };
    }
    finalExe = extracted.executable;
    finalSize = extracted.size;
  } else {
    let result: InstallResult;
    try {
      result = await installBinary(options.downloader, [pin.url], executable, pin.sha256, pin.size);
    } catch (error) {
      return { ok: false, engine, reason: "download-failed", detail: message(error) };
    }
    if (!result.ok) {
      return { ok: false, engine, reason: result.reason, detail: result.detail };
    }
    finalSize = result.size;
    skipped = Boolean(result.skipped);
  }

  const at = now().toISOString();
  options.store.updateWith(engine, (state) => {
    const previous = state.installed;
    return {
      ...state,
      version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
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
    status: skipped ? "already-installed" : "installed",
    engine,
    version,
    executable: finalExe,
    size: finalSize,
  };
}

export async function installBrowserLayers(options: BrowserInstallOptions): Promise<BrowserInstallReport> {
  const results: BrowserInstallResult[] = [];
  for (const engine of options.engines ?? BROWSER_ENGINE_IDS) {
    results.push(await installBrowserEngine(engine, options));
  }
  return { ok: results.every((result) => result.ok), results };
}
