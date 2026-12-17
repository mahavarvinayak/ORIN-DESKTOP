// Read-only MCP wrapper and per-turn prompt router for ORIN's installed skill
// playbooks (the 334-skill library exposed by server/layers/index.ts).
//
// Security boundaries:
// - Skill lookup is strictly by catalog id (validated by isSafeSkillId).
// - Leaf symlinks are rejected via lstatSync, and realpathSync containment is
//   enforced against the trusted bundled/installed skill roots.
// - Flagged skills (non-empty scan warnings) are never surfaced here.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import { SKILL_FILE_MAX_BYTES } from "../shared/skill-md.ts";
import { DATA_DIR } from "./config.ts";
import { getLayers, layerRoots } from "./layers/index.ts";
import type { LayerSkillEntry } from "./layers/skills.ts";
import { routeSkillsForAgent, type SkillDescriptor } from "./orin-skill-router.ts";

export const SKILLS_INTERNAL_MCP_PATH = "/api/internal/skills/mcp";

export const SKILLS_INSTRUCTIONS =
  "Read-only access to ORIN's installed skill playbooks. Use orin_search_skills to find relevant playbooks across the library, and orin_read_skill with an exact skill id to load its full instructions before following it.";

const CATALOG_TTL_MS = 15_000;
const DEFAULT_MAX_SKILL_CHARS = 24_000;
const MAX_SEARCH_LIMIT = 25;
const SAFE_SKILL_ID_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;

export interface SkillCatalogEntry extends SkillDescriptor {
  readonly layerId: string;
  readonly category?: string;
  readonly triggers?: readonly string[];
  readonly roles?: readonly string[];
  /** Absolute path on disk (internal only; never emitted to the model). */
  readonly file: string;
}

export interface PublicSkillSummary {
  readonly id: string;
  readonly layerId: string;
  readonly name: string;
  readonly description: string;
  readonly tags?: readonly string[];
  readonly category?: string;
}

export interface SkillsRpcDeps {
  readonly dataDir?: string;
  readonly now?: () => number;
  readonly maxReadChars?: number;
  readonly assertActive?: () => void;
  /** Optional seam returning raw layer skill entries (bypasses the 15s process cache). */
  readonly loadSkills?: () => readonly LayerSkillEntry[];
  /** Optional seam overriding allowed realpath roots for containment checks. */
  readonly allowedRoots?: readonly string[];
}

export interface SkillsToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
}

export interface SkillsToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: SkillsToolAnnotations;
}

export interface SkillsToolsList {
  readonly tools: readonly SkillsToolDefinition[];
  readonly instructions: string;
}

export interface SkillsToolResult {
  readonly content: ReadonlyArray<{ readonly type: "text"; readonly text: string }>;
  readonly isError?: boolean;
}

const READ_LOCAL: SkillsToolAnnotations = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

export const SKILL_MCP_TOOL_DEFINITIONS: readonly SkillsToolDefinition[] = [
  {
    name: "orin_search_skills",
    description:
      "Search ORIN's installed skill library by keyword, topic, or role. Returns matching skill ids and short descriptions.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Keywords describing the playbook you need (for example, 'cold email follow-up' or 'icp scoring').",
        },
        role: {
          type: "string",
          description: "Optional role filter/hint (for example, 'lead-researcher' or 'outreach-writer').",
        },
        layer_id: {
          type: "string",
          description: "Optional skill pack id filter (for example, 'gtm-agents' or 'marketingskills').",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_SEARCH_LIMIT,
          description: "Maximum number of results to return (1-25, default 10).",
        },
      },
      additionalProperties: false,
    },
    annotations: READ_LOCAL,
  },
  {
    name: "orin_read_skill",
    description:
      "Read the full markdown instructions of one installed ORIN skill playbook by its exact skill id.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Exact skill id returned by orin_search_skills or listed in your turn's skill summary.",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: READ_LOCAL,
  },
];

export const SKILL_MCP_TOOL_NAMES: ReadonlySet<string> = new Set(
  SKILL_MCP_TOOL_DEFINITIONS.map((entry) => entry.name),
);

interface CachedCatalog {
  readonly loadedAt: number;
  readonly entries: readonly SkillCatalogEntry[];
  readonly byId: ReadonlyMap<string, SkillCatalogEntry>;
}

let cachedCatalog: CachedCatalog | null = null;

export function clearSkillCatalogCache(): void {
  cachedCatalog = null;
}

