// Installers for the 4 pinned engines previously omitted from auto-provisioning:
// 1. go (runtime)
// 2. google-maps-scraper (Go binary built via pinned Go)
// 3. check-if-email-exists (Reacher tar.gz binary)
// 4. theharvester (isolated Python 3.13 venv via pinned uv)
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, resolve } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { listZipSync, readZipMemberSync } from "../zip-archive.ts";
import {
  createFetchDownloader,
  downloadVerified,
  ensurePython,
  ensureVenv,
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
  resolveReacherPin,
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

export async function installGoLayer(options: {
  downloader: Downloader;
  store: LayerStateStore;
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
}): Promise<ExtraLayerResult & { executable?: string }> {
  const layerId = "go";
  const dataDir = options.dataDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const pin = resolveGoPin(platform, arch);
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

  const verified = await downloadVerified(options.downloader, [pin.url], pin.sha256, pin.size);
  if (!verified.ok) {
    return { ok: false, layerId, status: "failed", detail: verified.detail };
  }

  mkdirSync(runtimeRoot, { recursive: true });
  const staging = mkdtempSync(join(runtimeRoot, ".go-staging-"));
  try {
    const zipPath = join(staging, "go.zip");
    writeFileSync(zipPath, verified.download.bytes);
    const { records } = listZipSync(zipPath, { maxEntries: 30000, maxDirectoryBytes: 32 * 1024 * 1024 });
    const rootResolved = resolve(runtimeRoot);
    for (const record of records) {
      if (!record.member || record.name.endsWith("/")) continue;
      const cleanRel = normalize(record.name).replace(/^(\.\.(\/|\\|$))+/, "");
      const outPath = resolve(runtimeRoot, cleanRel);
      if (!outPath.startsWith(rootResolved)) continue;
      mkdirSync(dirname(outPath), { recursive: true });
      const data = readZipMemberSync(zipPath, record.member);
      writeFileAtomic(outPath, data, { mode: outPath.endsWith(".exe") ? 0o755 : 0o644 });
    }
    if (!existsSync(goExe)) {
      return { ok: false, layerId, status: "failed", detail: "Go archive extracted but bin/go.exe was not found" };
    }
    options.store.updateWith(layerId, (state) => ({
      ...state,
      version: pin.version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
      installed: {
        installedAt: at,
        version: pin.version,
        directory: goDir,
        engines: { go: at },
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
}): Promise<ExtraLayerResult> {
  const layerId = "google-maps-scraper";
  const dataDir = options.dataDir ?? DATA_DIR;
  const platform = options.platform ?? process.platform;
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

  options.store.updateWith(layerId, (state) => ({
    ...state,
    version: MAPS_SCRAPER_VERSION,
    enabled: true,
    lastHealth: { status: "ready", checkedAt: at },
    installed: {
      installedAt: at,
      version: MAPS_SCRAPER_VERSION,
      directory: engineDir,
      engines: { [layerId]: at },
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

  const verified = await downloadVerified(options.downloader, [pin.url], pin.sha256, pin.size);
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

    options.store.updateWith(layerId, (state) => ({
      ...state,
      version: pin.version,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
      installed: {
        installedAt: at,
        version: pin.version,
        directory: engineDir,
        engines: { [layerId]: at },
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
    downloader: createFetchDownloader((url) => fetch(url)),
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

  options.store.updateWith(layerId, (state) => ({
    ...state,
    version: THEHARVESTER_VERSION,
    enabled: true,
    lastHealth: { status: "ready", checkedAt: at },
    installed: {
      installedAt: at,
      version: THEHARVESTER_VERSION,
      directory: venvDir,
      runtime: { uv: uv.executable, python: "3.13", venv: "harvester" },
      engines: { [layerId]: at },
    },
  }));
  return { ok: true, layerId, status: "installed" };
}
