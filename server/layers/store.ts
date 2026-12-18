// Layer state under DATA_DIR/layer-state/<id>.json: the install record, the
// enabled switch and the last health check survive a restart. Every write goes
// through the atomic writer, so a crash leaves the old record or the new one,
// never half of either.
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { LAYER_ID_PATTERN } from "./schema.ts";
import { isPathSafeLayerId } from "./validator.ts";

export const LAYER_HEALTH_STATUSES = ["ready", "degraded", "incompatible", "unknown"] as const;
export type LayerHealthStatus = (typeof LAYER_HEALTH_STATUSES)[number];

const runtimeRecordSchema = z.object({
  uv: z.string().optional(),
  python: z.string().optional(),
  venv: z.string().optional(),
});

const installRecordSchema = z.object({
  installedAt: z.string().min(1),
  version: z.string(),
  directory: z.string().optional(),
  runtime: runtimeRecordSchema.optional(),
  /** Engine id to the ISO time its install last succeeded. */
  engines: z.record(z.string(), z.string()).default({}),
  binary: z.boolean().optional(),
});

const healthRecordSchema = z.object({
  status: z.enum(LAYER_HEALTH_STATUSES),
  checkedAt: z.string().min(1),
  version: z.string().optional(),
  detail: z.string().optional(),
});

export const layerStateSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(LAYER_ID_PATTERN),
  version: z.string(),
  enabled: z.boolean(),
  installed: installRecordSchema.optional(),
  lastHealth: healthRecordSchema.optional(),
});

export type LayerInstallRecord = z.infer<typeof installRecordSchema>;
export type LayerHealthRecord = z.infer<typeof healthRecordSchema>;
export type LayerState = z.infer<typeof layerStateSchema>;

export interface LayerStatePatch {
  version?: string;
  enabled?: boolean;
  installed?: LayerInstallRecord;
  lastHealth?: LayerHealthRecord;
}

export interface LayerStateStore {
  /** The state file for a layer; throws for an id that is not path-safe. */
  path(id: string): string;
  read(id: string): LayerState | undefined;
  write(state: LayerState): LayerState;
  /** Patches an existing record, or starts one; fields set to undefined are cleared. */
  update(id: string, patch: LayerStatePatch): LayerState;
  updateWith(id: string, mutate: (state: LayerState) => LayerState): LayerState;
  remove(id: string): boolean;
  list(): LayerState[];
  /** A layer with no state file yet counts as enabled. */
  isEnabled(id: string): boolean;
  setEnabled(id: string, enabled: boolean): LayerState;
}

export interface LayerStateStoreOptions {
  dataDir?: string;
}

/** Optional layers that stay disabled until the user explicitly enables them (for example local-directory search). */
export const DEFAULT_DISABLED_LAYER_IDS: ReadonlySet<string> = new Set(["google-maps-scraper", "go"]);

function defaultEnabledFor(id: string): boolean {
  return !DEFAULT_DISABLED_LAYER_IDS.has(id);
}

function initialState(id: string): LayerState {
  return { schemaVersion: 1, id, version: "", enabled: defaultEnabledFor(id) };
}

export function createLayerStateStore(options: LayerStateStoreOptions = {}): LayerStateStore {
  const root = join(options.dataDir ?? DATA_DIR, "layer-state");

  const path = (id: string): string => {
    if (!isPathSafeLayerId(id)) throw new Error(`unsafe layer id "${id}"`);
    return join(root, `${id}.json`);
  };

  const read = (id: string): LayerState | undefined => {
    const file = path(id);
    if (!existsSync(file)) return undefined;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return undefined;
    }
    const parsed = layerStateSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  };

  const write = (state: LayerState): LayerState => {
    const parsed = layerStateSchema.parse(state);
    mkdirSync(root, { recursive: true, mode: 0o700 });
    writeFileAtomic(path(parsed.id), `${JSON.stringify(parsed, null, 2)}\n`, { mode: 0o600 });
    return parsed;
  };

  const updateWith = (id: string, mutate: (state: LayerState) => LayerState): LayerState => {
    const next = mutate(read(id) ?? initialState(id));
    if (next.id !== id) throw new Error(`state update changed layer id "${id}" to "${next.id}"`);
    return write(next);
  };

  const update = (id: string, patch: LayerStatePatch): LayerState =>
    updateWith(id, (state) => ({ ...state, ...patch }));

  const remove = (id: string): boolean => {
    const file = path(id);
    if (!existsSync(file)) return false;
    unlinkSync(file);
    return true;
  };

  const list = (): LayerState[] => {
    if (!existsSync(root)) return [];
    const states: LayerState[] = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const id = entry.name.slice(0, -".json".length);
      if (!isPathSafeLayerId(id)) continue;
      const state = read(id);
      if (state) states.push(state);
    }
    return states.sort((a, b) => a.id.localeCompare(b.id));
  };

  const isEnabled = (id: string): boolean => read(id)?.enabled ?? defaultEnabledFor(id);

  const setEnabled = (id: string, enabled: boolean): LayerState => update(id, { enabled });

  return { path, read, write, update, updateWith, remove, list, isEnabled, setEnabled };
}