export function isSafeSkillId(id: unknown): id is string {
  if (typeof id !== "string") return false;
  if (id.length === 0 || id.length > 200) return false;
  if (!SAFE_SKILL_ID_RE.test(id)) return false;
  for (const segment of id.split("/")) {
    if (!segment || segment === "." || segment === "..") return false;
  }
  return true;
}

function normalizeSkillId(entry: LayerSkillEntry): string {
  const rel = entry.path
    .replace(/\\/gu, "/")
    .replace(/^\/+|\/+$/gu, "")
    .replace(/\.md$/iu, "")
    .replace(/[^A-Za-z0-9._/-]+/gu, "-");
  const candidate = `${entry.layerId}/${rel}`;
  if (isSafeSkillId(candidate)) return candidate;
  const fallbackSlug = entry.name.toLowerCase().replace(/[^a-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "") || "skill";
  return `${entry.layerId}/${fallbackSlug}`;
}

function buildCatalog(rawEntries: readonly LayerSkillEntry[]): CachedCatalog {
  const entries: SkillCatalogEntry[] = [];
  const byId = new Map<string, SkillCatalogEntry>();
  for (const raw of rawEntries) {
    if (Array.isArray(raw.warnings) && raw.warnings.length > 0) continue;
    const baseId = normalizeSkillId(raw);
    let id = baseId;
    let suffix = 2;
    while (byId.has(id)) {
      id = `${baseId}-${suffix++}`;
    }
    const tags = [
      ...(raw.tags ?? []),
      ...(raw.category ? [raw.category] : []),
      ...(raw.triggers ?? []),
    ];
    const uniqueTags = tags.length > 0 ? [...new Set(tags)] : undefined;
    const item: SkillCatalogEntry = {
      id,
      layerId: raw.layerId,
      name: raw.name,
      description: raw.description,
      ...(uniqueTags ? { tags: uniqueTags } : {}),
      ...(raw.category ? { category: raw.category } : {}),
      ...(raw.triggers ? { triggers: raw.triggers } : {}),
      ...(raw.roles ? { roles: raw.roles } : {}),
      file: raw.file,
    };
    entries.push(item);
    byId.set(id, item);
  }
  entries.sort((a, b) => a.id.localeCompare(b.id));
  return { loadedAt: 0, entries, byId };
}

function defaultLoadSkills(): readonly LayerSkillEntry[] {
  try {
    return getLayers().skills();
  } catch (err) {
    console.warn("skills: failed to load layer skills:", err instanceof Error ? err.message : String(err));
    return [];
  }
}

function loadCatalog(deps: Pick<SkillsRpcDeps, "loadSkills" | "now"> = {}): CachedCatalog {
  if (deps.loadSkills) {
    return buildCatalog(deps.loadSkills());
  }
  const now = (deps.now ?? Date.now)();
  if (cachedCatalog && now - cachedCatalog.loadedAt < CATALOG_TTL_MS) {
    return cachedCatalog;
  }
  const built = buildCatalog(defaultLoadSkills());
  cachedCatalog = { ...built, loadedAt: now };
  return cachedCatalog;
}

function toPublicSummary(entry: SkillCatalogEntry): PublicSkillSummary {
  return {
    id: entry.id,
    layerId: entry.layerId,
    name: entry.name,
    description: entry.description,
    ...(entry.tags ? { tags: entry.tags } : {}),
    ...(entry.category ? { category: entry.category } : {}),
  };
}

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, " ")
    .split(/\s+/u)
    .filter((token) => token.length >= 2);
}

function scoreMatch(entry: SkillCatalogEntry, phrase: string, tokens: readonly string[]): number {
  const idLower = entry.id.toLowerCase();
  const nameLower = entry.name.toLowerCase();
  const descLower = entry.description.toLowerCase();
  const tagsLower = (entry.tags ?? []).join(" ").toLowerCase();
  const haystack = `${idLower} ${nameLower} ${descLower} ${tagsLower}`;

  let score = 0;
  if (idLower === phrase || nameLower === phrase) score += 80;
  else if (nameLower.includes(phrase) || idLower.includes(phrase)) score += 35;
  else if (haystack.includes(phrase)) score += 18;

  let matchedTokens = 0;
  for (const token of tokens) {
    let hit = false;
    if (nameLower.includes(token)) {
      score += 12;
      hit = true;
    }
    if (idLower.includes(token)) {
      score += 10;
      hit = true;
    }
    if (tagsLower.includes(token)) {
      score += 8;
      hit = true;
    }
    if (descLower.includes(token)) {
      score += 5;
      hit = true;
    }
    if (hit) matchedTokens++;
  }
  if (tokens.length > 0 && matchedTokens === tokens.length) score += 15;
  return score;
}

