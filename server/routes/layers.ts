// Layer management for the owner's Settings: list what is registered, switch
// one on or off, provision it, or remove its runtime. Only the owner or an
// admin may change layers; every answer is uncached.
import { DATA_DIR } from "../config.ts";
import { installBrowserLayers, type BrowserInstallReport } from "../layers/install-browser.ts";
import { installCoreLayer, type CoreInstallResult } from "../layers/install-core.ts";
import { installMcpLayer, LINKEDIN_MCP_LAYER_ID, type McpInstallResult } from "../layers/install-mcp.ts";
import { createSkillPackStore, installSkillPack, type SkillPackInstallResult } from "../layers/install-skills.ts";
import { installUvLayer, type UvInstallResult } from "../layers/install-uv.ts";
import { createFetchDownloader, spawnRunner } from "../layers/installer.ts";
import type { LoadedLayer } from "../layers/loader.ts";
import type { UninstallResult } from "../layers/lifecycle.ts";
import type { LayerRegistry, LayerStatus, RegisteredLayer } from "../layers/registry.ts";
import { createLayerStateStore, DEFAULT_DISABLED_LAYER_IDS, type LayerState } from "../layers/store.ts";
import { isPathSafeLayerId } from "../layers/validator.ts";
import { ownerOrAdmin } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";

const BASE = "/api/layers";

export interface LayerRouteLifecycle {
  start?(): Promise<void>;
  install(layers: Iterable<LoadedLayer>): Promise<unknown>;
  provisionOne?(layer: LoadedLayer): Promise<void>;
  uninstallLayer(id: string): Promise<UninstallResult>;
  setEnabled?(id: string, enabled: boolean): boolean;
  state?(id: string): LayerState | undefined;
  isInstalling?(id: string): boolean;
  lastError?(id: string): string | null;
}

export interface LayerRoutesDeps {
  registry: LayerRegistry;
  lifecycle?: LayerRouteLifecycle;
  /** Runs the uv runtime install; tests inject a fake, production downloads and verifies. */
  installUv?: () => Promise<UvInstallResult>;
  /** Runs the shared Python layer install; tests inject a fake, production spawns real processes. */
  installCore?: () => Promise<CoreInstallResult>;
  /** Runs the LinkedIn MCP server install; tests inject a fake, production spawns real processes. */
  installLinkedinMcp?: () => Promise<McpInstallResult>;
  /** Runs the browser engine installs; tests inject a fake, production downloads and verifies. */
  installBrowser?: () => Promise<BrowserInstallReport>;
  /** Installs one layer's skill pack; tests inject a fake, production copies and indexes the files. */
  installSkills?: (layer: LoadedLayer) => Promise<SkillPackInstallResult>;
}

const installPinnedUv = (): Promise<UvInstallResult> =>
  installUvLayer({
    downloader: createFetchDownloader((url) => fetch(url)),
    store: createLayerStateStore(),
  });

const installPinnedCore = (): Promise<CoreInstallResult> =>
  installCoreLayer({ runner: spawnRunner(), store: createLayerStateStore() });

const installPinnedLinkedinMcp = (): Promise<McpInstallResult> =>
  installMcpLayer({ runner: spawnRunner(), store: createLayerStateStore() });

const installPinnedBrowser = (): Promise<BrowserInstallReport> =>
  installBrowserLayers({
    downloader: createFetchDownloader((url) => fetch(url)),
    store: createLayerStateStore(),
  });

const installLayerSkills = async (layer: LoadedLayer): Promise<SkillPackInstallResult> =>
  installSkillPack(layer.directory, layer.manifest.id, {
    store: createSkillPackStore(),
    dataDir: DATA_DIR,
    now: () => new Date(),
  });

interface LayerRow {
  id: string;
  name: string;
  kind: string;
  version: string;
  status: LayerStatus;
  health: string;
  enabled: boolean;
  installed: boolean;
  installing: boolean;
  error: string | null;
}

function layerRow(entry: RegisteredLayer, deps: LayerRoutesDeps): LayerRow {
  const { layer, status } = entry;
  const id = layer.manifest.id;
  const state = deps.lifecycle?.state?.(id);
  const installed = state?.installed !== undefined;
  return {
    id,
    name: layer.manifest.name,
    kind: layer.manifest.kind,
    version: layer.manifest.version,
    status,
    health: state?.lastHealth?.status ?? (installed ? "ready" : "unknown"),
    // No state file yet: the store's default-enabled rule decides (go and
    // google-maps-scraper start disabled), not the registry's optimistic status.
    enabled: state?.enabled ?? !DEFAULT_DISABLED_LAYER_IDS.has(id),
    installed,
    installing: deps.lifecycle?.isInstalling?.(id) ?? false,
    error: deps.lifecycle?.lastError?.(id) ?? null,
  };
}

