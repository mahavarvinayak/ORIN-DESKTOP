// The layer lifecycle: validate → provision → expose → health, with at most
// two layers in flight and one bad layer never stopping the rest. Uninstall
// walks the install order backwards and only clears runtime state; the state
// file and the layer's data directory stay, so user data is never deleted.
import type { LayerHealthChecker, LayerHealthReport } from "./health.ts";
import type { LoadedLayer } from "./loader.ts";
import { compileLayerPermissions, type BotScope, type CompiledPermissions } from "./permissions.ts";
import type { Provisioner } from "./provisioner.ts";
import { indexLayerSkills, type LayerSkillIndex } from "./skills.ts";
import type { LayerStateStore } from "./store.ts";
import { describeLayerTools, type LayerToolSurface } from "./tools.ts";
import { validateLayerManifest, type LayerValidation } from "./validator.ts";

export type LifecyclePhase = "validate" | "provision" | "expose" | "health";

export type LayerRunStatus = "ready" | "degraded" | "incompatible" | "failed";

export interface LifecyclePhaseResult {
  phase: LifecyclePhase;
  ok: boolean;
  detail?: string;
}

export interface LayerLifecycleResult {
  id: string;
  status: LayerRunStatus;
  phases: LifecyclePhaseResult[];
  health?: LayerHealthReport;
}

export interface ExposedLayer {
  id: string;
  permissions: CompiledPermissions;
  tools: LayerToolSurface;
  skills: LayerSkillIndex;
}

export interface UninstallResult {
  id: string;
  /** True when this call cleared an install record. */
  uninstalled: boolean;
  /** The state file and the layer's data directory were kept. */
  preserved: boolean;
}

export interface LifecycleOptions {
  botScope?: BotScope;
  concurrency?: number;
}

export interface LifecycleDeps {
  store: LayerStateStore;
  provisioner: Provisioner;
  health: LayerHealthChecker;
  /** Called once a layer's permissions, tools and skills are compiled; the host mounts them here. */
  expose?: (layer: LoadedLayer, exposed: ExposedLayer) => void | Promise<void>;
  /** Removes runtime artifacts (venv, binary); must never touch the layer's data directory. */
  uninstall?: (layerId: string) => void | Promise<void>;
  validate?: (layer: LoadedLayer) => LayerValidation;
}

export interface LayerLifecycle {
  install(layers: Iterable<LoadedLayer>, options?: LifecycleOptions): Promise<LayerLifecycleResult[]>;
  refreshHealth(layers: Iterable<LoadedLayer>, options?: LifecycleOptions): Promise<LayerLifecycleResult[]>;
  uninstall(): Promise<UninstallResult[]>;
}

