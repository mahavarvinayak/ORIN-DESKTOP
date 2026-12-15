import type { LoadedLayer } from "./loader.ts";
import type { LayerTool } from "./schema.ts";

export type LayerStatus = "enabled" | "disabled";

export interface RegisteredLayer {
  layer: LoadedLayer;
  status: LayerStatus;
}

export interface ToolRegistration {
  layer: LoadedLayer;
  tool: LayerTool;
  status: LayerStatus;
}

export interface SkillRegistration {
  layer: LoadedLayer;
  skill: string;
  status: LayerStatus;
}

export interface LayerRegistry {
  add(layer: LoadedLayer): RegisteredLayer;
  get(id: string): RegisteredLayer | undefined;
  list(): RegisteredLayer[];
  enabled(): RegisteredLayer[];
  tool(name: string): ToolRegistration | undefined;
  skill(path: string): SkillRegistration | undefined;
  enable(id: string): boolean;
  disable(id: string): boolean;
  status(id: string): LayerStatus | undefined;
}

export function createLayerRegistry(layers: Iterable<LoadedLayer> = []): LayerRegistry {
  const byId = new Map<string, RegisteredLayer>();
  const byTool = new Map<string, string>();
  const bySkill = new Map<string, string>();

  const add = (layer: LoadedLayer): RegisteredLayer => {
    const id = layer.manifest.id;
    if (byId.has(id)) throw new Error(`layer "${id}" is already registered`);
    for (const tool of layer.manifest.tools) {
      const owner = byTool.get(tool.name);
      if (owner !== undefined) {
        throw new Error(`tool "${tool.name}" is already registered by layer "${owner}"`);
      }
    }
    // The same skill name ships in more than one pack (e.g. "ab-testing" in two
    // skill layers). The first layer registered owns it; later copies are skipped.
    const registered: RegisteredLayer = { layer, status: "enabled" };
    byId.set(id, registered);
    for (const tool of layer.manifest.tools) byTool.set(tool.name, id);
    for (const skill of layer.manifest.skills) if (!bySkill.has(skill)) bySkill.set(skill, id);
    return registered;
  };

  const get = (id: string): RegisteredLayer | undefined => byId.get(id);

  const list = (): RegisteredLayer[] =>
    [...byId.values()].sort((a, b) => a.layer.manifest.id.localeCompare(b.layer.manifest.id));

  const enabled = (): RegisteredLayer[] => list().filter((entry) => entry.status === "enabled");

  const tool = (name: string): ToolRegistration | undefined => {
    const id = byTool.get(name);
    const entry = id === undefined ? undefined : byId.get(id);
    const found = entry?.layer.manifest.tools.find((candidate) => candidate.name === name);
    if (!entry || !found) return undefined;
    return { layer: entry.layer, tool: found, status: entry.status };
  };

  const skill = (path: string): SkillRegistration | undefined => {
    const id = bySkill.get(path);
    const entry = id === undefined ? undefined : byId.get(id);
    if (!entry) return undefined;
    return { layer: entry.layer, skill: path, status: entry.status };
  };

  const setStatus = (id: string, status: LayerStatus): boolean => {
    const entry = byId.get(id);
    if (!entry) return false;
    entry.status = status;
    return true;
  };

  for (const layer of layers) add(layer);

  return {
    add,
    get,
    list,
    enabled,
    tool,
    skill,
    enable: (id) => setStatus(id, "enabled"),
    disable: (id) => setStatus(id, "disabled"),
    status: (id) => byId.get(id)?.status,
  };
}
