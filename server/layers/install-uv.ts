import { resolve as resolveUvDir } from "node:path";
// Installs the pinned uv runtime below DATA_DIR/engines/uv. The download is
// verified against the pin before anything reaches the engine directory, and
// the archive is unpacked in a staging folder that is always removed. A pin
// without a digest is a refusal, never a skipped check.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { listZipSync, readZipMemberSync } from "../zip-archive.ts";
import { downloadVerified, type Downloader } from "./installer.ts";
import { resolveUvPin, uvArchiveKind, uvExecutableName, type UvPin } from "./pins.ts";
import type { LayerStateStore } from "./store.ts";

const LAYER_ID = "uv";
const MAX_ARCHIVE_ENTRIES = 4096;
const MAX_ZIP_DIRECTORY_BYTES = 8 * 1024 * 1024;
const MAX_EXECUTABLE_BYTES = 256 * 1024 * 1024;

export type UvInstallFailureReason =
  | "pin-missing"
  | "size-mismatch"
  | "checksum-mismatch"
  | "archive-invalid";

export interface UvInstallSuccess {
  ok: true;
  status: "installed" | "already-installed";
  version: string;
  executable: string;
  size: number;
}

export interface UvInstallFailure {
  ok: false;
  reason: UvInstallFailureReason;
  detail: string;
}

export type UvInstallResult = UvInstallSuccess | UvInstallFailure;

export interface UvInstallOptions {
  downloader: Downloader;
  store: LayerStateStore;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  /** The pin for this run; tests override it, production resolves the table. */
  resolvePin?: () => UvPin | null;
  now?: () => Date;
}

function failure(reason: UvInstallFailureReason, detail: string): UvInstallFailure {
  return { ok: false, reason, detail };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const inflightUvInstalls = new Map<string, Promise<UvInstallResult>>();

export function installUvLayer(options: UvInstallOptions): Promise<UvInstallResult> {
  const dataDir = options.dataDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const key = `${resolveUvDir(dataDir)}|${platform}|${arch}`;
  const existing = inflightUvInstalls.get(key);
  if (existing) return existing;
  const run = runInstallUvLayer(options, dataDir, platform, arch).finally(() => {
    if (inflightUvInstalls.get(key) === run) inflightUvInstalls.delete(key);
  });
  inflightUvInstalls.set(key, run);
  return run;
}

async function runInstallUvLayer(
  options: UvInstallOptions,
  dataDir: string,
  platform: NodeJS.Platform,
  arch: string,
): Promise<UvInstallResult> {
  const now = options.now ?? (() => new Date());
  const resolvePin = options.resolvePin ?? (() => resolveUvPin(platform, arch));

  const pin = resolvePin();
  if (!pin) {
    return failure("pin-missing", `no pinned uv build for ${platform}-${arch}; refusing to install an unverified runtime`);
  }
  if (pin.sha256 === null || pin.size === null || pin.urls.length === 0) {
    return failure(
      "pin-missing",
      `the uv ${pin.version} pin for ${platform}-${arch} has no sha256, size or url; refusing to install an unverified runtime`,
    );
  }

  const engineDir = join(dataDir, "engines", LAYER_ID);
  const executable = join(engineDir, uvExecutableName(platform));
  const installed = options.store.read(LAYER_ID)?.installed;
  if (installed?.version === pin.version && installed.directory === engineDir && existsSync(executable)) {
    return {
      ok: true,
      status: "already-installed",
      version: pin.version,
      executable,
      size: statSync(executable).size,
    };
  }

  const verified = await downloadVerified(options.downloader, pin.urls, pin.sha256, pin.size);
  if (!verified.ok) {
    return failure(verified.reason, verified.detail);
  }
  const bytes = verified.download.bytes;

  const parent = join(dataDir, "engines");
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, ".uv-staging-"));
  try {
    let payload: Uint8Array | null;
    try {
      payload = await extractExecutable(bytes, verified.download.url, staging, platform);
    } catch (error) {
      return failure("archive-invalid", message(error));
    }
    if (payload === null) {
      return failure("archive-invalid", "the verified uv archive did not contain the uv executable");
    }
    if (payload.byteLength > MAX_EXECUTABLE_BYTES) {
      return failure("archive-invalid", `the uv executable is larger than ${MAX_EXECUTABLE_BYTES} bytes`);
    }

    mkdirSync(engineDir, { recursive: true });
    writeFileAtomic(executable, payload, { mode: 0o755 });

    const at = now().toISOString();
    const previous = options.store.read(LAYER_ID)?.installed;
    options.store.update(LAYER_ID, {
      version: pin.version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
      installed: {
        ...previous,
        installedAt: at,
        version: pin.version,
        directory: engineDir,
        engines: { ...previous?.engines, [LAYER_ID]: at },
        binary: true,
      },
    });
    return { ok: true, status: "installed", version: pin.version, executable, size: payload.byteLength };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function extractExecutable(
  archive: Uint8Array,
  url: string,
  staging: string,
  platform: NodeJS.Platform,
): Promise<Uint8Array | null> {
  const archivePath = join(staging, "uv-download");
  writeFileSync(archivePath, archive);
  const names = [uvExecutableName(platform), uvExecutableName(platform) === "uv" ? "uv.exe" : "uv"];
  const kind = uvArchiveKind(url);
  if (kind === "zip") return extractZipExecutable(archivePath, names);
  if (kind === "tar.gz") return extractTarExecutable(archivePath, staging, names);
  return null;
}

function extractZipExecutable(archivePath: string, names: readonly string[]): Uint8Array | null {
  const { records } = listZipSync(archivePath, {
    maxEntries: MAX_ARCHIVE_ENTRIES,
    maxDirectoryBytes: MAX_ZIP_DIRECTORY_BYTES,
  });
  for (const name of names) {
    const record = records.find((candidate) => candidate.member !== null && basename(candidate.name) === name);
    if (!record?.member) continue;
    if (record.uncompressedBytes > MAX_EXECUTABLE_BYTES) {
      throw new Error(`the uv executable is larger than ${MAX_EXECUTABLE_BYTES} bytes`);
    }
    return readZipMemberSync(archivePath, record.member);
  }
  return null;
}

async function extractTarExecutable(
  archivePath: string,
  staging: string,
  names: readonly string[],
): Promise<Uint8Array | null> {
  const out = join(staging, "out");
  mkdirSync(out, { recursive: true });
  const tar = await import("tar");
  await tar.x({
    file: archivePath,
    cwd: out,
    strict: true,
    preservePaths: false,
    preserveOwner: false,
    umask: 0o022,
  });
  const found = findExecutable(out, names);
  if (found === null) return null;
  if (statSync(found).size > MAX_EXECUTABLE_BYTES) {
    throw new Error(`the uv executable is larger than ${MAX_EXECUTABLE_BYTES} bytes`);
  }
  return readFileSync(found);
}

function findExecutable(root: string, names: readonly string[]): string | null {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      const nested = findExecutable(path, names);
      if (nested !== null) return nested;
    } else if (entry.isFile() && names.includes(entry.name)) {
      return path;
    }
  }
  return null;
}
