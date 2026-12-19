import { execFile } from "node:child_process";
import { existsSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import { DATA_DIR } from "../config.ts";
import { createLayerHealthChecker, type HealthRunner } from "./health.ts";
import { installBrowserEngine } from "./install-browser.ts";
import { installCoreLayer } from "./install-core.ts";
import {
  installGoLayer,
  installHarvesterLayer,
  installMapsScraperLayer,
  installReacherLayer,
} from "./install-extra.ts";
import { installMcpLayer } from "./install-mcp.ts";
import { createSkillPackStore, installedLayerSkills, installSkillPack } from "./install-skills.ts";
import { installUvLayer } from "./install-uv.ts";
import { createFetchDownloader, spawnRunner } from "./installer.ts";
import { createLayerLifecycle, type LayerLifecycle, type UninstallResult } from "./lifecycle.ts";
import { CORE_PYTHON, LINKEDIN_MCP, resolveMapsScraperPin } from "./pins.ts";
import { isPathSafeLayerId } from "./validator.ts";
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
  /** Provisions one specific layer using its pinned real installer. */
  provisionOne(layer: LoadedLayer): Promise<void>;
  /** Stops scheduling layers and waits for any in-flight start. */
  stop(): Promise<void>;
  /** Persists the enabled switch and mirrors it into the registry. */
  setEnabled(id: string, enabled: boolean): boolean;
  /** Removes one layer's runtime artifacts, keeping its state file and data directory. */
  uninstallLayer(id: string): Promise<UninstallResult>;
  /** The persisted state for a layer, if it has been installed or toggled. */
  state(id: string): LayerState | undefined;
  /** True while this layer is actively downloading or installing. */
  isInstalling(id: string): boolean;
  /** Last recorded provisioning error for this layer, if any. */
  lastError(id: string): string | null;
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
  onSkillsChanged?: () => void,
): LayerHostLifecycle {
  let running: Promise<void> | null = null;
  let stopped = false;
  const installingIds = new Set<string>();
  const layerErrors = new Map<string, string>();

  const markStart = (ids: readonly string[]) => {
    for (const id of ids) {
      installingIds.add(id);
      layerErrors.delete(id);
    }
  };
  const markEnd = (ids: readonly string[], err?: string | null) => {
    for (const id of ids) {
      installingIds.delete(id);
      if (err) layerErrors.set(id, err);
      else layerErrors.delete(id);
    }
  };

  const CORE_IDS = ["jobspy", "checkdmarc", "aiosmtplib", "imap-tools"] as const;

  const runSkillPackInstall = async (layer: LoadedLayer): Promise<void> => {
    const id = layer.manifest.id;
    markStart([id]);
    try {
      const res = await installSkillPack(layer.directory, id, {
        store: createSkillPackStore({ dataDir }),
        dataDir,
        now: () => new Date(),
      });
      const total = res.installed.length + res.skipped.length;
      if (total === 0 && res.rejected.length > 0) {
        markEnd([id], `All ${res.rejected.length} skills failed validation`);
        return;
      }
      const at = new Date().toISOString();
      store.updateWith(id, (state) => ({
        ...state,
        version: layer.manifest.version,
        enabled: true,
        lastHealth: { status: "ready", checkedAt: at },
        installed: {
          installedAt: at,
          version: layer.manifest.version,
          directory: join(dataDir, "skills", id),
          engines: { ...state.installed?.engines, [id]: at },
        },
      }));
      onSkillsChanged?.();
      markEnd([id], null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`layers: skill-pack ${id} failed:`, msg);
      markEnd([id], msg);
    }
  };

  // Isolate uv's wheel cache inside ORIN's data dir and serialize all uv operations so
  // concurrent installs (or a stray zombie uv process from another app) can never deadlock.
  const uvRunnerEnv = (): NodeJS.ProcessEnv => ({
    ...process.env,
    UV_CACHE_DIR: join(dataDir, "uv-cache"),
    UV_LOCK_TIMEOUT: "60",
  });
  let uvTail: Promise<void> = Promise.resolve();
  const withUvLock = <T,>(fn: () => Promise<T>): Promise<T> => {
    const next = uvTail.then(fn, fn);
    uvTail = next.then(() => undefined, () => undefined);
    return next;
  };

  const provisionOne = async (layer: LoadedLayer): Promise<void> => {
    if (stopped) return;
    const id = layer.manifest.id;
    const downloader = createFetchDownloader((url, init) => fetch(url, init));
    const runner = spawnRunner({ env: uvRunnerEnv() });

    if (layer.manifest.kind === "skill-pack") {
      await runSkillPackInstall(layer);
      return;
    }
    if (id === "uv") {
      markStart(["uv"]);
      try {
        const res = await installUvLayer({ downloader, store, dataDir });
        markEnd(["uv"], res.ok ? null : res.detail);
      } catch (err) {
        markEnd(["uv"], err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if ((CORE_IDS as readonly string[]).includes(id)) {
      markStart(CORE_IDS);
      try {
        const res = await withUvLock(() => installCoreLayer({ runner, store, downloader, dataDir }));
        markEnd(CORE_IDS, res.ok ? null : res.detail);
      } catch (err) {
        markEnd(CORE_IDS, err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (id === "linkedin-mcp-server" || id === "linkedin-mcp") {
      markStart(["linkedin-mcp-server"]);
      try {
        const res = await withUvLock(() => installMcpLayer({ runner, store, downloader, dataDir }));
        markEnd(["linkedin-mcp-server"], res.ok ? null : res.detail);
      } catch (err) {
        markEnd(["linkedin-mcp-server"], err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (id === "obscura" || id === "agent-browser") {
      markStart([id]);
      try {
        const res = await installBrowserEngine(id, { downloader, store, dataDir });
        markEnd([id], res.ok ? null : res.detail);
      } catch (err) {
        markEnd([id], err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (id === "go") {
      markStart(["go"]);
      try {
        const res = await installGoLayer({ downloader, store, dataDir });
        markEnd(["go"], res.ok ? null : (res.detail ?? "Go install failed"));
      } catch (err) {
        markEnd(["go"], err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (id === "google-maps-scraper") {
      markStart(["google-maps-scraper"]);
      try {
        const res = await installMapsScraperLayer({ downloader, runner, store, dataDir });
        markEnd(["google-maps-scraper"], res.ok ? null : (res.detail ?? "Maps scraper install failed"));
      } catch (err) {
        markEnd(["google-maps-scraper"], err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (id === "check-if-email-exists") {
      markStart(["check-if-email-exists"]);
      try {
        const res = await installReacherLayer({ downloader, store, dataDir });
        markEnd(["check-if-email-exists"], res.ok ? null : (res.detail ?? "Email verification binary install failed"));
      } catch (err) {
        markEnd(["check-if-email-exists"], err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (id === "theharvester") {
      markStart(["theharvester"]);
      try {
        const res = await withUvLock(() => installHarvesterLayer({ runner, store, downloader, dataDir }));
        markEnd(["theharvester"], res.ok ? null : (res.detail ?? "theHarvester install failed"));
      } catch (err) {
        markEnd(["theharvester"], err instanceof Error ? err.message : String(err));
      }
      return;
    }
    markStart([id]);
    try {
      await base.install([layer]);
      markEnd([id], null);
    } catch (err) {
      markEnd([id], err instanceof Error ? err.message : String(err));
    }
  };

  const provisionPinnedStack = async (enabledLayers: readonly LoadedLayer[]): Promise<void> => {
    const downloader = createFetchDownloader((url, init) => fetch(url, init));
    const runner = spawnRunner({ env: uvRunnerEnv() });
    const enabledIds = new Set(enabledLayers.map((l) => l.manifest.id));
    const hasPrebuiltMaps = resolveMapsScraperPin() !== null;

    const needsCore = CORE_IDS.some((id) => enabledIds.has(id));
    const needsLinkedinMcp = enabledIds.has("linkedin-mcp-server") || enabledIds.has("linkedin-mcp");
    const needsUv = enabledIds.has("uv") || needsCore || needsLinkedinMcp || enabledIds.has("theharvester");

    // Stage 1: Copy local skill packs immediately (<1s, zero network).
    await Promise.all(
      enabledLayers
        .filter((layer) => layer.manifest.kind === "skill-pack")
        .map((layer) => runSkillPackInstall(layer)),
    );

    // Stage 2: Download standalone binaries sequentially so downloads never starve
    // each other's bandwidth or trigger false stall timeouts on slower connections.
    let uvOk = false;
    if (!stopped && needsUv) {
      markStart(["uv"]);
      try {
        const res = await installUvLayer({ downloader, store, dataDir });
        if (!res.ok) console.warn("layers: uv install failed:", res.detail);
        markEnd(["uv"], res.ok ? null : res.detail);
        uvOk = res.ok;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn("layers: uv install threw:", msg);
        markEnd(["uv"], msg);
      }
    }

    if (!stopped && enabledIds.has("check-if-email-exists")) {
      markStart(["check-if-email-exists"]);
      try {
        const res = await installReacherLayer({ downloader, store, dataDir });
        if (!res.ok) console.warn("layers: check-if-email-exists failed:", res.detail);
        markEnd(["check-if-email-exists"], res.ok ? null : (res.detail ?? "install failed"));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn("layers: check-if-email-exists threw:", msg);
        markEnd(["check-if-email-exists"], msg);
      }
    }

    for (const engineId of ["agent-browser", "obscura"] as const) {
      if (stopped || !enabledIds.has(engineId)) continue;
      markStart([engineId]);
      try {
        const r = await installBrowserEngine(engineId, { downloader, store, dataDir });
        if (!r.ok) console.warn(`layers: browser ${engineId} failed:`, r.detail);
        markEnd([engineId], r.ok ? null : r.detail);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`layers: browser ${engineId} threw:`, msg);
        markEnd([engineId], msg);
      }
    }

    let goOk = false;
    if (!stopped && (enabledIds.has("go") || (enabledIds.has("google-maps-scraper") && !hasPrebuiltMaps))) {
      markStart(["go"]);
      try {
        const goRes = await installGoLayer({ downloader, store, dataDir });
        if (!goRes.ok) console.warn("layers: go install failed:", goRes.detail);
        markEnd(["go"], goRes.ok ? null : (goRes.detail ?? "Go install failed"));
        goOk = goRes.ok;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn("layers: go install threw:", msg);
        markEnd(["go"], msg);
      }
    }

    if (!stopped && enabledIds.has("google-maps-scraper")) {
      if (!hasPrebuiltMaps && !goOk) {
        markEnd(["google-maps-scraper"], "Requires Helper Runtime (Go)");
      } else {
        markStart(["google-maps-scraper"]);
        try {
          const mapRes = await installMapsScraperLayer({ downloader, runner, store, dataDir });
          if (!mapRes.ok) console.warn("layers: google-maps-scraper failed:", mapRes.detail);
          markEnd(["google-maps-scraper"], mapRes.ok ? null : (mapRes.detail ?? "Maps finder install failed"));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn("layers: google-maps-scraper threw:", msg);
          markEnd(["google-maps-scraper"], msg);
        }
      }
    }

    // Stage 3: Provision Python venvs strictly one-at-a-time via withUvLock so uv never
    // collides on its wheel cache and later venvs reuse the warm Python + wheel cache.
    if (!stopped && needsCore) {
      if (!uvOk) {
        markEnd(CORE_IDS, "Requires Python Runtime");
      } else {
        markStart(CORE_IDS);
        try {
          const res = await withUvLock(() => installCoreLayer({ runner, store, downloader, dataDir }));
          if (!res.ok) console.warn("layers: core python install failed:", res.detail);
          markEnd(CORE_IDS, res.ok ? null : res.detail);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn("layers: core python install threw:", msg);
          markEnd(CORE_IDS, msg);
        }
      }
    }

    if (!stopped && needsLinkedinMcp) {
      if (!uvOk) {
        markEnd(["linkedin-mcp-server"], "Requires Python Runtime");
      } else {
        markStart(["linkedin-mcp-server"]);
        try {
          const res = await withUvLock(() => installMcpLayer({ runner, store, downloader, dataDir }));
          if (!res.ok) console.warn("layers: linkedin-mcp install failed:", res.detail);
          markEnd(["linkedin-mcp-server"], res.ok ? null : res.detail);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn("layers: linkedin-mcp install threw:", msg);
          markEnd(["linkedin-mcp-server"], msg);
        }
      }
    }

    if (!stopped && enabledIds.has("theharvester")) {
      if (!uvOk) {
        markEnd(["theharvester"], "Requires Python Runtime");
      } else {
        markStart(["theharvester"]);
        try {
          const res = await withUvLock(() => installHarvesterLayer({ runner, store, downloader, dataDir }));
          if (!res.ok) console.warn("layers: theharvester failed:", res.detail);
          markEnd(["theharvester"], res.ok ? null : (res.detail ?? "install failed"));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn("layers: theharvester threw:", msg);
          markEnd(["theharvester"], msg);
        }
      }
    }
  };

  const start = (): Promise<void> => {
    if (running) return running;
    if (stopped) return Promise.resolve();
    const layers = registry
      .list()
      .filter((entry) => store.isEnabled(entry.layer.manifest.id))
      .map((entry): LoadedLayer => entry.layer);
    running = provisionPinnedStack(layers)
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
    onSkillsChanged?.();
    return true;
  };

  const removeContainedDir = (candidate: string): void => {
    const root = resolve(dataDir);
    const target = resolve(candidate);
    const rel = relative(root, target);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) return;
    try {
      rmSync(target, { recursive: true, force: true });
    } catch {
      // Fail-soft: the state below still records that this layer is no longer live.
    }
  };

  const uninstallLayer = async (id: string): Promise<UninstallResult> => {
    const entry = isPathSafeLayerId(id) ? registry.get(id) : undefined;
    if (!entry || installingIds.has(id)) {
      return { id, uninstalled: false, preserved: true };
    }
    const state = store.read(id);
    const isCoreChild = (CORE_IDS as readonly string[]).includes(id);
    const isLinkedin = id === "linkedin-mcp-server" || id === "linkedin-mcp";
    const otherCoreActive = isCoreChild && CORE_IDS.some(
      (cid) => cid !== id && (store.isEnabled(cid) || store.read(cid)?.installed !== undefined),
    );
    const wasInstalled =
      state?.installed !== undefined ||
      (isCoreChild && store.read("core")?.installed !== undefined) ||
      (isLinkedin && store.read("linkedin-mcp")?.installed !== undefined);

    removeContainedDir(join(dataDir, "layer-runtime", id));
    if (id === "uv" || id === "obscura" || id === "agent-browser" || id === "google-maps-scraper" || id === "check-if-email-exists") {
      removeContainedDir(join(dataDir, "engines", id));
    } else if (id === "go") {
      removeContainedDir(join(dataDir, "runtimes", "go"));
      removeContainedDir(join(dataDir, "runtimes", "go-cache"));
      removeContainedDir(join(dataDir, "runtimes", "gopath"));
    } else if (id === "theharvester") {
      removeContainedDir(join(dataDir, "venvs", "harvester"));
    } else if (isLinkedin) {
      removeContainedDir(join(dataDir, "venvs", LINKEDIN_MCP.venv));
      if (store.read("linkedin-mcp")) {
        store.update("linkedin-mcp", { installed: undefined, lastHealth: undefined, enabled: false });
      }
    } else if (entry.layer.manifest.kind === "skill-pack") {
      removeContainedDir(join(dataDir, "skills", id));
    }
    if ((isCoreChild && !otherCoreActive) || id === "core") {
      removeContainedDir(join(dataDir, "venvs", CORE_PYTHON.venv));
      if (store.read("core")) {
        store.update("core", { installed: undefined, lastHealth: undefined, enabled: false });
      }
    }
    store.update(id, { installed: undefined, lastHealth: undefined, enabled: false });
    layerErrors.delete(id);
    registry.disable(id);
    onSkillsChanged?.();
    return { id, uninstalled: wasInstalled, preserved: true };
  };

  return {
    ...base,
    start,
    provisionOne,
    stop,
    setEnabled,
    uninstallLayer,
    state: (id) => store.read(id),
    isInstalling: (id) => installingIds.has(id),
    lastError: (id) => layerErrors.get(id) ?? null,
  };
}

/** Deduplicate layer skills by (layerId, lowercased name), preserving primary entries (and their BM25 metadata). */
export function mergeLayerSkills(
  primary: readonly LayerSkillEntry[],
  secondary: readonly LayerSkillEntry[],
): LayerSkillEntry[] {
  const seen = new Set<string>();
  const out: LayerSkillEntry[] = [];
  for (const list of [primary, secondary]) {
    for (const entry of list) {
      const key = `${entry.layerId}\0${entry.name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
  }
  return out;
}

let layersHost: LayersHost | null = null;

/** The process-wide layer host, built on first use. */
export function getLayers(): LayersHost {
  if (layersHost) return layersHost;
  const roots = layerRoots();
  const discovered = discoverLayers(roots.bundled, roots.installed);
  const registry = createLayerRegistry();
  for (const layer of discovered.layers) {
    try {
      registry.add(layer);
    } catch (err) {
      console.warn(`layers: skipping ${layer.manifest.id}:`, err instanceof Error ? err.message : String(err));
    }
  }
  const store = createLayerStateStore();
  const skillPacks = createSkillPackStore({ dataDir: DATA_DIR });
  const provisioner = createProvisioner({ executor: createProcessExecutor(), store });
  const health = createLayerHealthChecker({ runner: healthRunner, store });
  const base = createLayerLifecycle({ store, provisioner, health });
  let skillsVersion = 0;
  let cachedSkillsKey: string | null = null;
  let cachedSkills: LayerSkillEntry[] = [];
  const safeMtime = (dir: string): number => {
    try { return statSync(dir).mtimeMs; } catch { return 0; }
  };
  const skills = (): LayerSkillEntry[] => {
    const entries = registry.list();
    const enabledKey = entries
      .filter((entry) => store.isEnabled(entry.layer.manifest.id))
      .map((entry) => entry.layer.manifest.id)
      .sort()
      .join(",");
    const key = `${skillsVersion}|${enabledKey}|${safeMtime(join(DATA_DIR, "skills"))}|${safeMtime(join(DATA_DIR, "layer-state"))}`;
    if (key === cachedSkillsKey) return cachedSkills;
    cachedSkills = mergeLayerSkills(
      selectLayerSkills(
        entries.map((entry) => entry.layer),
        { enabled: (layer) => store.isEnabled(layer.manifest.id) },
      ),
      installedLayerSkills(skillPacks, { enabled: (layerId) => store.isEnabled(layerId) }),
    );
    cachedSkillsKey = key;
    return cachedSkills;
  };
  layersHost = {
    registry,
    lifecycle: createHostLifecycle(base, registry, store, DATA_DIR, () => {
      skillsVersion += 1;
      cachedSkillsKey = null;
    }),
    skills,
    layerSkills: skills,
  };
  return layersHost;
}

/** For tests: drop the singleton so the next getLayers() rebuilds it. */
export function resetLayersForTests(): void {
  layersHost = null;
}