const DEFAULT_CONCURRENCY = 2;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs `task` over `items` with at most `limit` in flight; results keep the input order. */
async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await task(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function failureDetail(results: { ok: boolean; id: string; outcome: { code: number; stderr: string } }[]): string {
  const failed = results.filter((result) => !result.ok);
  if (failed.length === 0) return "";
  return failed.map((result) => `${result.id}: ${result.outcome.stderr || `exit ${result.outcome.code}`}`).join("; ");
}

export function createLayerLifecycle(deps: LifecycleDeps): LayerLifecycle {
  const { store, provisioner, health } = deps;

  const installOne = async (layer: LoadedLayer, options: LifecycleOptions): Promise<LayerLifecycleResult> => {
    const id = layer.manifest.id;
    const phases: LifecyclePhaseResult[] = [];
    let phase: LifecyclePhase = "validate";
    try {
      const validation = deps.validate
        ? deps.validate(layer)
        : validateLayerManifest(layer.manifest, { layerDir: layer.directory });
      phases.push({
        phase: "validate",
        ok: validation.ok,
        ...(validation.ok ? {} : { detail: validation.errors.map((error) => error.message).join("; ") }),
      });
      if (!validation.ok) return { id, status: "failed", phases };

      phase = "provision";
      const runtime = await provisioner.ensureRuntime(layer);
      const engines = runtime.ok ? await provisioner.installEngines(layer) : [];
      const binary =
        runtime.ok && layer.manifest.engines.length === 0 && layer.manifest.runtime?.type === "binary"
          ? await provisioner.installBinary(layer)
          : undefined;
      const provisionOk = runtime.ok && engines.every((engine) => engine.ok) && (binary?.ok ?? true);
      phases.push({
        phase: "provision",
        ok: provisionOk,
        ...(provisionOk
          ? {}
          : {
              detail: [
                runtime.ok ? "" : failureDetail([runtime]),
                failureDetail(engines),
                binary && !binary.ok ? failureDetail([binary]) : "",
              ]
                .filter(Boolean)
                .join("; "),
            }),
      });
      if (!provisionOk) return { id, status: "failed", phases };
      store.update(id, { version: layer.manifest.version, enabled: true });

      phase = "expose";
      const permissions = compileLayerPermissions(layer.manifest, options.botScope);
      const tools = describeLayerTools(layer.manifest, { permissions });
      const skills = indexLayerSkills(layer);
      if (deps.expose) await deps.expose(layer, { id, permissions, tools, skills });
      const exposeOk = skills.errors.length === 0;
      phases.push({
        phase: "expose",
        ok: exposeOk,
        ...(exposeOk ? {} : { detail: skills.errors.map((error) => `${error.path}: ${error.message}`).join("; ") }),
      });

      phase = "health";
      const report = await health.check(layer);
      phases.push({
        phase: "health",
        ok: report.status === "ready",
        ...(report.status === "ready" ? {} : { detail: report.engines.find((engine) => engine.detail)?.detail }),
      });
      const status: LayerRunStatus =
        report.status === "ready" && !exposeOk ? "degraded" : report.status;
      return { id, status, phases, health: report };
    } catch (error) {
      phases.push({ phase, ok: false, detail: message(error) });
      return { id, status: "failed", phases };
    }
  };

  const install = async (
    layers: Iterable<LoadedLayer>,
    options: LifecycleOptions = {},
  ): Promise<LayerLifecycleResult[]> => {
    const list = [...layers];
    return mapLimit(list, options.concurrency ?? DEFAULT_CONCURRENCY, (layer) => installOne(layer, options));
  };

  const refreshHealth = async (
    layers: Iterable<LoadedLayer>,
    options: LifecycleOptions = {},
  ): Promise<LayerLifecycleResult[]> => {
    const list = [...layers];
    return mapLimit(list, options.concurrency ?? DEFAULT_CONCURRENCY, async (layer) => {
      const id = layer.manifest.id;
      try {
        const report = await health.check(layer);
        return {
          id,
          status: report.status,
          phases: [
            {
              phase: "health" as const,
              ok: report.status === "ready",
              ...(report.status === "ready" ? {} : { detail: report.engines.find((engine) => engine.detail)?.detail }),
            },
          ],
          health: report,
        };
      } catch (error) {
        return {
          id,
          status: "failed" as const,
          phases: [{ phase: "health" as const, ok: false, detail: message(error) }],
        };
      }
    });
  };

  const uninstall = async (): Promise<UninstallResult[]> => {
    const states = store
      .list()
      .sort((a, b) => (a.installed?.installedAt ?? "").localeCompare(b.installed?.installedAt ?? ""))
      .reverse();
    const results: UninstallResult[] = [];
    for (const state of states) {
      const wasInstalled = state.installed !== undefined;
      if (!wasInstalled && !state.enabled) {
        results.push({ id: state.id, uninstalled: false, preserved: true });
        continue;
      }
      try {
        await deps.uninstall?.(state.id);
      } catch {
        // Fail-soft: the state below still records that this layer is no longer live.
      }
      store.update(state.id, { installed: undefined, lastHealth: undefined, enabled: false });
      results.push({ id: state.id, uninstalled: wasInstalled, preserved: true });
    }
    return results;
  };

  return { install, refreshHealth, uninstall };
}
