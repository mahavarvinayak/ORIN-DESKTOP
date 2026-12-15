import { execFile } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { DATA_DIR } from "../config.ts";
import { createLayerHealthChecker, type HealthRunner } from "./health.ts";
import { installBrowserLayers } from "./install-browser.ts";
import { installCoreLayer } from "./install-core.ts";
import { installMcpLayer } from "./install-mcp.ts";
import { createSkillPackStore, installedLayerSkills, installSkillPack } from "./install-skills.ts";
import { installUvLayer } from "./install-uv.ts";
import { createFetchDownloader, spawnRunner } from "./installer.ts";
import { createLayerLifecycle, type LayerLifecycle, type UninstallResult } from "./lifecycle.ts";
import { discoverLayers, type LoadedLayer } from "./loader.ts";
import { createProcessExecutor, createProvisioner, splitCommandLine } from "./provisioner.ts";
import { createLayerRegistry, type LayerRegistry } from "./registry.ts";
import { selectLayerSkills, type LayerSkillEntry } from "./skills.ts";
import { createLayerStateStore, type LayerState, type LayerStateStore } from "./store.ts";

export {
  ISOLATION_LEVELS,
  LAYER_ID_PATTERN,
  LAYER_KINDS,
  RUNTIME_TYPES,
  isPinnedValue,
  layerManifestSchema,
  type IsolationLevel,
  type LayerEngine,
  type LayerKind,
  type LayerManifest,
  type LayerPermissions,
  type LayerRuntime,
  type LayerSource,
  type LayerTool,
  type LayerUi,
  type RuntimeType,
} from "./schema.ts";

export {
  isPathSafeLayerId,
  isSpdxShaped,
  validateLayerManifest,
  type LayerIssue,
  type LayerValidation,
  type ValidateLayerOptions,
} from "./validator.ts";

export {
  discoverLayers,
  parseLayerManifest,
  readLayerManifest,
  type DiscoveredLayers,
  type LayerLoadError,
  type LayerManifestRead,
  type LayerOrigin,
  type LoadedLayer,
} from "./loader.ts";

export {
  createLayerRegistry,
  type LayerRegistry,
  type LayerStatus,
  type RegisteredLayer,
  type SkillRegistration,
  type ToolRegistration,
} from "./registry.ts";

export {
  LAYER_HEALTH_STATUSES,
  createLayerStateStore,
  layerStateSchema,
  type LayerHealthRecord,
  type LayerHealthStatus,
  type LayerInstallRecord,
  type LayerState,
  type LayerStatePatch,
  type LayerStateStore,
  type LayerStateStoreOptions,
} from "./store.ts";

export {
  createProcessExecutor,
  createProvisioner,
  splitCommandLine,
  type BinaryRequest,
  type CommandOutcome,
  type ProcessExecutorOptions,
  type ProcessRun,
  type Provisioner,
  type ProvisionerOptions,
  type ProvisionExecutor,
  type ProvisionStep,
  type ProvisionStepResult,
  type RuntimeProvisionResult,
  type RuntimeTarget,
  type VenvRequest,
} from "./provisioner.ts";

export {
  createLayerHealthChecker,
  parseVersion,
  versionMatches,
  type CheckHealthOptions,
  type EngineHealthReport,
  type HealthCheckerOptions,
  type HealthCommandOutcome,
  type HealthRunOptions,
  type HealthRunner,
  type LayerHealth,
  type LayerHealthChecker,
  type LayerHealthReport,
} from "./health.ts";

export {
  compileLayerPermissions,
  intersectPermissions,
  isHostAllowed,
  normalizeHost,
  parseFsRule,
  type BotScope,
  type CompiledPermissions,
  type FsAccess,
  type FsPathRule,
} from "./permissions.ts";

export {
  describeLayerTools,
  type CliBridgeDescriptor,
  type DescribeToolsOptions,
  type LayerToolDescriptor,
  type LayerToolSurface,
  type McpServerDescriptor,
} from "./tools.ts";

export {
  layerMcpServers,
  type LayerCliBridge,
  type LayerMcpServer,
} from "./expose.ts";

export {
  LAYER_BOX_ENV,
  layerBoxEnvironment,
  type LayerBoxEnvironment,
} from "./box-env.ts";

