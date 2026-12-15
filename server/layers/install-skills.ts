// Installs a layer's skill pack: every skills/*.md is validated like a store
// skill, copied under DATA_DIR/skills/<layerId>/ and indexed with its sha256 so
// a second install of unchanged text copies nothing. A path that resolves
// outside the layer package, an unreadable file, an invalid SKILL.md or a
// repeated name is rejected and never reaches the index.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";

import {
  SKILL_FILE_MAX_BYTES,
  parseSkillMd,
  scanSkillText,
  scanSkillTextWarnings,
} from "../../shared/skill-md.ts";
import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import type { LayerSkillEntry } from "./skills.ts";
import { isPathSafeLayerId } from "./validator.ts";

const INDEX_FILE = "index.json";

export interface SkillPackRecord {
  name: string;
  sha256: string;
  /** The installed SKILL.md path under the data directory. */
  file: string;
  /** The scan found a red flag; the skill stays out of prompts until a person reviews it. */
  flagged: boolean;
}

export interface SkillPackRejection {
  /** The layer-relative path that was refused. */
  file: string;
  reason: string;
}

export interface SkillPackInstallResult {
  installed: SkillPackRecord[];
  skipped: SkillPackRecord[];
  rejected: SkillPackRejection[];
}

export interface SkillPackStore {
  read(layerId: string): SkillPackRecord[];
  write(layerId: string, records: readonly SkillPackRecord[], at?: Date): void;
  list(): Array<{ layerId: string; records: SkillPackRecord[] }>;
}

export interface SkillPackStoreOptions {
  dataDir?: string;
}

const recordSchema = z.object({
  name: z.string(),
  sha256: z.string(),
  file: z.string(),
  flagged: z.boolean(),
});

const indexSchema = z.object({
  schemaVersion: z.literal(1),
  layerId: z.string(),
  updatedAt: z.string(),
  skills: z.array(recordSchema),
});

export function createSkillPackStore(options: SkillPackStoreOptions = {}): SkillPackStore {
  const root = join(options.dataDir ?? DATA_DIR, "skills");

  const indexPath = (layerId: string): string => {
    if (!isPathSafeLayerId(layerId)) throw new Error(`unsafe layer id "${layerId}"`);
    return join(root, layerId, INDEX_FILE);
  };

  const read = (layerId: string): SkillPackRecord[] => {
    const file = indexPath(layerId);
    if (!existsSync(file)) return [];
    try {
      const parsed = indexSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (!parsed.success || parsed.data.layerId !== layerId) return [];
      return parsed.data.skills;
    } catch {
      return [];
    }
  };

  const write = (layerId: string, records: readonly SkillPackRecord[], at: Date = new Date()): void => {
    const file = indexPath(layerId);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const body = indexSchema.parse({
      schemaVersion: 1,
      layerId,
      updatedAt: at.toISOString(),
      skills: records,
    });
    writeFileAtomic(file, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
  };

  const list = (): Array<{ layerId: string; records: SkillPackRecord[] }> => {
    if (!existsSync(root)) return [];
    const packs: Array<{ layerId: string; records: SkillPackRecord[] }> = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isPathSafeLayerId(entry.name)) continue;
      const records = read(entry.name);
      if (records.length > 0) packs.push({ layerId: entry.name, records });
    }
    return packs.sort((a, b) => a.layerId.localeCompare(b.layerId));
  };

  return { read, write, list };
}

export interface InstallSkillPackOptions {
  store: SkillPackStore;
  dataDir: string;
  now?: () => Date;
  /** Layer-relative files to read; defaults to skills/*.md. Lets a caller (or a test) name a path explicitly. */
  files?: readonly string[];
}

function isInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function listSkillFiles(directory: string): string[] {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && entry.name.endsWith(".md"))
    .map((entry) => `skills/${entry.name}`)
    .sort();
}