export function listSkillCatalog(
  options: Pick<SkillsRpcDeps, "loadSkills" | "now"> & {
    query?: string;
    role?: string;
    layerId?: string;
    limit?: number;
  } = {},
): { totalCatalog: number; matched: number; skills: PublicSkillSummary[] } {
  const catalog = loadCatalog(options);
  const layerFilter = options.layerId?.trim().toLowerCase() || "";
  const pool = layerFilter
    ? catalog.entries.filter((entry) => entry.layerId.toLowerCase() === layerFilter)
    : catalog.entries;
  const limit = Math.max(1, Math.min(Math.trunc(options.limit ?? 10), MAX_SEARCH_LIMIT));
  const query = (options.query ?? "").trim().toLowerCase();
  const role = (options.role ?? "").trim();

  if (!query) {
    if (role) {
      const routed = routeSkillsForAgent({ roleOrBotId: role, taskPrompt: role, catalog: pool, maxSkills: Math.min(limit, 8) });
      const byId = new Map(pool.map((e) => [e.id, e]));
      const chosen = routed.selected.map((s) => byId.get(s.id)).filter((e): e is SkillCatalogEntry => e !== undefined);
      return { totalCatalog: catalog.entries.length, matched: chosen.length, skills: chosen.slice(0, limit).map(toPublicSummary) };
    }
    return {
      totalCatalog: catalog.entries.length,
      matched: pool.length,
      skills: pool.slice(0, limit).map(toPublicSummary),
    };
  }

  const tokens = tokenizeQuery(query);
  const scored = pool
    .map((entry) => ({ entry, score: scoreMatch(entry, query, tokens) }))
    .filter((row) => row.score > 0);
  scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));

  return {
    totalCatalog: catalog.entries.length,
    matched: scored.length,
    skills: scored.slice(0, limit).map((row) => toPublicSummary(row.entry)),
  };
}

export function routeSkillsPromptPart(
  bot: { id: string; name?: string; title?: string },
  taskPrompt: string,
  options: Pick<SkillsRpcDeps, "loadSkills" | "now"> & { maxSkills?: number } = {},
): { id: "skill-instructions"; label: string; text: string } | null {
  const catalog = loadCatalog(options);
  if (catalog.entries.length === 0) return null;
  const maxSkills = Math.max(3, Math.min(Math.trunc(options.maxSkills ?? 4), 5));
  const roleHint = [bot.id, bot.title, bot.name].filter(Boolean).join(" ");
  const routed = routeSkillsForAgent({
    roleOrBotId: roleHint,
    taskPrompt,
    catalog: catalog.entries,
    maxSkills,
  });
  if (routed.selected.length === 0) {
    return {
      id: "skill-instructions",
      label: "Installed Skills",
      text: `\n\nORIN has ${routed.totalCatalogSize} installed skill playbooks available. Call orin_search_skills when a task calls for a structured playbook, then orin_read_skill to load its full steps.`,
    };
  }
  const lines = routed.selected.map((skill) => {
    const desc = skill.description.replace(/\s+/gu, " ").trim().slice(0, 140);
    return `- ${skill.id}: ${skill.name}${desc ? ` — ${desc}` : ""}`;
  });
  return {
    id: "skill-instructions",
    label: "Installed Skills",
    text: [
      `\n\nInstalled ORIN skill playbooks (${routed.totalCatalogSize} total; top ${routed.selected.length} matched for this turn). Call orin_read_skill with an id to read full steps, or orin_search_skills to find others:`,
      ...lines,
    ].join("\n"),
  };
}

function defaultAllowedRoots(dataDir: string): string[] {
  const roots = layerRoots({ dataDir });
  return [
    roots.bundled,
    roots.installed,
    join(dataDir, "skill-packs"),
    join(dataDir, "layers"),
    join(dataDir, "skills"),
  ].filter((root): root is string => typeof root === "string" && root.length > 0);
}