export {
  indexLayerSkills,
  selectLayerSkills,
  type LayerSkillEntry,
  type LayerSkillIndex,
  type LayerSkillIssue,
  type LayerSkillSelectionOptions,
  type SkillIndexOptions,
} from "./skills.ts";

export {
  createSkillPackStore,
  installSkillPack,
  installedLayerSkills,
  type InstallSkillPackOptions,
  type InstalledSkillsOptions,
  type SkillPackInstallResult,
  type SkillPackRecord,
  type SkillPackRejection,
  type SkillPackStore,
  type SkillPackStoreOptions,
} from "./install-skills.ts";

export {
  createLayerLifecycle,
  type ExposedLayer,
  type LayerLifecycle,
  type LayerLifecycleResult,
  type LayerRunStatus,
  type LifecycleDeps,
  type LifecycleOptions,
  type LifecyclePhase,
  type LifecyclePhaseResult,
  type UninstallResult,
} from "./lifecycle.ts";

export interface LayerRootsOptions {
  cwd?: string;
  dataDir?: string;
  exists?: (path: string) => boolean;
  /** Electron's Resources directory, set in a packaged app's child environment. */
  resourcesPath?: string;
}

export interface LayerRoots {
  /** The layers shipped in the packaged app's Resources directory, or beside the working directory in development, when that directory exists. */
  bundled?: string;
  /** Layers installed into the data directory. */
  installed: string;
}

/**
 * The two roots discovery reads. A packaged app ships its layers under
 * Resources; development reads them from the working directory, or from the
 * staged `build/layers-public` tree when a dev run wants to exercise the
 * packaged manifests. Installed layers always live under the data directory.
 */
export function layerRoots(options: LayerRootsOptions = {}): LayerRoots {
  const cwd = options.cwd ?? process.cwd();
  const dataDir = options.dataDir ?? DATA_DIR;
  const exists = options.exists ?? existsSync;
  const layersEnv = !options.cwd && !options.resourcesPath ? process.env.ORIN_LAYERS_DIR : undefined;
  const resourcesPath = options.resourcesPath ?? process.env.ORIN_RESOURCES_PATH;
  const candidates = [
    ...(layersEnv ? [layersEnv] : []),
    ...(resourcesPath === undefined
      ? [join(cwd, "layers"), join(cwd, "build", "layers-public")]
      : [join(resourcesPath, "layers"), join(cwd, "layers")]),
  ];
  const bundled = candidates.find((path) => exists(path));
  return {
    ...(bundled === undefined ? {} : { bundled }),
    installed: join(dataDir, "layers"),
  };
}

export interface LayerHostLifecycle extends LayerLifecycle {
  /** Starts provisioning and exposing every enabled layer; resolves when they settle. */
  start(): Promise<void>;
  /** Stops scheduling layers and waits for any in-flight start. */
  stop(): Promise<void>;
  /** Persists the enabled switch and mirrors it into the registry. */
  setEnabled(id: string, enabled: boolean): boolean;
  /** Removes one layer's runtime artifacts, keeping its state file and data directory. */
  uninstallLayer(id: string): Promise<UninstallResult>;
  /** The persisted state for a layer, if it has been installed or toggled. */
  state(id: string): LayerState | undefined;
}

export interface LayersHost {
  registry: LayerRegistry;
  lifecycle: LayerHostLifecycle;
  /** Every skill that enabled layers expose, manifest entries and installed packs alike; flagged ones stay off until reviewed. */
  skills(): LayerSkillEntry[];
  /** The same list under the name prompts use. */
  layerSkills(): LayerSkillEntry[];
}

const healthRunner: HealthRunner = {
  run: (command, options) =>
    new Promise((resolve) => {
      const [program, ...args] = splitCommandLine(command);
      if (!program) {
        resolve({ code: 1, stdout: "", stderr: "empty health command" });
        return;
      }
      execFile(
        program,
        args,
        {
          ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
          signal: options.signal,
          timeout: options.timeoutMs,
          windowsHide: true,
        },
        (error, stdout, stderr) => {
          const code = typeof error?.code === "number" ? error.code : error ? 1 : 0;
          resolve({ code, stdout: String(stdout), stderr: String(stderr) });
        },
      );
    }),
};

