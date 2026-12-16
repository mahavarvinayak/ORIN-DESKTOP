// Installers for the 4 pinned engines previously omitted from auto-provisioning:
// 1. go (runtime)
// 2. google-maps-scraper (Go binary built via pinned Go)
// 3. check-if-email-exists (Reacher tar.gz binary)
// 4. theharvester (isolated Python 3.13 venv via pinned uv)
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, resolve, sep } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { listZipSync, readZipMemberSync } from "../zip-archive.ts";
import {
  createFetchDownloader,
  downloadVerified,
  ensurePython,
  ensureVenv,
  installBinary,
  installPythonPackages,
  type Downloader,
  type ProcessRunner,
} from "./installer.ts";
import { installUvLayer } from "./install-uv.ts";
import {
  goExecutableName,
  MAPS_SCRAPER_MODULE,
  MAPS_SCRAPER_VERSION,
  reacherExecutableName,
  resolveGoPin,
  resolveMapsScraperPin,
  resolveReacherPin,
  withOptionalMirror,
  type GoPin,
  type MapsScraperPin,
} from "./pins.ts";
import type { LayerStateStore } from "./store.ts";

export interface ExtraLayerResult {
  ok: boolean;
  layerId: string;
  status: "installed" | "already-installed" | "failed";
  detail?: string;
}

const THEHARVESTER_VERSION = "4.11.1";
const THEHARVESTER_SPEC =
  "https://github.com/laramies/theHarvester/archive/refs/tags/4.11.1.tar.gz#sha256=73a931f6e346972939203a82ae38fed24570b3137bfce5d1ae5517e8284df6df";

function findFileRecursive(root: string, names: readonly string[]): string | null {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      const nested = findFileRecursive(full, names);
      if (nested) return nested;
    } else if (entry.isFile() && names.includes(entry.name)) {
      return full;
    }
  }
  return null;
}

function extractZipWithTar(zipPath: string, outDir: string): Promise<boolean> {
  if (process.platform !== "win32") return Promise.resolve(false);
  return new Promise((resolveDone) => {
    execFile("tar.exe", ["-xf", zipPath, "-C", outDir], { windowsHide: true, timeout: 180_000 }, (err) => {
      resolveDone(!err);
    });
  });
}

async function extractZipAsyncChunked(zipPath: string, outDir: string): Promise<void> {
  const { records } = listZipSync(zipPath, { maxEntries: 30000, maxDirectoryBytes: 32 * 1024 * 1024 });
  const rootResolved = resolve(outDir);
  const rootPrefix = rootResolved.endsWith(sep) ? rootResolved : rootResolved + sep;
  let processed = 0;
  for (const record of records) {
    if (!record.member || record.name.endsWith("/")) continue;
    const cleanRel = normalize(record.name).replace(/^(\.\.(\/|\\|$))+/, "");
    const outPath = resolve(outDir, cleanRel);
    if (!outPath.startsWith(rootPrefix)) continue;
    mkdirSync(dirname(outPath), { recursive: true });
    const data = readZipMemberSync(zipPath, record.member);
    writeFileSync(outPath, data, { mode: outPath.endsWith(".exe") ? 0o755 : 0o644 });
    processed += 1;
    if (processed % 50 === 0) {
      await new Promise<void>((r) => setImmediate(r));
    }
  }
}

