// Provisioning is split in two: this module decides which runtime steps a
// layer needs and records what succeeded in the state store; the executor is
// the only part that touches the machine. Tests hand it a fake, production
// hands it createProcessExecutor.
import { join } from "node:path";

import { DATA_DIR } from "../config.ts";
import { spawnRunner, type ProcessRunner } from "./installer.ts";
import type { LoadedLayer } from "./loader.ts";
import type { LayerInstallRecord, LayerStateStore } from "./store.ts";

export interface CommandOutcome {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RuntimeTarget {
  uv: string;
  python: string;
  venv: string;
  venvDir: string;
}

export interface VenvRequest {
  python: string;
  venv: string;
  directory: string;
}

export interface BinaryRequest {
  layerId: string;
  version: string;
  platform: NodeJS.Platform;
  directory: string;
  /** The first engine install command, when the manifest has one. */
  install?: string;
}

/** The machine boundary: a real executor spawns processes, a test executor records calls. */
export interface ProvisionExecutor {
  checkUv(): Promise<CommandOutcome>;
  ensurePython(version: string): Promise<CommandOutcome>;
  ensureVenv(request: VenvRequest): Promise<CommandOutcome>;
  runInstall(command: string, cwd: string): Promise<CommandOutcome>;
  installBinary(request: BinaryRequest): Promise<CommandOutcome>;
}

export type ProvisionStep = "runtime" | "engine" | "binary";

export interface ProvisionStepResult {
  step: ProvisionStep;
  id: string;
  ok: boolean;
  skipped?: boolean;
  outcome: CommandOutcome;
}

export interface RuntimeProvisionResult extends ProvisionStepResult {
  step: "runtime";
  target?: RuntimeTarget;
}

export interface Provisioner {
  ensureRuntime(layer: LoadedLayer): Promise<RuntimeProvisionResult>;
  installEngines(layer: LoadedLayer): Promise<ProvisionStepResult[]>;
  installBinary(layer: LoadedLayer): Promise<ProvisionStepResult>;
}

export interface ProvisionerOptions {
  executor: ProvisionExecutor;
  store: LayerStateStore;
  dataDir?: string;
  now?: () => Date;
  /** The uv executable the runtime target records; the executor owns where it actually is. */
  uv?: string;
  platform?: NodeJS.Platform;
}

const OK: CommandOutcome = { code: 0, stdout: "", stderr: "" };

export function createProvisioner(options: ProvisionerOptions): Provisioner {
  const { executor, store } = options;
  const dataDir = options.dataDir ?? DATA_DIR;
  const now = options.now ?? (() => new Date());
  const uv = options.uv ?? "uv";
  const platform = options.platform ?? process.platform;

  const runtimeDir = (layerId: string): string => join(dataDir, "layer-runtime", layerId);

  const upsertInstall = (
    layer: LoadedLayer,
    mutate: (record: LayerInstallRecord) => LayerInstallRecord,
  ): void => {
    const at = now().toISOString();
    const version = layer.manifest.version;
    store.updateWith(layer.manifest.id, (state) => {
      const current: LayerInstallRecord = state.installed ?? {
        installedAt: at,
        version,
        engines: {},
      };
      return {
        ...state,
        version,
        installed: mutate({ ...current, version, engines: { ...current.engines } }),
      };
    });
  };

  const recordRuntime = (layer: LoadedLayer, target: RuntimeTarget): void => {
    upsertInstall(layer, (record) => ({
      ...record,
      runtime: { uv: target.uv, python: target.python, venv: target.venv },
    }));
  };

  const recordEngine = (layer: LoadedLayer, engineId: string): void => {
    const at = now().toISOString();
    upsertInstall(layer, (record) => ({
      ...record,
      engines: { ...record.engines, [engineId]: at },
    }));
  };

  const recordBinary = (layer: LoadedLayer): void => {
    upsertInstall(layer, (record) => ({ ...record, binary: true }));
  };

  const ensureRuntime = async (layer: LoadedLayer): Promise<RuntimeProvisionResult> => {
    const id = layer.manifest.id;
    const runtime = layer.manifest.runtime;
    if (!runtime || runtime.type !== "python") {
      return { step: "runtime", id, ok: true, outcome: { ...OK, stdout: "no python runtime" } };
    }

    const python = runtime.version ?? "";
    const venv = runtime.venv ?? "venv";
    const target: RuntimeTarget = {
      uv,
      python,
      venv,
      venvDir: join(runtimeDir(id), venv),
    };

    const uvCheck = await executor.checkUv();
    if (uvCheck.code !== 0) return { step: "runtime", id, ok: false, outcome: uvCheck };

    if (python) {
      const pythonCheck = await executor.ensurePython(python);
      if (pythonCheck.code !== 0) return { step: "runtime", id, ok: false, outcome: pythonCheck };
    }

    const venvCheck = await executor.ensureVenv({
      python,
      venv,
      directory: target.venvDir,
    });
    if (venvCheck.code !== 0) return { step: "runtime", id, ok: false, outcome: venvCheck };

    recordRuntime(layer, target);
    return { step: "runtime", id, ok: true, outcome: venvCheck, target };
  };

  const installEngines = async (layer: LoadedLayer): Promise<ProvisionStepResult[]> => {
    const results: ProvisionStepResult[] = [];
    for (const engine of layer.manifest.engines) {
      if (engine.platforms && !engine.platforms.some((entry) => entry === platform)) {
        results.push({
          step: "engine",
          id: engine.id,
          ok: true,
          skipped: true,
          outcome: { ...OK, stdout: `skipped on ${platform}` },
        });
        continue;
      }
      const outcome = await executor.runInstall(engine.install, layer.directory);
      const ok = outcome.code === 0;
      if (ok) recordEngine(layer, engine.id);
      results.push({ step: "engine", id: engine.id, ok, outcome });
    }
    return results;
  };

  const installBinary = async (layer: LoadedLayer): Promise<ProvisionStepResult> => {
    const id = layer.manifest.id;
    const install = layer.manifest.engines[0]?.install;
    const outcome = await executor.installBinary({
      layerId: id,
      version: layer.manifest.version,
      platform,
      directory: runtimeDir(id),
      ...(install === undefined ? {} : { install }),
    });
    const ok = outcome.code === 0;
    if (ok) recordBinary(layer);
    return { step: "binary", id, ok, outcome };
  };

  return { ensureRuntime, installEngines, installBinary };
}

/** Quote-aware split of a manifest command line; no shell is involved. */
export function splitCommandLine(line: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (const char of line) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (escaped) current += "\\";
  if (current) tokens.push(current);
  return tokens;
}

export type ProcessRun = (
  command: string,
  args: string[],
  options?: { cwd?: string },
) => Promise<CommandOutcome>;

export interface ProcessExecutorOptions {
  uv?: string;
  run?: ProcessRun;
  runner?: ProcessRunner;
}

export function createProcessExecutor(options: ProcessExecutorOptions = {}): ProvisionExecutor {
  const uv = options.uv ?? "uv";
  const runner = options.runner ?? spawnRunner();
  const run: ProcessRun =
    options.run ?? ((command, args, runOptions) => runner.run(command, args, runOptions));
  return {
    checkUv: () => run(uv, ["--version"]),
    ensurePython: (version) => run(uv, ["python", "install", version]),
    ensureVenv: (request) =>
      run(uv, request.python ? ["venv", "--python", request.python, request.directory] : ["venv", request.directory]),
    runInstall: (command, cwd) => {
      const [program, ...args] = splitCommandLine(command);
      if (!program) return Promise.resolve({ code: 1, stdout: "", stderr: "empty install command" });
      return run(program, args, { cwd });
    },
    installBinary: (request) => {
      if (!request.install) {
        return Promise.resolve({ code: 1, stdout: "", stderr: "no binary installer for this layer" });
      }
      const [program, ...args] = splitCommandLine(request.install);
      if (!program) return Promise.resolve({ code: 1, stdout: "", stderr: "empty install command" });
      return run(program, args, { cwd: request.directory });
    },
  };
}