function normalizeForCompare(filePath: string): string {
  const resolved = resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isContainedInRoot(realRoot: string, realTarget: string): boolean {
  const rel = relative(normalizeForCompare(realRoot), normalizeForCompare(realTarget));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function readSkillSafely(
  filePath: string,
  roots: readonly string[],
  maxChars: number,
): { ok: true; text: string; truncated: boolean } | { ok: false; error: string } {
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    return { ok: false, error: "Skill file could not be read from disk." };
  }
  if (stat.isSymbolicLink()) {
    return { ok: false, error: "Refused: skill file cannot be a symbolic link." };
  }
  if (!stat.isFile()) {
    return { ok: false, error: "Refused: skill entry is not a regular file." };
  }
  if (stat.size > SKILL_FILE_MAX_BYTES) {
    return { ok: false, error: `Refused: skill file exceeds ${SKILL_FILE_MAX_BYTES} bytes.` };
  }

  let realTarget: string;
  try {
    realTarget = realpathSync(filePath);
  } catch {
    return { ok: false, error: "Skill file path could not be resolved." };
  }

  let inside = false;
  for (const root of roots) {
    try {
      const realRoot = realpathSync(root);
      if (isContainedInRoot(realRoot, realTarget)) {
        inside = true;
        break;
      }
    } catch {
      // Root directory does not exist yet; skip.
    }
  }
  if (!inside) {
    return { ok: false, error: "Refused: skill file resolves outside the trusted skill directories." };
  }

  let text: string;
  try {
    text = readFileSync(realTarget, "utf8");
  } catch {
    return { ok: false, error: "Failed to read skill file." };
  }
  if (text.length <= maxChars) return { ok: true, text, truncated: false };
  return {
    ok: true,
    text: `${text.slice(0, maxChars)}\n\n[Skill content truncated at ${maxChars} characters; ${text.length - maxChars} additional characters omitted.]`,
    truncated: true,
  };
}

function ok(text: string): SkillsToolResult {
  return { content: [{ type: "text", text }] };
}

function fail(text: string): SkillsToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

export async function skillsRpc(
  request: unknown,
  deps: SkillsRpcDeps = {},
): Promise<SkillsToolsList | SkillsToolResult> {
  const message =
    request !== null && typeof request === "object" && !Array.isArray(request)
      ? (request as { method?: unknown; params?: unknown })
      : {};

  if (message.method === "tools/list") {
    deps.assertActive?.();
    return { tools: SKILL_MCP_TOOL_DEFINITIONS, instructions: SKILLS_INSTRUCTIONS };
  }
  if (message.method !== "tools/call") {
    throw Object.assign(new Error("unsupported skills method"), { status: 400 });
  }

  const params =
    message.params !== null && typeof message.params === "object" && !Array.isArray(message.params)
      ? (message.params as { name?: unknown; arguments?: unknown })
      : {};
  const name = typeof params.name === "string" ? params.name : "";
  if (!SKILL_MCP_TOOL_NAMES.has(name)) {
    return fail(`Unknown skill tool: ${String(params.name)}.`);
  }
  const args =
    params.arguments !== null && typeof params.arguments === "object" && !Array.isArray(params.arguments)
      ? (params.arguments as Record<string, unknown>)
      : {};

  deps.assertActive?.();

  if (name === "orin_search_skills") {
    const query = typeof args.query === "string" ? args.query.slice(0, 200) : "";
    const role = typeof args.role === "string" ? args.role.slice(0, 80) : "";
    const layerId = typeof args.layer_id === "string" ? args.layer_id.slice(0, 80) : "";
    const limit = typeof args.limit === "number" && Number.isFinite(args.limit) ? args.limit : 10;
    const result = listSkillCatalog({
      loadSkills: deps.loadSkills,
      now: deps.now,
      query,
      role,
      layerId,
      limit,
    });
    return ok(JSON.stringify(result, null, 2));
  }

  // orin_read_skill
  const rawId = args.id;
  if (!isSafeSkillId(rawId)) {
    return fail("Invalid skill id. Pass an exact id from orin_search_skills (no '..' segments or backslashes).");
  }
  const catalog = loadCatalog(deps);
  const entry = catalog.byId.get(rawId);
  if (!entry) {
    return fail(`Skill "${rawId}" was not found. Call orin_search_skills to check available skill ids.`);
  }
  const dataDir = deps.dataDir ?? DATA_DIR;
  const roots = deps.allowedRoots ?? defaultAllowedRoots(dataDir);
  const maxChars = deps.maxReadChars ?? DEFAULT_MAX_SKILL_CHARS;
  const read = readSkillSafely(entry.file, roots, maxChars);
  deps.assertActive?.();
  if (!read.ok) return fail(read.error);
  return ok(`# ${entry.name}\n(id: ${entry.id} · pack: ${entry.layerId})\n\n${read.text}`);
}
