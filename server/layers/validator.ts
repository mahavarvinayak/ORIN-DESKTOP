import { existsSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

import { isPinnedValue, layerManifestSchema, type LayerManifest } from "./schema.ts";

export interface LayerIssue {
  path: string;
  message: string;
}

export interface LayerValidation {
  ok: boolean;
  errors: LayerIssue[];
  warnings: LayerIssue[];
}

export interface ValidateLayerOptions {
  /** The layer package directory; skill paths are resolved and checked against it. */
  layerDir?: string;
  /** Ids already registered elsewhere, so a duplicate id is reported. */
  existingIds?: Iterable<string>;
}

const PATH_SAFE_ID = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const SPDX_TOKEN = /^[A-Za-z0-9][A-Za-z0-9.+-]*$/;
const SPDX_OPERATORS = new Set(["AND", "OR", "WITH"]);
const LICENSE_PLACEHOLDERS = /^(?:tbd|unknown|none|noassertion)$/i;

export function isPathSafeLayerId(id: string): boolean {
  return PATH_SAFE_ID.test(id) && !WINDOWS_RESERVED.test(id);
}

/** True for a well-formed SPDX expression such as `MIT`, `Apache-2.0` or `MIT OR Apache-2.0`. */
export function isSpdxShaped(expression: string): boolean {
  const tokens = expression
    .replace(/[()]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;
  let expectLicense = true;
  for (const token of tokens) {
    if (SPDX_OPERATORS.has(token)) {
      if (expectLicense) return false;
      expectLicense = true;
      continue;
    }
    if (!expectLicense || !SPDX_TOKEN.test(token)) return false;
    expectLicense = false;
  }
  return !expectLicense;
}

// SPDX and casual spellings of the same family: GPLv2, GPL-2.0, AGPLv3,
// AGPL-3.0, LGPLv2.1. Canonicalize to `GPL-<major>` before the family check.
function canonicalGplSpelling(expression: string): string {
  return expression.replace(/\b((?:A|L)?GPL)[- ]?v?(\d)/gi, "$1-$2");
}

function isGplFamily(expression: string): boolean {
  return canonicalGplSpelling(expression)
    .split(/[^A-Za-z0-9.+-]+/)
    .some((token) => /^(?:A|L)?GPL(?:-|$)/i.test(token));
}

function isInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function validateLayerManifest(
  input: unknown,
  options: ValidateLayerOptions = {},
): LayerValidation {
  const errors: LayerIssue[] = [];
  const warnings: LayerIssue[] = [];

  const parsed = layerManifestSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push({ path: issue.path.join(".") || "(root)", message: issue.message });
    }
    return { ok: false, errors, warnings };
  }

  const layer: LayerManifest = parsed.data;

  if (!isPathSafeLayerId(layer.id)) {
    errors.push({ path: "id", message: `id "${layer.id}" is not path-safe` });
  }
  if (options.existingIds && new Set(options.existingIds).has(layer.id)) {
    errors.push({ path: "id", message: `id "${layer.id}" is already registered` });
  }

  const license = layer.source.license.trim();
  if (LICENSE_PLACEHOLDERS.test(license)) {
    errors.push({ path: "source.license", message: `"${license}" is not a real SPDX license` });
  } else if (!isSpdxShaped(license)) {
    errors.push({
      path: "source.license",
      message: `"${license}" is not an SPDX license expression`,
    });
  }
  if (isGplFamily(license) && layer.runtime?.isolation !== "subprocess") {
    errors.push({
      path: "runtime.isolation",
      message: "GPL-family layers must run with isolation subprocess",
    });
  }

  if (layer.kind === "engine" || layer.kind === "mcp") {
    if (!layer.runtime) {
      errors.push({ path: "runtime", message: `${layer.kind} layers require a runtime` });
    } else if (layer.runtime.type === "none") {
      errors.push({
        path: "runtime.type",
        message: `${layer.kind} layers cannot use runtime type none`,
      });
    }
  }
  if (layer.runtime) {
    if (layer.runtime.isolation === "venv" && !layer.runtime.venv) {
      errors.push({
        path: "runtime.venv",
        message: "runtime.venv is required when isolation is venv",
      });
    }
    if (layer.runtime.type !== "none" && !layer.runtime.version) {
      errors.push({
        path: "runtime.version",
        message: "runtime.version is required for a real runtime",
      });
    }
  }

  layer.skills.forEach((skill, index) => {
    const path = `skills.${index}`;
    if (!options.layerDir) {
      warnings.push({ path, message: "skill file not checked: no layer directory given" });
      return;
    }
    const target = resolve(options.layerDir, skill);
    if (!isInside(options.layerDir, target)) {
      errors.push({ path, message: `skill path "${skill}" escapes the layer directory` });
      return;
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      errors.push({ path, message: `skill file "${skill}" does not exist` });
    }
  });

  const toolNames = new Set<string>();
  layer.tools.forEach((tool, index) => {
    const path = `tools.${index}`;
    if (tool.scopes.length === 0) {
      errors.push({ path: `${path}.scopes`, message: "tool must declare at least one scope" });
    }
    if (toolNames.has(tool.name)) {
      errors.push({ path: `${path}.name`, message: `tool name "${tool.name}" is duplicated` });
    }
    toolNames.add(tool.name);
  });

  const engineIds = new Set<string>();
  layer.engines.forEach((engine, index) => {
    const path = `engines.${index}`;
    if (engineIds.has(engine.id)) {
      errors.push({ path: `${path}.id`, message: `engine id "${engine.id}" is duplicated` });
    }
    engineIds.add(engine.id);
    if (!isPinnedValue(engine.executable)) {
      warnings.push({ path: `${path}.executable`, message: "executable is still TBD" });
    }
  });

  return { ok: errors.length === 0, errors, warnings };
}