function createHostLifecycle(
  base: LayerLifecycle,
  registry: LayerRegistry,
  store: LayerStateStore,
  dataDir: string,
): LayerHostLifecycle {
  let running: Promise<void> | null = null;
  let stopped = false;

  const provisionPinnedStack = async (enabledLayers: readonly LoadedLayer[]): Promise<void> => {
    const downloader = createFetchDownloader((url) => fetch(url));
    const runner = spawnRunner();
    const safe = async (label: string, work: () => unknown | Promise<unknown>): Promise<void> => {
      if (stopped) return;
      try {
        await work();
      } catch (err) {
        console.warn(`layers: auto-provision ${label} failed:`, err instanceof Error ? err.message : String(err));
      }
    };
    await safe("uv", () => installUvLayer({ downloader, store, dataDir }));
    await safe("core", () => installCoreLayer({ runner, store, dataDir }));
    await Promise.all([
      safe("linkedin-mcp", () => installMcpLayer({ runner, store, dataDir })),
      safe("browser", () => installBrowserLayers({ downloader, store, dataDir })),
      ...enabledLayers
        .filter((layer) => layer.manifest.kind === "skill-pack")
        .map((layer) =>
          safe(`skills:${layer.manifest.id}`, () =>
            installSkillPack(layer.directory, layer.manifest.id, {
              store: createSkillPackStore({ dataDir }),
              dataDir,
              now: () => new Date(),
            }),
          ),
        ),
    ]);
  };

  const start = (): Promise<void> => {
    if (running) return running;
    if (stopped) return Promise.resolve();
    const layers = registry
      .list()
      .filter((entry) => store.isEnabled(entry.layer.manifest.id))
      .map((entry): LoadedLayer => entry.layer);
    running = base
      .install(layers)
      .then(() => provisionPinnedStack(layers))
      .then(() => undefined)
      .finally(() => {
        running = null;
      });
    return running;
  };

  const stop = async (): Promise<void> => {
    stopped = true;
    await running?.catch(() => undefined);
  };

  const setEnabled = (id: string, enabled: boolean): boolean => {
    if (!registry.get(id)) return false;
    store.setEnabled(id, enabled);
    if (enabled) registry.enable(id);
    else registry.disable(id);
    return true;
  };

  const uninstallLayer = async (id: string): Promise<UninstallResult> => {
    const state = store.read(id);
    const wasInstalled = state?.installed !== undefined;
    const runtimeDir = join(dataDir, "layer-runtime", id);
    try {
      rmSync(runtimeDir, { recursive: true, force: true });
    } catch {
      // Fail-soft: the state below still records that this layer is no longer live.
    }
    store.update(id, { installed: undefined, lastHealth: undefined, enabled: false });
    registry.disable(id);
    return { id, uninstalled: wasInstalled, preserved: true };
  };

  return { ...base, start, stop, setEnabled, uninstallLayer, state: (id) => store.read(id) };
}

let layersHost: LayersHost | null = null;

/** The process-wide layer host, built on first use. */
export function getLayers(): LayersHost {
  if (layersHost) return layersHost;
  const roots = layerRoots();
  const discovered = discoverLayers(roots.bundled, roots.installed);
  const registry = createLayerRegistry(discovered.layers);
  const store = createLayerStateStore();
  const skillPacks = createSkillPackStore({ dataDir: DATA_DIR });
  const provisioner = createProvisioner({ executor: createProcessExecutor(), store });
  const health = createLayerHealthChecker({ runner: healthRunner, store });
  const base = createLayerLifecycle({ store, provisioner, health });
  const skills = (): LayerSkillEntry[] => [
    ...selectLayerSkills(
      registry.list().map((entry) => entry.layer),
      { enabled: (layer) => store.isEnabled(layer.manifest.id) },
    ),
    ...installedLayerSkills(skillPacks, { enabled: (layerId) => store.isEnabled(layerId) }),
  ];
  layersHost = {
    registry,
    lifecycle: createHostLifecycle(base, registry, store, DATA_DIR),
    skills,
    layerSkills: skills,
  };
  return layersHost;
}

/** For tests: drop the singleton so the next getLayers() rebuilds it. */
export function resetLayersForTests(): void {
  layersHost = null;
}
