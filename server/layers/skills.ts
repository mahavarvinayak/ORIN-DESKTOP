// Layer skills are plain SKILL.md files; the shared reader owns their rules so
// a layer skill is validated exactly like one from the skill store. This
// module only resolves paths inside the layer package and builds the index.
import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

import { fitWords } from "../../shared/skill-fit.ts";
import {
  SKILL_FILE_MAX_BYTES,
  parseSkillMd,
  readSkillFrontmatter,
  scanSkillTextWarnings,
} from "../../shared/skill-md.ts";
import type { LoadedLayer } from "./loader.ts";

export interface LayerSkillEntry {
  layerId: string;
  /** Manifest-relative path, e.g. "skills/hiring-signals.md". */
  path: string;
  /** The SKILL.md path on disk, for the prompt's "Read" line. */
  file: string;
  name: string;
  description: string;
  tags?: string[];
  /** Optional frontmatter grouping, e.g. "sales" or "finance". */
  category?: string;
  /** Optional frontmatter words that should pull this skill in, e.g. "cold email, follow-up". */
  triggers?: string[];
  /** Optional frontmatter bot roles this skill is for, e.g. "research, outreach". */
  roles?: string[];
  warnings: string[];
}

/** Comma-separated or bracketed frontmatter list, trimmed and de-duplicated. */
function frontmatterList(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const items = [...new Set(raw.replace(/^\[|\]$/g, "").split(",")
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean))];
  return items.length ? items : undefined;
}

export interface LayerSkillIssue {
  path: string;
  message: string;
}

export interface LayerSkillIndex {
  entries: LayerSkillEntry[];
  errors: LayerSkillIssue[];
}

export interface SkillIndexOptions {
  readFile?: (path: string) => string;
}

function isInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function indexLayerSkills(layer: LoadedLayer, options: SkillIndexOptions = {}): LayerSkillIndex {
  const readFile = options.readFile ?? ((path: string) => readFileSync(path, "utf8"));
  const entries: LayerSkillEntry[] = [];
  const errors: LayerSkillIssue[] = [];

  for (const skillPath of layer.manifest.skills) {
    const target = resolve(layer.directory, skillPath);
    if (!isInside(layer.directory, target)) {
      errors.push({ path: skillPath, message: "skill path escapes the layer directory" });
      continue;
    }

    let text: string;
    try {
      text = readFile(target);
    } catch {
      errors.push({ path: skillPath, message: "skill file cannot be read" });
      continue;
    }

    if (Buffer.byteLength(text, "utf8") > SKILL_FILE_MAX_BYTES) {
      errors.push({ path: skillPath, message: `skill file exceeds ${SKILL_FILE_MAX_BYTES} bytes` });
      continue;
    }

    const parsed = parseSkillMd(text);
    if ("error" in parsed) {
      errors.push({ path: skillPath, message: parsed.error });
      continue;
    }

    const fields = readSkillFrontmatter(text)?.fields ?? {};
    const frontmatterLayer = fields.layer;
    if (frontmatterLayer !== undefined && frontmatterLayer !== layer.manifest.id) {
      errors.push({
        path: skillPath,
        message: `frontmatter layer "${frontmatterLayer}" does not match "${layer.manifest.id}"`,
      });
      continue;
    }

    const category = fields.category?.trim();
    const triggers = frontmatterList(fields.triggers);
    const roles = frontmatterList(fields.roles);
    entries.push({
      layerId: layer.manifest.id,
      path: skillPath,
      file: target,
      name: parsed.name,
      description: parsed.description,
      ...(parsed.tags === undefined ? {} : { tags: parsed.tags }),
      ...(category ? { category } : {}),
      ...(triggers === undefined ? {} : { triggers }),
      ...(roles === undefined ? {} : { roles }),
      warnings: scanSkillTextWarnings(text, skillPath),
    });
  }

  return { entries, errors };
}

export interface LayerSkillSelectionOptions extends SkillIndexOptions {
  /** Whether a layer's skills may be listed; all layers when omitted. */
  enabled?: (layer: LoadedLayer) => boolean;
  /** A skill with scan warnings stays out unless this says a person reviewed and switched it on. */
  allowFlagged?: (entry: LayerSkillEntry) => boolean;
  /** Most entries to return, in layer and manifest order; all when omitted. */
  limit?: number;
}

