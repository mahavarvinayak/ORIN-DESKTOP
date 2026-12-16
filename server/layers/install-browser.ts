// Installs the pinned browser engines below DATA_DIR/engines/<engine>. The
// download is verified against the pin before anything reaches the engine
// directory, and a target with no digest is a refusal, never a skipped check.
// A second run whose record and executable are already in place does nothing.
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, normalize, resolve, sep } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { listZipSync, readZipMemberSync } from "../zip-archive.ts";
import { downloadVerified, installBinary, type Downloader, type InstallResult } from "./installer.ts";
import { browserExecutableName, resolveBrowserPin, withOptionalMirror, type BrowserPin } from "./pins.ts";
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
    const rootPrefix = rootResolved.endsWith(sep) ? rootResolved : rootResolved + sep;
    const files: Array<{ member: NonNullable<(typeof records)[number]["member"]>; parts: string[] }> = [];
    for (const record of records) {
      if (!record.member || record.name.endsWith("/") || record.name.endsWith("\\")) continue;
      const cleanRel = normalize(record.name).replace(/^(\.\.(\/|\\|$))+/, "");
      const parts = cleanRel.split(/[\\/]+/).filter((p) => Boolean(p) && p !== "." && p !== "..");
      if (parts.length > 0) files.push({ member: record.member, parts });
    }
    // Strip shared wrapper folder(s) uniformly so the executable and its sibling DLLs stay together.
    while (files.length > 0 && files.every((f) => f.parts.length > 1 && f.parts[0] === files[0]!.parts[0])) {
      for (const f of files) f.parts.shift();
    }
    let foundExe: string | null = null;
    const expectedLower = expectedExeName.toLowerCase();
    for (const file of files) {
      const outPath = resolve(targetDir, ...file.parts);
      if (!outPath.startsWith(rootPrefix)) continue;
      mkdirSync(dirname(outPath), { recursive: true });
      const data = readZipMemberSync(zipPath, file.member);
      const isExe = basename(outPath).toLowerCase() === expectedLower;
      writeFileAtomic(outPath, data, { mode: isExe ? 0o755 : 0o644 });
      if (isExe) foundExe = outPath;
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

  const assetName = pin.url.split("/").pop();
  const pinUrls = withOptionalMirror([pin.url], assetName ? `${engine}/${version}/${assetName}` : undefined);
  if (pin.url.toLowerCase().endsWith(".zip")) {
    let verified;
    try {
      verified = await downloadVerified(options.downloader, pinUrls, pin.sha256, pin.size);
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
      result = await installBinary(options.downloader, pinUrls, executable, pin.sha256, pin.size);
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
  const engines = options.engines ?? BROWSER_ENGINE_IDS;
  const results = await Promise.all(engines.map((engine) => installBrowserEngine(engine, options)));
  return { ok: results.every((result) => result.ok), results };
}
