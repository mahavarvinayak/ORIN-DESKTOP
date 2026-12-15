// Health is the last lifecycle gate: run each engine's health command with a
// timeout, read the version it prints, and compare it with the pinned layer
// version. A layer is only ready when every engine is ready.
import type { LoadedLayer } from "./loader.ts";
import type { LayerStateStore } from "./store.ts";

export type LayerHealth = "ready" | "degraded" | "incompatible";

export interface HealthCommandOutcome {
  code: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

export interface HealthRunOptions {
  timeoutMs: number;
  cwd?: string;
  signal?: AbortSignal;
}

export interface HealthRunner {
  run(command: string, options: HealthRunOptions): Promise<HealthCommandOutcome>;
}

export interface EngineHealthReport {
  engine: string;
  status: LayerHealth;
  version?: string;
  detail?: string;
}

export interface LayerHealthReport {
  id: string;
  status: LayerHealth;
  checkedAt: string;
  engines: EngineHealthReport[];
}

export interface CheckHealthOptions {
  timeoutMs?: number;
  /** Overrides the pinned version; null only checks that the command succeeds. */
  expectedVersion?: string | null;
  cwd?: string;
}

export interface HealthCheckerOptions {
  runner: HealthRunner;
  store: LayerStateStore;
  timeoutMs?: number;
  now?: () => Date;
}

export interface LayerHealthChecker {
  check(layer: LoadedLayer, options?: CheckHealthOptions): Promise<LayerHealthReport>;
  checkAll(layers: Iterable<LoadedLayer>, options?: CheckHealthOptions): Promise<LayerHealthReport[]>;
}

const SEVERITY: LayerHealth[] = ["ready", "degraded", "incompatible"];

const VERSION_PATTERN = /\b(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\b/;

/** The first dotted version in the text, e.g. "3.13.7" out of Python's banner. */
export function parseVersion(text: string): string | undefined {
  const match = VERSION_PATTERN.exec(text);
  return match?.[1];
}

/** True when every segment of the pinned version matches the reported one: "3.13" matches "3.13.7". */
export function versionMatches(actual: string, expected: string): boolean {
  const wanted = expected.trim();
  if (!wanted) return true;
  const actualParts = actual.split(/[.+-]/);
  const expectedParts = wanted.split(/[.+-]/);
  if (expectedParts.length > actualParts.length) return false;
  return expectedParts.every((part, index) => part === actualParts[index]);
}

function worst(statuses: LayerHealth[]): LayerHealth {
  let result: LayerHealth = "ready";
  for (const status of statuses) {
    if (SEVERITY.indexOf(status) > SEVERITY.indexOf(result)) result = status;
  }
  return result;
}

function runWithTimeout(
  runner: HealthRunner,
  command: string,
  timeoutMs: number,
  cwd: string | undefined,
): Promise<HealthCommandOutcome> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<HealthCommandOutcome>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ code: -1, stdout: "", stderr: "", timedOut: true });
    }, timeoutMs);
  });
  const run = runner
    .run(command, { timeoutMs, signal: controller.signal, ...(cwd === undefined ? {} : { cwd }) })
    .catch((error: unknown): HealthCommandOutcome => ({
      code: -1,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    }));
  return Promise.race([run, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export function createLayerHealthChecker(options: HealthCheckerOptions): LayerHealthChecker {
  const { runner, store } = options;
  const defaultTimeoutMs = options.timeoutMs ?? 30_000;
  const now = options.now ?? (() => new Date());

  const checkEngine = async (
    engineId: string,
    command: string,
    expected: string | null,
    timeoutMs: number,
    cwd: string | undefined,
  ): Promise<EngineHealthReport> => {
    const outcome = await runWithTimeout(runner, command, timeoutMs, cwd);
    const version = parseVersion(`${outcome.stdout}\n${outcome.stderr}`);
    if (outcome.timedOut) {
      return { engine: engineId, status: "degraded", detail: `health check timed out after ${timeoutMs}ms` };
    }
    if (outcome.code !== 0) {
      return {
        engine: engineId,
        status: "degraded",
        ...(version === undefined ? {} : { version }),
        detail: `health command exited ${outcome.code}`,
      };
    }
    if (expected !== null && version !== undefined && !versionMatches(version, expected)) {
      return {
        engine: engineId,
        status: "incompatible",
        version,
        detail: `version ${version} does not match pinned ${expected}`,
      };
    }
    return { engine: engineId, status: "ready", ...(version === undefined ? {} : { version }) };
  };

  const check = async (layer: LoadedLayer, checkOptions: CheckHealthOptions = {}): Promise<LayerHealthReport> => {
    const timeoutMs = checkOptions.timeoutMs ?? defaultTimeoutMs;
    const expected = checkOptions.expectedVersion === undefined ? layer.manifest.version : checkOptions.expectedVersion;
    const cwd = checkOptions.cwd ?? layer.directory;
    const engines: EngineHealthReport[] = [];
    for (const engine of layer.manifest.engines) {
      engines.push(await checkEngine(engine.id, engine.health, expected, timeoutMs, cwd));
    }
    const status = worst(engines.map((engine) => engine.status));
    const checkedAt = now().toISOString();
    const version = engines.find((engine) => engine.version !== undefined)?.version;
    const detail = engines.find((engine) => engine.status !== "ready")?.detail;
    store.update(layer.manifest.id, {
      lastHealth: {
        status,
        checkedAt,
        ...(version === undefined ? {} : { version }),
        ...(detail === undefined ? {} : { detail }),
      },
    });
    return { id: layer.manifest.id, status, checkedAt, engines };
  };

  const checkAll = async (
    layers: Iterable<LoadedLayer>,
    checkOptions: CheckHealthOptions = {},
  ): Promise<LayerHealthReport[]> => {
    const reports: LayerHealthReport[] = [];
    for (const layer of layers) reports.push(await check(layer, checkOptions));
    return reports;
  };

  return { check, checkAll };
}