/** The skills of the given layers that may reach a prompt: enabled layers only, flagged skills off by default, capped. */
export function selectLayerSkills(
  layers: Iterable<LoadedLayer>,
  options: LayerSkillSelectionOptions = {},
): LayerSkillEntry[] {
  const enabled = options.enabled ?? (() => true);
  const allowFlagged = options.allowFlagged ?? (() => false);
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  if (limit <= 0) return [];
  const selected: LayerSkillEntry[] = [];
  for (const layer of layers) {
    if (!enabled(layer)) continue;
    for (const entry of indexLayerSkills(layer, options).entries) {
      if (entry.warnings.length > 0 && !allowFlagged(entry)) continue;
      selected.push(entry);
      if (selected.length >= limit) return selected;
    }
  }
  return selected;
}

export interface LayerSkillRankOptions {
  /** The bot's role, which adds weight to skills whose frontmatter names it. */
  botRole?: string;
  /** The person's ideal customer, which adds weight to skills written for them. */
  icp?: string;
  /** Most entries to return, best first; all when omitted. */
  limit?: number;
}

export interface RankedLayerSkill {
  entry: LayerSkillEntry;
  score: number;
}

const FIELD_WEIGHTS = { name: 3, triggers: 2.5, roles: 1.5, category: 1.2, description: 1 } as const;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

function addTerms(terms: Map<string, number>, text: string | undefined, weight: number): void {
  if (!text) return;
  for (const word of fitWords(text)) terms.set(word, (terms.get(word) ?? 0) + weight);
}

function documentTerms(entry: LayerSkillEntry): Map<string, number> {
  const terms = new Map<string, number>();
  addTerms(terms, entry.name.replace(/-/g, " "), FIELD_WEIGHTS.name);
  addTerms(terms, entry.description, FIELD_WEIGHTS.description);
  addTerms(terms, entry.category, FIELD_WEIGHTS.category);
  addTerms(terms, entry.triggers?.join(" "), FIELD_WEIGHTS.triggers);
  addTerms(terms, entry.roles?.join(" "), FIELD_WEIGHTS.roles);
  return terms;
}

function queryTerms(request: string, options: LayerSkillRankOptions): Map<string, number> {
  const terms = new Map<string, number>();
  addTerms(terms, request, 1);
  addTerms(terms, options.botRole, 1.5);
  addTerms(terms, options.icp, 1.5);
  return terms;
}

/** Layer skills ordered by how well they fit `request` (BM25 over name, description, category, triggers and roles).
 * A request with no usable words keeps the given order, so an unchanged turn has an unchanged prompt. */
export function rankLayerSkills(
  request: string,
  skills: readonly LayerSkillEntry[],
  options: LayerSkillRankOptions = {},
): RankedLayerSkill[] {
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  if (limit <= 0 || !skills.length) return [];
  const query = queryTerms(request, options);
  const docs = skills.map(documentTerms);
  if (!query.size) return skills.slice(0, limit).map((entry) => ({ entry, score: 0 }));

  const lengths = docs.map((doc) => [...doc.values()].reduce((sum, weight) => sum + weight, 0));
  const averageLength = lengths.reduce((sum, length) => sum + length, 0) / lengths.length || 1;
  const documentFrequency = new Map<string, number>();
  for (const doc of docs) for (const term of doc.keys()) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);

  return skills
    .map((entry, index) => {
      const doc = docs[index]!;
      let score = 0;
      for (const [term, queryWeight] of query) {
        const frequency = doc.get(term);
        if (!frequency) continue;
        const seen = documentFrequency.get(term) ?? 0;
        const idf = Math.log(1 + (skills.length - seen + 0.5) / (seen + 0.5));
        const norm = frequency + BM25_K1 * (1 - BM25_B + BM25_B * (lengths[index]! / averageLength));
        score += queryWeight * idf * (frequency * (BM25_K1 + 1)) / norm;
      }
      return { entry, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ entry, score }) => ({ entry, score }));
}
