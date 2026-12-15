import type { ModelCatalog } from "../contracts.ts";
import { parseVersionTriple, versionAtLeast, type VersionTriple } from "../drivers/acp/version-probe.ts";
import { BUNDLED_MODEL_MANIFEST, bundledEngineCatalog, engineCatalogFrom } from "./bundled.ts";
import type { ManifestEngine, ManifestPrice, ModelManifestData } from "./schema.ts";

export class ModelManifestStore {
  private readonly manifest: ModelManifestData = BUNDLED_MODEL_MANIFEST;

  current(): ModelManifestData {
    return this.manifest;
  }

  onChange(_listener: () => void): () => void {
    return () => {};
  }

  subscribe(listener: () => void): () => void {
    return this.onChange(listener);
  }

  refreshInBackground(): Promise<ModelManifestData> {
    return Promise.resolve(this.manifest);
  }

  refreshOnDemand(): Promise<ModelManifestData> {
    return Promise.resolve(this.manifest);
  }
}

let store: ModelManifestStore | undefined;

export function modelManifest(): ModelManifestStore {
  return (store ??= new ModelManifestStore());
}

export function startModelManifestRefresh(): void {}

export function currentEngineCatalog(
  engine: ManifestEngine,
  source: ModelManifestStore = modelManifest(),
): ModelCatalog {
  return engineCatalogFrom(source.current(), engine) ?? bundledEngineCatalog(engine);
}

export function minCliVersionFor(
  engine: ManifestEngine,
  modelId: string,
  manifest: ModelManifestData,
): string | null {
  return manifest.engines[engine]?.models.find((model) => model.id === modelId)?.minCliVersion ?? null;
}

export function withCliVersionGate(
  catalog: ModelCatalog,
  engine: ManifestEngine,
  version: VersionTriple | null,
  source: ModelManifestStore = modelManifest(),
): ModelCatalog {
  const manifest = source.current();
  const options: ModelCatalog["options"] = catalog.options.map(({ needsCliUpdate: _stale, ...option }) => {
    if (option.custom || version === null) return option;
    const floor = minCliVersionFor(engine, option.id, manifest);
    const needed = floor ? parseVersionTriple(floor) : null;
    return needed && floor && !versionAtLeast(version, needed) ? { ...option, needsCliUpdate: floor } : option;
  });
  const usable = (id: string) => options.some((option) => option.id === id && !option.needsCliUpdate);
  const fallback = options.find((option) => !option.needsCliUpdate && !option.custom)?.id;
  return { ...catalog, default: usable(catalog.default) ? catalog.default : fallback ?? catalog.default, options };
}

export function currentPrices(): {
  prices: Readonly<Record<string, ManifestPrice>>;
  aliases: ReadonlyMap<string, string>;
} {
  const manifest = modelManifest().current();
  const aliases = new Map<string, string>();
  for (const engine of Object.values(manifest.engines)) {
    for (const model of engine?.models ?? []) {
      for (const alias of model.aliases ?? []) aliases.set(alias.toLowerCase(), model.id);
    }
  }
  return { prices: manifest.prices ?? BUNDLED_MODEL_MANIFEST.prices!, aliases };
}