export async function installGoLayer(options: {
  downloader: Downloader;
  store: LayerStateStore;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  resolvePin?: () => GoPin | null;
}): Promise<ExtraLayerResult & { executable?: string }> {
  const layerId = "go";
  const dataDir = options.dataDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const pin = options.resolvePin ? options.resolvePin() : resolveGoPin(platform, arch);
  if (!pin) {
    return { ok: false, layerId, status: "failed", detail: `No pinned Go build for ${platform}-${arch}` };
  }

  const runtimeRoot = join(dataDir, "runtimes");
  const goDir = join(runtimeRoot, "go");
  const goExe = join(goDir, "bin", goExecutableName(platform));
  const at = new Date().toISOString();

  if (existsSync(goExe)) {
    options.store.updateWith(layerId, (state) => ({
      ...state,
      version: pin.version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
      installed: state.installed ?? {
        installedAt: at,
        version: pin.version,
        directory: goDir,
        engines: { go: at },
        binary: true,
      },
    }));
    return { ok: true, layerId, status: "already-installed", executable: goExe };
  }

  const goAsset = pin.url.split("/").pop();
  const goUrls = withOptionalMirror([pin.url], goAsset ? `go/${pin.version}/${goAsset}` : undefined);
  const verified = await downloadVerified(options.downloader, goUrls, pin.sha256, pin.size);
  if (!verified.ok) {
    return { ok: false, layerId, status: "failed", detail: verified.detail };
  }

  mkdirSync(runtimeRoot, { recursive: true });
  const staging = mkdtempSync(join(runtimeRoot, ".go-staging-"));
  try {
    const zipPath = join(staging, "go.zip");
    const outDir = join(staging, "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(zipPath, verified.download.bytes);
    const usedTar = await extractZipWithTar(zipPath, outDir);
    const stagedGoDir = join(outDir, "go");
    const stagedGoExe = join(stagedGoDir, "bin", goExecutableName(platform));
    if (!usedTar || !existsSync(stagedGoExe)) {
      rmSync(outDir, { recursive: true, force: true });
      mkdirSync(outDir, { recursive: true });
      await extractZipAsyncChunked(zipPath, outDir);
    }
    if (!existsSync(stagedGoExe)) {
      return { ok: false, layerId, status: "failed", detail: "Go archive extracted but bin/go.exe was not found" };
    }
    if (existsSync(goDir)) rmSync(goDir, { recursive: true, force: true });
    try {
      renameSync(stagedGoDir, goDir);
    } catch {
      cpSync(stagedGoDir, goDir, { recursive: true, force: true });
    }
    if (!existsSync(goExe)) {
      return { ok: false, layerId, status: "failed", detail: "Go archive extracted but bin/go.exe was not found" };
    }
    const doneAt = new Date().toISOString();
    options.store.updateWith(layerId, (state) => ({
      ...state,
      version: pin.version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: doneAt },
      installed: {
        installedAt: doneAt,
        version: pin.version,
        directory: goDir,
        engines: { go: doneAt },
        binary: true,
      },
    }));
    return { ok: true, layerId, status: "installed", executable: goExe };
  } catch (err) {
    return { ok: false, layerId, status: "failed", detail: err instanceof Error ? err.message : String(err) };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export async function installMapsScraperLayer(options: {
  downloader: Downloader;
  runner: ProcessRunner;
  store: LayerStateStore;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  resolvePin?: () => MapsScraperPin | null;
}): Promise<ExtraLayerResult> {
  const layerId = "google-maps-scraper";
  const dataDir = options.dataDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const engineDir = join(dataDir, "engines", layerId);
  const exeName = platform === "win32" ? "google-maps-scraper.exe" : "google-maps-scraper";
  const exePath = join(engineDir, exeName);
  const at = new Date().toISOString();

  if (existsSync(exePath)) {
    options.store.updateWith(layerId, (state) => ({
      ...state,
      version: MAPS_SCRAPER_VERSION,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
      installed: state.installed ?? {
        installedAt: at,
        version: MAPS_SCRAPER_VERSION,
        directory: engineDir,
        engines: { [layerId]: at },
        binary: true,
      },
    }));
    return { ok: true, layerId, status: "already-installed" };
  }

  const binaryPin = options.resolvePin ? options.resolvePin() : resolveMapsScraperPin(platform, arch);
  if (binaryPin) {
    const mapAsset = binaryPin.url.split("/").pop();
    const mapUrls = withOptionalMirror([binaryPin.url], mapAsset ? `maps-scraper/${binaryPin.version}/${mapAsset}` : undefined);
    const binRes = await installBinary(options.downloader, mapUrls, exePath, binaryPin.sha256, binaryPin.size, { mode: 0o755 });
    if (!binRes.ok) {
      return { ok: false, layerId, status: "failed", detail: binRes.detail };
    }
    const doneAt = new Date().toISOString();
    options.store.updateWith(layerId, (state) => ({
      ...state,
      version: binaryPin.version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: doneAt },
      installed: {
        installedAt: doneAt,
        version: binaryPin.version,
        directory: engineDir,
        engines: { [layerId]: doneAt },
        binary: true,
      },
    }));
    return { ok: true, layerId, status: binRes.skipped ? "already-installed" : "installed" };
  }

  const goRes = await installGoLayer(options);
  if (!goRes.ok || !goRes.executable) {
    return { ok: false, layerId, status: "failed", detail: `Go runtime unavailable: ${goRes.detail ?? "unknown"}` };
  }

  mkdirSync(engineDir, { recursive: true });
  const goRoot = join(dataDir, "runtimes", "go");
  const goCache = join(dataDir, "runtimes", "go-cache");
  const goPath = join(dataDir, "runtimes", "gopath");
  mkdirSync(goCache, { recursive: true });
  mkdirSync(goPath, { recursive: true });

  const outcome = await options.runner.run(
    goRes.executable,
    ["install", `${MAPS_SCRAPER_MODULE}@${MAPS_SCRAPER_VERSION}`],
    {
      env: {
        ...process.env,
        GOROOT: goRoot,
        GOPATH: goPath,
        GOCACHE: goCache,
        GOBIN: engineDir,
      },
    },
  );
  if (outcome.code !== 0 || !existsSync(exePath)) {
    return {
      ok: false,
      layerId,
      status: "failed",
      detail: outcome.stderr.trim() || `go install exited with ${outcome.code}`,
    };
  }

  const doneAt = new Date().toISOString();
  options.store.updateWith(layerId, (state) => ({
    ...state,
    version: MAPS_SCRAPER_VERSION,
    enabled: true,
    lastHealth: { status: "ready", checkedAt: doneAt },
    installed: {
      installedAt: doneAt,
      version: MAPS_SCRAPER_VERSION,
      directory: engineDir,
      engines: { [layerId]: doneAt },
      binary: true,
    },
  }));
  return { ok: true, layerId, status: "installed" };
}

export async function installReacherLayer(options: {
  downloader: Downloader;
  store: LayerStateStore;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
}): Promise<ExtraLayerResult> {
  const layerId = "check-if-email-exists";
  const dataDir = options.dataDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const pin = resolveReacherPin(platform, arch);
  if (!pin) {
    return { ok: false, layerId, status: "failed", detail: `No pinned email verification binary for ${platform}-${arch}` };
  }

  const engineDir = join(dataDir, "engines", layerId);
  const exeName = reacherExecutableName(platform);
  const exePath = join(engineDir, exeName);
  const at = new Date().toISOString();

  if (existsSync(exePath)) {
    options.store.updateWith(layerId, (state) => ({
      ...state,
      version: pin.version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
      installed: state.installed ?? {
        installedAt: at,
        version: pin.version,
        directory: engineDir,
        engines: { [layerId]: at },
        binary: true,
      },
    }));
    return { ok: true, layerId, status: "already-installed" };
  }

  const reacherAsset = pin.url.split("/").pop();
  const reacherUrls = withOptionalMirror([pin.url], reacherAsset ? `reacher/${pin.version}/${reacherAsset}` : undefined);
  const verified = await downloadVerified(options.downloader, reacherUrls, pin.sha256, pin.size);
  if (!verified.ok) {
    return { ok: false, layerId, status: "failed", detail: verified.detail };
  }

  const parent = join(dataDir, "engines");
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, ".reacher-staging-"));
  try {
    const archivePath = join(staging, "reacher.tar.gz");
    writeFileSync(archivePath, verified.download.bytes);
    const out = join(staging, "out");
    mkdirSync(out, { recursive: true });
    const tar = await import("tar");
    await tar.x({
      file: archivePath,
      cwd: out,
      strict: true,
      preservePaths: false,
      preserveOwner: false,
    });
    const found = findFileRecursive(out, [exeName, "check_if_email_exists.exe", "check_if_email_exists"]);
    if (!found) {
      return { ok: false, layerId, status: "failed", detail: `Archive did not contain ${exeName}` };
    }
    mkdirSync(engineDir, { recursive: true });
    writeFileAtomic(exePath, readFileSync(found), { mode: 0o755 });
    statSync(exePath);

    const doneAt = new Date().toISOString();
    options.store.updateWith(layerId, (state) => ({
      ...state,
      version: pin.version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: doneAt },
      installed: {
        installedAt: doneAt,
        version: pin.version,
        directory: engineDir,
        engines: { [layerId]: doneAt },
        binary: true,
      },
    }));
    return { ok: true, layerId, status: "installed" };
  } catch (err) {
    return { ok: false, layerId, status: "failed", detail: err instanceof Error ? err.message : String(err) };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export async function installHarvesterLayer(options: {
  runner: ProcessRunner;
  store: LayerStateStore;
  downloader?: Downloader;
  dataDir?: string;
  platform?: NodeJS.Platform;
}): Promise<ExtraLayerResult> {
  const layerId = "theharvester";
  const dataDir = options.dataDir ?? DATA_DIR;
  const venvDir = join(dataDir, "venvs", "harvester");
  const at = new Date().toISOString();
  const existing = options.store.read(layerId)?.installed;

  if (existing?.version === THEHARVESTER_VERSION && existsSync(venvDir)) {
    options.store.updateWith(layerId, (state) => ({
      ...state,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
    }));
    return { ok: true, layerId, status: "already-installed" };
  }

  const uv = await installUvLayer({
    downloader: options.downloader ?? createFetchDownloader((url, init) => fetch(url, init)),
    store: options.store,
    dataDir,
    ...(options.platform ? { platform: options.platform } : {}),
  });
  if (!uv.ok) {
    return { ok: false, layerId, status: "failed", detail: `uv unavailable: ${uv.detail}` };
  }

  const py = await ensurePython(options.runner, "3.13", uv.executable);
  if (py.code !== 0) {
    return { ok: false, layerId, status: "failed", detail: py.stderr.trim() || `python 3.13 failed (${py.code})` };
  }
  const venv = await ensureVenv(options.runner, uv.executable, venvDir, "3.13");
  if (venv.code !== 0) {
    return { ok: false, layerId, status: "failed", detail: venv.stderr.trim() || `venv failed (${venv.code})` };
  }
  const pkg = await installPythonPackages(options.runner, uv.executable, venvDir, [THEHARVESTER_SPEC]);
  if (pkg.code !== 0) {
    return { ok: false, layerId, status: "failed", detail: pkg.stderr.trim() || `theHarvester install failed (${pkg.code})` };
  }

  const doneAt = new Date().toISOString();
  options.store.updateWith(layerId, (state) => ({
    ...state,
    version: THEHARVESTER_VERSION,
    enabled: true,
    lastHealth: { status: "ready", checkedAt: doneAt },
    installed: {
      installedAt: doneAt,
      version: THEHARVESTER_VERSION,
      directory: venvDir,
      runtime: { uv: uv.executable, python: "3.13", venv: "harvester" },
      engines: { [layerId]: doneAt },
    },
  }));
  return { ok: true, layerId, status: "installed" };
}
