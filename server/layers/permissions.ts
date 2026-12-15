// A manifest states the most a layer may do; a bot scope states the most the
// bot may do. Compiled permissions are the intersection, so neither side can
// widen the other: a bot cannot grant a host or path the layer never asked for,
// and a layer cannot reach past what the bot was given.
import { homedir } from "node:os";
import { posix } from "node:path";

import type { LayerManifest } from "./schema.ts";

export type FsAccess = "read" | "write";

export interface FsPathRule {
  access: FsAccess;
  /** Forward-slash normalized path without a trailing separator. */
  path: string;
  raw: string;
}

export interface BotScope {
  /** Tool scope selectors, e.g. "network:public"; "network:*" matches every network scope. */
  scopes?: string[];
  network?: string[];
  filesystem?: string[];
  secrets?: string[];
}

export interface CompiledPermissions {
  layerId: string;
  /** Tool name to the scopes that survived the intersection. */
  toolScopes: Record<string, string[]>;
  networkAllowlist: string[];
  filesystem: FsPathRule[];
  secrets: string[];
}

export function normalizeHost(raw: string): string | undefined {
  let host = raw.trim().toLowerCase();
  if (!host) return undefined;
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  host = host.split("/")[0] ?? "";
  host = host.replace(/:\d+$/, "").replace(/\.$/, "").replace(/^\*\./, "");
  return host || undefined;
}

/** Exact host or a subdomain of an allowed host. */
export function isHostAllowed(host: string, allowlist: Iterable<string>): boolean {
  for (const allowed of allowlist) {
    if (host === allowed || host.endsWith(`.${allowed}`)) return true;
  }
  return false;
}

export function parseFsRule(raw: string): FsPathRule | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const colon = trimmed.indexOf(":");
  let access: FsAccess = "read";
  let path = trimmed;
  if (colon > 0) {
    const prefix = trimmed.slice(0, colon).toLowerCase();
    if (prefix === "read" || prefix === "write") {
      access = prefix;
      path = trimmed.slice(colon + 1);
    }
  }
  const normalized = normalizeFsPath(path);
  if (!normalized) return undefined;
  return { access, path: normalized, raw: trimmed };
}

function normalizeFsPath(path: string): string | undefined {
  const slashed = path.trim().replace(/\\/g, "/");
  if (!slashed) return undefined;
  const normalized = posix.normalize(slashed);
  const stripped = normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
  if (!stripped || stripped === ".") return undefined;
  return stripped;
}

// A rule may spell the home directory as "~" while another rule spells it
// absolutely; both sides must expand the same way before they are compared.
function expandHome(path: string): string {
  if (path !== "~" && !path.startsWith("~/")) return path;
  const home = posix.normalize(homedir().replace(/\\/g, "/"));
  return path === "~" ? home : `${home}/${path.slice(2)}`;
}

function pathCovers(base: string, target: string): boolean {
  const from = expandHome(base);
  const to = expandHome(target);
  if (to === from) return true;
  const prefix = from.endsWith("/") ? from : `${from}/`;
  if (!to.startsWith(prefix)) return false;
  return !to.slice(prefix.length).split("/").includes("..");
}

/** Write implies read at the filesystem; read never implies write. */
function ruleGrants(rule: FsPathRule, needed: FsPathRule): boolean {
  const accessOk = rule.access === "write" || needed.access === "read";
  return accessOk && pathCovers(rule.path, needed.path);
}

function scopeAllowed(scope: string, allowed: Set<string>): boolean {
  if (allowed.has(scope)) return true;
  const colon = scope.indexOf(":");
  return colon > 0 && allowed.has(`${scope.slice(0, colon)}:*`);
}

function unique(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

function intersectScopes(scopes: string[], allowed: string[] | undefined): string[] {
  if (allowed === undefined) return [...scopes];
  const set = new Set(allowed);
  return scopes.filter((scope) => scopeAllowed(scope, set));
}

function intersectHosts(hosts: string[], allowed: string[] | undefined): string[] {
  if (allowed === undefined) return hosts;
  return hosts.filter((host) => isHostAllowed(host, allowed));
}

function intersectFilesystem(rules: FsPathRule[], allowed: string[] | undefined): FsPathRule[] {
  if (allowed === undefined) return rules;
  const grants = allowed.map(parseFsRule).filter((rule): rule is FsPathRule => rule !== undefined);
  return rules.filter((needed) => grants.some((grant) => ruleGrants(grant, needed)));
}

function intersectSecrets(secrets: string[], allowed: string[] | undefined): string[] {
  if (allowed === undefined) return [...secrets];
  const set = new Set(allowed);
  return secrets.filter((secret) => set.has(secret));
}

export function compileLayerPermissions(layer: LayerManifest, bot?: BotScope): CompiledPermissions {
  const toolScopes: Record<string, string[]> = {};
  for (const tool of layer.tools) {
    toolScopes[tool.name] = intersectScopes(tool.scopes, bot?.scopes);
  }
  const network = unique(
    layer.permissions.network
      .map(normalizeHost)
      .filter((host): host is string => host !== undefined),
  );
  const filesystem = layer.permissions.filesystem
    .map(parseFsRule)
    .filter((rule): rule is FsPathRule => rule !== undefined);
  return {
    layerId: layer.id,
    toolScopes,
    networkAllowlist: intersectHosts(network, bot?.network),
    filesystem: intersectFilesystem(filesystem, bot?.filesystem),
    secrets: intersectSecrets(layer.permissions.secrets, bot?.secrets),
  };
}

export function intersectPermissions(permissions: CompiledPermissions, bot: BotScope): CompiledPermissions {
  const toolScopes: Record<string, string[]> = {};
  for (const [name, scopes] of Object.entries(permissions.toolScopes)) {
    toolScopes[name] = intersectScopes(scopes, bot.scopes);
  }
  return {
    layerId: permissions.layerId,
    toolScopes,
    networkAllowlist: intersectHosts(permissions.networkAllowlist, bot.network),
    filesystem: intersectFilesystem(permissions.filesystem, bot.filesystem),
    secrets: intersectSecrets(permissions.secrets, bot.secrets),
  };
}