export function createLayerRoutes(deps: LayerRoutesDeps): RouteHandler {
  const { registry, lifecycle } = deps;

  const list = (res: RouteContext["res"], json: RouteContext["json"]): void => {
    json(res, 200, registry.list().map((entry) => layerRow(entry, deps)));
  };

  const setEnabled = (id: string, enabled: boolean, res: RouteContext["res"], json: RouteContext["json"]): void => {
    const changed = lifecycle?.setEnabled
      ? lifecycle.setEnabled(id, enabled)
      : enabled
        ? registry.enable(id)
        : registry.disable(id);
    if (!changed) {
      json(res, 404, { error: `layer "${id}" is not registered` });
      return;
    }
    json(res, 200, { id, enabled });
  };

  const provision = (id: string, res: RouteContext["res"], json: RouteContext["json"]): void => {
    const entry = registry.get(id);
    if (!entry) {
      json(res, 404, { error: `layer "${id}" is not registered` });
      return;
    }
    if (!lifecycle) {
      json(res, 503, { error: "layer provisioning is unavailable" });
      return;
    }
    const run = lifecycle.provisionOne
      ? lifecycle.provisionOne(entry.layer)
      : lifecycle.install([entry.layer]);
    void run.catch((error: unknown) => {
      console.warn(`layers: provisioning ${id} failed`, error);
    });
    json(res, 202, { id, status: "provisioning" });
  };

  const uninstall = async (id: string, res: RouteContext["res"], json: RouteContext["json"]): Promise<void> => {
    if (!registry.get(id)) {
      json(res, 404, { error: `layer "${id}" is not registered` });
      return;
    }
    if (!lifecycle) {
      json(res, 503, { error: "layer uninstall is unavailable" });
      return;
    }
    json(res, 200, await lifecycle.uninstallLayer(id));
  };

  return async ({ res, path, method, auth, json }: RouteContext): Promise<typeof PASS | void> => {
    if (path !== BASE && !path.startsWith(`${BASE}/`)) return PASS;
    res.setHeader("cache-control", "no-store");
    if (!ownerOrAdmin(auth)) {
      json(res, 403, { error: "Only the owner or an admin manages layers." });
      return;
    }

    if (path === BASE) {
      if (method !== "GET") {
        json(res, 405, { error: "GET only" });
        return;
      }
      list(res, json);
      return;
    }

    if (path === `${BASE}/start`) {
      if (method !== "POST") {
        json(res, 405, { error: "POST only" });
        return;
      }
      if (!lifecycle?.start) {
        json(res, 503, { error: "layer provisioning is unavailable" });
        return;
      }
      void lifecycle.start().catch((error: unknown) => {
        console.warn("layers: start failed", error);
      });
      json(res, 202, { status: "started" });
      return;
    }

    const segments = path.slice(BASE.length).split("/").filter(Boolean);
    const [id, action, sub] = segments;
    if (!id || !isPathSafeLayerId(id)) {
      json(res, 400, { error: "invalid layer id" });
      return;
    }
    const validArity = action === "skills" ? segments.length === 3 : segments.length === 2;
    if (!validArity) {
      json(res, 404, { error: "unknown layer action" });
      return;
    }
    if (method !== "POST") {
      json(res, 405, { error: "POST only" });
      return;
    }
    switch (action) {
      case "install": {
        if (id === "core") {
          const result = await (deps.installCore ?? installPinnedCore)();
          json(res, result.ok ? 200 : 409, result);
          return;
        }
        if (id === LINKEDIN_MCP_LAYER_ID) {
          const result = await (deps.installLinkedinMcp ?? installPinnedLinkedinMcp)();
          json(res, result.ok ? 200 : 409, result);
          return;
        }
        if (id === "browser") {
          const result = await (deps.installBrowser ?? installPinnedBrowser)();
          json(res, result.ok ? 200 : 409, result);
          return;
        }
        if (id !== "uv") {
          json(res, 404, { error: `no installable runtime named "${id}"` });
          return;
        }
        const result = await (deps.installUv ?? installPinnedUv)();
        json(res, result.ok ? 200 : 409, result);
        return;
      }
      case "enable":
        setEnabled(id, true, res, json);
        return;
      case "disable":
        setEnabled(id, false, res, json);
        return;
      case "skills": {
        if (sub !== "install") {
          json(res, 404, { error: "unknown layer action" });
          return;
        }
        const entry = registry.get(id);
        if (!entry) {
          json(res, 404, { error: `layer "${id}" is not registered` });
          return;
        }
        json(res, 200, await (deps.installSkills ?? installLayerSkills)(entry.layer));
        return;
      }
      case "provision":
        provision(id, res, json);
        return;
      case "uninstall":
        await uninstall(id, res, json);
        return;
      default:
        json(res, 404, { error: "unknown layer action" });
    }
  };
}
