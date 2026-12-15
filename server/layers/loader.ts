import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { layerManifestSchema, type LayerManifest } from "./schema.ts";
import { isPathSafeLayerId } from "./validator.ts";

export type LayerOrigin = "bundled" | "installed";

export interface LoadedLayer {
  manifest: LayerManifest;
  directory: string;
  origin: LayerOrigin;
}

export interface LayerLoadError {
  directory: string;
  id?: string;
  message: string;
}

export interface DiscoveredLayers {
  layers: LoadedLayer[];
  errors: LayerLoadError[];
}

export type LayerManifestRead =
  | { ok: true; manifest: LayerManifest }
  | { ok: false; id?: string; message: string };

function rawId(raw: unknown): string | undefined {
  if (typeof raw !== "object" || raw === null || !("id" in raw)) return undefined;
  return typeof raw.id === "string" ? raw.id : undefined;
}

function describeIssues(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  return error.issues
    .map((issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

export function parseLayerManifest(text: string): LayerManifestRead {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: "layer.json is not valid JSON" };
  }
  const parsed = layerManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const id = rawId(raw);
    return {
      ok: false,
      ...(id === undefined ? {} : { id }),
      message: `invalid layer.json: ${describeIssues(parsed.error)}`,
    };
  }
  const manifest = parsed.data;
  if (!isPathSafeLayerId(manifest.id)) {
    return { ok: false, id: manifest.id, message: `unsafe layer id "${manifest.id}"` };
  }
  return { ok: true, manifest };
}

export function readLayerManifest(directory: string): LayerManifestRead {
  let text: string;
  try {
    text = readFileSync(join(directory, "layer.json"), "utf8");
  } catch {
    return { ok: false, message: "layer.json cannot be read" };
  }
  return parseLayerManifest(text);
}

/**
 * Reads every layer package under the two roots. A layer id found in the installed
 * root replaces the bundled one; anything unreadable is reported, never thrown.
 */
export function discoverLayers(bundledRoot: string | undefined, installedRoot?: string): DiscoveredLayers {
  const errors: LayerLoadError[] = [];
  const byId = new Map<string, LoadedLayer>();

  const readRoot = (root: string | undefined, origin: LayerOrigin): void => {
    if (!root || !existsSync(root)) return;
    let entries;
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      errors.push({ directory: root, message: "layers directory cannot be read" });
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const directory = join(root, entry.name);
      if (!existsSync(join(directory, "layer.json"))) continue;
      const read = readLayerManifest(directory);
      if (!read.ok) {
        errors.push({
          directory,
          ...(read.id === undefined ? {} : { id: read.id }),
          message: read.message,
        });
        continue;
      }
      const id = read.manifest.id;
      const existing = byId.get(id);
      if (existing && existing.origin === origin) {
        errors.push({ directory, id, message: `duplicate layer id "${id}"` });
        continue;
      }
      byId.set(id, { manifest: read.manifest, directory, origin });
    }
  };

  readRoot(bundledRoot, "bundled");
  readRoot(installedRoot, "installed");

  const layers = [...byId.values()].sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
  errors.sort((a, b) => a.directory.localeCompare(b.directory));
  return { layers, errors };
}
