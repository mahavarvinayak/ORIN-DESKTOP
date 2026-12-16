// The shared Python layer below DATA_DIR/venvs/<venv>: install the pinned uv
// runtime, the pinned interpreter, the venv and every engine's pinned package.
// A package whose pin has no version is refused before any process runs, so an
// unpinned install is never attempted. A second run whose record and venv are
// already in place does nothing.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { DATA_DIR } from "../config.ts";
import {
  createFetchDownloader,
  ensurePython,
  ensureVenv,
  installPythonPackages,
  type Downloader,
  type ProcessOutcome,
  type ProcessRunner,
} from "./installer.ts";
import { installUvLayer, type UvInstallResult } from "./install-uv.ts";
import { CORE_PYTHON, type CorePythonPackage, type CorePythonPin } from "./pins.ts";
import type { LayerStateStore } from "./store.ts";

export const CORE_LAYER_ID = "core";

export type CoreInstallFailureReason =
  | "pin-missing"
  | "uv-failed"
  | "python-failed"
  | "venv-failed"
  | "packages-failed";

export interface CoreInstallSuccess {
  ok: true;
  status: "installed" | "already-installed";
  python: string;
  venv: string;
  venvDir: string;
  packages: readonly string[];
}

export interface CoreInstallFailure {
  ok: false;
  reason: CoreInstallFailureReason;
  detail: string;
  outcome?: ProcessOutcome;
}

export type CoreInstallResult = CoreInstallSuccess | CoreInstallFailure;

export interface CoreInstallOptions {
  runner: ProcessRunner;
  store: LayerStateStore;
  downloader?: Downloader;
  dataDir?: string;
  pin?: CorePythonPin;
  platform?: NodeJS.Platform;
  /** Ensures the pinned uv runtime; tests inject a fake, production installs the verified release. */
  ensureUv?: () => Promise<UvInstallResult>;
  now?: () => Date;
}

interface ResolvedSpecs {
  specs: string[];
  missing: string[];
}

function resolveSpecs(packages: readonly CorePythonPackage[]): ResolvedSpecs {
  const specs: string[] = [];
  const missing: string[] = [];
  for (const pkg of packages) {
    if (pkg.version === null) missing.push(pkg.requirement);
    else specs.push(`${pkg.requirement}==${pkg.version}`);
  }
  return { specs, missing };
}

function outcomeDetail(step: string, target: string, outcome: ProcessOutcome): string {
  const stderr = outcome.stderr.trim();
  return `${step} ${target} failed with exit ${outcome.code}${stderr ? `: ${stderr}` : ""}`;
}

export async function installCoreLayer(options: CoreInstallOptions): Promise<CoreInstallResult> {
  const { runner, store } = options;
  const dataDir = options.dataDir ?? DATA_DIR;
  const pin = options.pin ?? CORE_PYTHON;
  const now = options.now ?? (() => new Date());
  const venvDir = join(dataDir, "venvs", pin.venv);

  const { specs, missing } = resolveSpecs(pin.packages);
  if (missing.length > 0) {
    return {
      ok: false,
      reason: "pin-missing",
      detail: `no pinned version for ${missing.join(", ")}; refusing to install unpinned python packages`,
    };
  }

  const installed = store.read(CORE_LAYER_ID)?.installed;
  const runtime = installed?.runtime;
  const recorded = installed?.engines ?? {};
  const alreadyInstalled =
    installed !== undefined &&
    runtime !== undefined &&
    runtime.python === pin.pythonVersion &&
    runtime.venv === pin.venv &&
    pin.packages.every((pkg) => recorded[pkg.engine] !== undefined) &&
    existsSync(venvDir);
  if (alreadyInstalled) {
    const at = now().toISOString();
    const runtimeRecord = { uv: runtime.uv, python: pin.pythonVersion, venv: pin.venv };
    for (const pkg of pin.packages) {
      const card = store.read(pkg.engine);
      if (!card?.installed || card.lastHealth?.status !== "ready") {
        const installedAt = recorded[pkg.engine] ?? installed.installedAt ?? at;
        store.updateWith(pkg.engine, (state) => ({
          ...state,
          version: pkg.version ?? pin.pythonVersion,
          enabled: true,
          lastHealth: { status: "ready", checkedAt: at },
          installed: {
            installedAt,
            version: pkg.version ?? pin.pythonVersion,
            directory: venvDir,
            runtime: runtimeRecord,
            engines: { ...(state.installed?.engines ?? {}), [pkg.engine]: installedAt },
          },
        }));
      }
    }
    return {
      ok: true,
      status: "already-installed",
      python: pin.pythonVersion,
      venv: pin.venv,
      venvDir,
      packages: specs,
    };
  }

  const ensureUv =
    options.ensureUv ??
    (() =>
      installUvLayer({
        downloader: options.downloader ?? createFetchDownloader((url, init) => fetch(url, init)),
        store,
        dataDir,
        ...(options.platform === undefined ? {} : { platform: options.platform }),
      }));
  const uv = await ensureUv();
  if (!uv.ok) {
    return { ok: false, reason: "uv-failed", detail: `the uv runtime is not installed (${uv.reason}): ${uv.detail}` };
  }
  const uvBin = uv.executable;

  const python = await ensurePython(runner, pin.pythonVersion, uvBin);
  if (python.code !== 0) {
    return {
      ok: false,
      reason: "python-failed",
      detail: outcomeDetail("python", pin.pythonVersion, python),
      outcome: python,
    };
  }

  const venv = await ensureVenv(runner, uvBin, venvDir, pin.pythonVersion);
  if (venv.code !== 0) {
    return { ok: false, reason: "venv-failed", detail: outcomeDetail("venv", pin.venv, venv), outcome: venv };
  }

  const packages = await installPythonPackages(runner, uvBin, venvDir, specs);
  if (packages.code !== 0) {
    return {
      ok: false,
      reason: "packages-failed",
      detail: outcomeDetail("packages", specs.join(" "), packages),
      outcome: packages,
    };
  }

  const at = now().toISOString();
  const runtimeRecord = { uv: uvBin, python: pin.pythonVersion, venv: pin.venv };
  store.updateWith(CORE_LAYER_ID, (state) => {
    const previous = state.installed;
    return {
      ...state,
      version: pin.pythonVersion,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
      installed: {
        installedAt: at,
        version: pin.pythonVersion,
        directory: venvDir,
        runtime: runtimeRecord,
        engines: {
          ...(previous?.engines ?? {}),
          ...Object.fromEntries(pin.packages.map((pkg) => [pkg.engine, at])),
        },
      },
    };
  });
  // Mirror installed + ready state onto each individual Python layer card (jobspy, checkdmarc, aiosmtplib, imap-tools)
  for (const pkg of pin.packages) {
    store.updateWith(pkg.engine, (state) => ({
      ...state,
      version: pkg.version ?? pin.pythonVersion,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at },
      installed: {
        installedAt: at,
        version: pkg.version ?? pin.pythonVersion,
        directory: venvDir,
        runtime: runtimeRecord,
        engines: { ...(state.installed?.engines ?? {}), [pkg.engine]: at },
      },
    }));
  }

  return {
    ok: true,
    status: "installed",
    python: pin.pythonVersion,
    venv: pin.venv,
    venvDir,
    packages: specs,
  };
}
