// What a mounted layer may add to the bot's box: the hosts it may reach, the paths it may read or write and the names
// (never the values) of the secrets it may ask the host for. Every entry is the layer's compiled permission intersected
// again with the bot scope, so neither a manifest nor a bot can widen the other.
import type { LayerMcpServer } from "./expose.ts";
import { intersectPermissions, type BotScope, type FsPathRule } from "./permissions.ts";

/** Environment names the mount adds to a layer tool's process. Each value is a JSON array; secret values are never
 * included, only their names. */
export const LAYER_BOX_ENV = {
  network: "MCP_LAYER_NETWORK_ALLOWLIST",
  read: "MCP_LAYER_READ_PATHS",
  write: "MCP_LAYER_WRITE_PATHS",
  secrets: "MCP_LAYER_SECRET_NAMES",
} as const;

/** The paths and names one bot's layer tools may use. */
export interface LayerBoxEnvironment {
  /** Hosts the box may reach: an exact host or a subdomain of one. */
  network: string[];
  /** Paths the box may read. */
  read: string[];
  /** Paths the box may write; a write path is also readable. */
  write: string[];
  /** Secret names the box may ask the host for. Values never cross this boundary. */
  secretNames: string[];
  /** `env` additions for a layer tool's process, as JSON arrays. */
  env: Record<string, string>;
}

/** An environment name, never a value: a manifest that puts a key in `secrets` loses it here. */
const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A normalized rule that still climbs (`../x`) would leave every grant it is compared against; drop it. */
function containedPath(rule: FsPathRule): string | undefined {
  const path = rule.path;
  if (!path || path === "." || path.includes("\0") || /[\r\n]/.test(path)) return undefined;
  if (path.split("/").includes("..")) return undefined;
  return path;
}

function collect(target: string[], seen: Set<string>, values: Iterable<string>): void {
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    target.push(value);
  }
}

export function layerBoxEnvironment(mountedServers: readonly LayerMcpServer[], botScope?: BotScope): LayerBoxEnvironment {
  const network: string[] = [];
  const read: string[] = [];
  const write: string[] = [];
  const secretNames: string[] = [];
  const seen = {
    network: new Set<string>(),
    read: new Set<string>(),
    write: new Set<string>(),
    secrets: new Set<string>(),
  };

  for (const server of mountedServers) {
    const permissions = botScope === undefined ? server.permissions : intersectPermissions(server.permissions, botScope);
    // A tool whose scopes the bot scope emptied contributes no host, path or secret either.
    if (botScope?.scopes !== undefined) {
      const scopes = permissions.toolScopes[server.tool];
      if (scopes === undefined || scopes.length === 0) continue;
    }
    collect(network, seen.network, permissions.networkAllowlist);
    for (const rule of permissions.filesystem) {
      const path = containedPath(rule);
      if (path === undefined) continue;
      if (rule.access === "write") collect(write, seen.write, [path]);
      else collect(read, seen.read, [path]);
    }
    collect(secretNames, seen.secrets, permissions.secrets.filter((name) => SECRET_NAME.test(name)));
  }

  const env: Record<string, string> = {};
  if (network.length) env[LAYER_BOX_ENV.network] = JSON.stringify(network);
  if (read.length) env[LAYER_BOX_ENV.read] = JSON.stringify(read);
  if (write.length) env[LAYER_BOX_ENV.write] = JSON.stringify(write);
  if (secretNames.length) env[LAYER_BOX_ENV.secrets] = JSON.stringify(secretNames);
  return { network, read, write, secretNames, env };
}
