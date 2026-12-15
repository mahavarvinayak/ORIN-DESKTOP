import { z } from "zod";

/** Placeholder values a manifest must never ship: an unpinned version or a command nobody wrote yet. */
const UNPINNED = /^(?:tbd|latest|\*)$/i;

export const LAYER_ID_PATTERN = /^[a-z0-9-]+$/;

export const LAYER_KINDS = ["runtime", "engine", "skill-pack", "mcp"] as const;
export const RUNTIME_TYPES = ["node", "python", "binary", "none"] as const;
export const ISOLATION_LEVELS = ["none", "venv", "subprocess", "binary", "mcp"] as const;

export function isPinnedValue(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && !UNPINNED.test(trimmed);
}

function pinned(label: string) {
  return z
    .string()
    .refine(isPinnedValue, `${label} must be pinned (TBD, latest and * are not allowed)`);
}

const layerId = z
  .string()
  .regex(LAYER_ID_PATTERN, "id must be lowercase letters, digits and hyphens");

const sourceSchema = z.object({
  repo: z
    .string()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "repo must be owner/name")
    .optional(),
  url: z.string().url().optional(),
  license: z.string().min(1),
});

const runtimeSchema = z.object({
  type: z.enum(RUNTIME_TYPES),
  version: pinned("runtime version").optional(),
  isolation: z.enum(ISOLATION_LEVELS),
  venv: z.string().min(1).optional(),
});

const engineSchema = z.object({
  id: layerId,
  executable: z.string().min(1),
  install: pinned("engine install"),
  health: pinned("engine health"),
  platforms: z.array(z.enum(["win32", "darwin", "linux"])).optional(),
});

const toolSchema = z.object({
  name: z.string().min(1),
  transport: z.string().min(1).optional(),
  entry: z.string().min(1).optional(),
  scopes: z.array(z.string().min(1)),
});

const permissionsSchema = z.object({
  network: z.array(z.string().min(1)).default([]),
  filesystem: z.array(z.string().min(1)).default([]),
  secrets: z.array(z.string().min(1)).default([]),
});

const uiSchema = z.object({
  settings: z.boolean().optional(),
  category: z.string().min(1).optional(),
});

export const layerManifestSchema = z.object({
  schemaVersion: z.literal(1),
  id: layerId,
  name: z.string().min(1),
  version: pinned("version"),
  kind: z.enum(LAYER_KINDS),
  source: sourceSchema,
  runtime: runtimeSchema.optional(),
  engines: z.array(engineSchema).default([]),
  tools: z.array(toolSchema).default([]),
  skills: z.array(z.string().min(1)).default([]),
  permissions: permissionsSchema,
  events: z.array(z.string().min(1)).optional(),
  ui: uiSchema.optional(),
  attribution: z.string().min(1).optional(),
});

export type LayerManifest = z.infer<typeof layerManifestSchema>;
export type LayerKind = z.infer<typeof layerManifestSchema>["kind"];
export type LayerSource = z.infer<typeof sourceSchema>;
export type LayerRuntime = z.infer<typeof runtimeSchema>;
export type LayerEngine = z.infer<typeof engineSchema>;
export type LayerTool = z.infer<typeof toolSchema>;
export type LayerPermissions = z.infer<typeof permissionsSchema>;
export type LayerUi = z.infer<typeof uiSchema>;
export type RuntimeType = LayerRuntime["type"];
export type IsolationLevel = LayerRuntime["isolation"];
