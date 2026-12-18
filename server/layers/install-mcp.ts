// Installs one pinned MCP server package into its own venv below
// DATA_DIR/venvs/<venv>, then describes it as a stdio server whose command is
// the console script inside that venv. A pin without a version is refused
// before any process runs, so an unpinned install is never attempted. A second
// run whose record, venv and command are already in place does nothing.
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
import { LINKEDIN_MCP, type McpServerPin } from "./pins.ts";
import type { LayerStateStore } from "./store.ts";

export const LINKEDIN_MCP_LAYER_ID = "linkedin-mcp";

export type McpInstallFailureReason =
  | "pin-missing"
  | "uv-failed"
  | "python-failed"
  | "venv-failed"
  | "packages-failed";

/** A stdio MCP server the host can spawn: the venv's console script plus its arguments. */
export interface StdioMcpDescriptor {
  kind: "mcp";
  name: string;
  transport: "stdio";
  command: string;
  args: readonly string[];
}

export interface McpInstallSuccess {
  ok: true;
  status: "installed" | "already-installed";
  python: string;
  venv: string;
  venvDir: string;
  package: string;
  descriptor: StdioMcpDescriptor;
}

export interface McpInstallFailure {
  ok: false;
  reason: McpInstallFailureReason;
  detail: string;
  outcome?: ProcessOutcome;
}

export type McpInstallResult = McpInstallSuccess | McpInstallFailure;

export interface McpInstallOptions {
  runner: ProcessRunner;
  downloader?: Downloader;
  store: LayerStateStore;
  dataDir?: string;
  pin?: McpServerPin;
  platform?: NodeJS.Platform;
  /** Ensures the pinned uv runtime; tests inject a fake, production installs the verified release. */
  ensureUv?: () => Promise<UvInstallResult>;
  now?: () => Date;
}

/** The console script pip writes into a venv, with its platform-specific folder and suffix. */
export function venvScriptPath(
  venvDir: string,
  script: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") return join(venvDir, "Scripts", `${script}.exe`);
  return join(venvDir, "bin", script);
}

function outcomeDetail(step: string, target: string, outcome: ProcessOutcome): string {
  const stderr = outcome.stderr.trim();
  return `${step} ${target} failed with exit ${outcome.code}${stderr ? `: ${stderr}` : ""}`;
}

export async function installMcpLayer(options: McpInstallOptions): Promise<McpInstallResult> {
  const { runner, store } = options;
  const dataDir = options.dataDir ?? DATA_DIR;
  const pin = options.pin ?? LINKEDIN_MCP;
  const platform = options.platform ?? process.platform;
  const now = options.now ?? (() => new Date());
  const layerId = LINKEDIN_MCP_LAYER_ID;
  const venvDir = join(dataDir, "venvs", pin.venv);
  const command = venvScriptPath(venvDir, pin.command.script, platform);

  if (pin.package.version === null) {
    return {
      ok: false,
      reason: "pin-missing",
      detail: `no pinned version for ${pin.package.requirement}; refusing to install an unpinned python package`,
    };
  }
  const spec = `${pin.package.requirement}==${pin.package.version}`;
  const descriptor: StdioMcpDescriptor = {
    kind: "mcp",
    name: pin.package.engine,
    transport: "stdio",
    command,
    args: [...pin.command.args],
  };

  const installed = store.read(layerId)?.installed;
  const runtime = installed?.runtime;
  const alreadyInstalled =
    installed !== undefined &&
    runtime !== undefined &&
    runtime.python === pin.pythonVersion &&
    runtime.venv === pin.venv &&
    installed.engines[pin.package.engine] !== undefined &&
    existsSync(venvDir) &&
    existsSync(command);
  if (alreadyInstalled) {
    const at = now().toISOString();
    const card = store.read("linkedin-mcp-server");
    if (!card?.installed || card.lastHealth?.status !== "ready") {
      const installedAt = installed.engines[pin.package.engine] ?? installed.installedAt ?? at;
      store.updateWith("linkedin-mcp-server", (state) => ({
        ...state,
        version: pin.package.version ?? pin.pythonVersion,
        enabled: true,
        lastHealth: { status: "ready", checkedAt: at, detail: "Installed — sign in from Settings → Connections to connect." },
        installed: {
          installedAt,
          version: pin.package.version ?? pin.pythonVersion,
          directory: venvDir,
          runtime: { uv: runtime.uv, python: pin.pythonVersion, venv: pin.venv },
          engines: { ...state.installed?.engines, [pin.package.engine]: installedAt },
        },
      }));
    }
    return {
      ok: true,
      status: "already-installed",
      python: pin.pythonVersion,
      venv: pin.venv,
      venvDir,
      package: spec,
      descriptor,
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

  const packages = await installPythonPackages(runner, uvBin, venvDir, [spec]);
  if (packages.code !== 0) {
    return {
      ok: false,
      reason: "packages-failed",
      detail: outcomeDetail("packages", spec, packages),
      outcome: packages,
    };
  }

  const at = now().toISOString();
  const mcpRecord = {
    installedAt: at,
    version: pin.package.version ?? pin.pythonVersion,
    directory: venvDir,
    runtime: { uv: uvBin, python: pin.pythonVersion, venv: pin.venv },
    engines: { [pin.package.engine]: at },
  };
  for (const targetId of [layerId, "linkedin-mcp-server"]) {
    store.updateWith(targetId, (state) => ({
      ...state,
      version: pin.package.version ?? pin.pythonVersion,
      enabled: true,
      lastHealth: { status: "ready", checkedAt: at, detail: "Installed — sign in from Settings → Connections to connect." },
      installed: {
        ...mcpRecord,
        engines: { ...state.installed?.engines, ...mcpRecord.engines },
      },
    }));
  }

  return {
    ok: true,
    status: "installed",
    python: pin.pythonVersion,
    venv: pin.venv,
    venvDir,
    package: spec,
    descriptor,
  };
}