export function installSkillPack(
  layerDir: string,
  layerId: string,
  options: InstallSkillPackOptions,
): SkillPackInstallResult {
  if (!isPathSafeLayerId(layerId)) throw new Error(`unsafe layer id "${layerId}"`);
  const { store, dataDir } = options;
  const now = options.now ?? (() => new Date());
  const files = options.files ?? listSkillFiles(join(layerDir, "skills"));
  const existing = store.read(layerId);
  const byName = new Map(existing.map((record) => [record.name, record]));
  const installed: SkillPackRecord[] = [];
  const skipped: SkillPackRecord[] = [];
  const rejected: SkillPackRejection[] = [];
  const seen = new Set<string>();
  const destination = join(dataDir, "skills", layerId);

  let layerRoot: string | null = null;
  try {
    layerRoot = realpathSync(layerDir);
  } catch {
    // Every path below is refused against the missing boundary.
  }

  for (const file of files) {
    if (layerRoot === null) {
      rejected.push({ file, reason: "layer directory cannot be read" });
      continue;
    }
    const target = resolve(layerDir, file);
    let real: string;
    try {
      real = realpathSync(target);
    } catch {
      rejected.push({ file, reason: "skill file does not exist" });
      continue;
    }
    if (!isInside(layerRoot, real)) {
      rejected.push({ file, reason: "skill path escapes the layer directory" });
      continue;
    }

    let text: string;
    try {
      text = readFileSync(real, "utf8");
    } catch {
      rejected.push({ file, reason: "skill file cannot be read" });
      continue;
    }
    if (Buffer.byteLength(text, "utf8") > SKILL_FILE_MAX_BYTES) {
      rejected.push({ file, reason: `skill file exceeds ${SKILL_FILE_MAX_BYTES} bytes` });
      continue;
    }

    const parsed = parseSkillMd(text);
    if ("error" in parsed) {
      rejected.push({ file, reason: parsed.error });
      continue;
    }
    if (seen.has(parsed.name)) {
      rejected.push({ file, reason: `duplicate skill name "${parsed.name}"` });
      continue;
    }
    seen.add(parsed.name);

    const sha256 = createHash("sha256").update(text, "utf8").digest("hex");
    const previous = byName.get(parsed.name);
    if (previous && previous.sha256 === sha256 && existsSync(previous.file)) {
      skipped.push(previous);
      continue;
    }

    const installedFile = join(destination, `${parsed.name}.md`);
    mkdirSync(destination, { recursive: true, mode: 0o700 });
    writeFileAtomic(installedFile, text, { mode: 0o600 });
    const record: SkillPackRecord = {
      name: parsed.name,
      sha256,
      file: installedFile,
      flagged: scanSkillText(text).length > 0,
    };
    byName.set(parsed.name, record);
    installed.push(record);
  }

  const records = [...byName.values()];
  if (JSON.stringify(records) !== JSON.stringify(existing)) store.write(layerId, records, now());

  return { installed, skipped, rejected };
}

export interface InstalledSkillsOptions {
  /** Whether a layer's pack may be listed; every pack when omitted. */
  enabled?: (layerId: string) => boolean;
  /** A flagged skill stays out unless a person reviewed and switched it on. */
  allowFlagged?: boolean;
}

/** The installed pack skills that may reach a prompt, read back from the store and the copied files. */
export function installedLayerSkills(
  store: SkillPackStore,
  options: InstalledSkillsOptions = {},
): LayerSkillEntry[] {
  const enabled = options.enabled ?? (() => true);
  const allowFlagged = options.allowFlagged ?? false;
  const entries: LayerSkillEntry[] = [];

  for (const pack of store.list()) {
    if (!enabled(pack.layerId)) continue;
    for (const record of pack.records) {
      if (record.flagged && !allowFlagged) continue;
      let text: string;
      try {
        text = readFileSync(record.file, "utf8");
      } catch {
        continue;
      }
      const parsed = parseSkillMd(text);
      if ("error" in parsed) continue;
      const path = `skills/${record.name}.md`;
      const warnings = scanSkillTextWarnings(text, path);
      if (warnings.length > 0 && !allowFlagged) continue;
      entries.push({
        layerId: pack.layerId,
        path,
        file: record.file,
        name: parsed.name,
        description: parsed.description,
        ...(parsed.tags === undefined ? {} : { tags: parsed.tags }),
        warnings,
      });
    }
  }

  return entries;
}
