// Turns enabled layers into the MCP servers a bot's turn can mount. A layer's
// manifest is the ceiling and the bot scope can only narrow it: the two are
// intersected through permissions.ts before any tool is exposed.
import type { McpServerSpec } from "../contracts.ts";
import { compileLayerPermissions, type BotScope, type CompiledPermissions } from "./permissions.ts";
import type { LayerRegistry } from "./registry.ts";
import { describeLayerTools, type LayerToolDescriptor } from "./tools.ts";

/** A CLI tool's entry, run behind an MCP shim by the host. */
export interface LayerCliBridge {
  entry: string;
}

/** One layer tool as the harness mounts it, under a name no other layer can claim. */
export interface LayerMcpServer {
  /** `layer-<layerId>-<toolName>`; the prefix keeps two layers' same-named tools apart. */
  name: string;
  /** The layer that declared the tool, for ownership and attribution. */
  layerId: string;
  /** The tool name the layer declared, before namespacing. */
  tool: string;
  /** The server the harness mounts. */
  spec: McpServerSpec;
  /** Set when the layer tool is a CLI entry rather than an MCP transport. */
  bridge?: LayerCliBridge;
  /** The tool's scopes after the manifest and the bot scope are intersected. */
  scopes: string[];
  /** The whole compiled permission set, so the host can also enforce hosts, paths and secrets. */
  permissions: CompiledPermissions;
}

function mountSpec(descriptor: LayerToolDescriptor, entry: string): McpServerSpec {
  if (descriptor.kind === "mcp" && descriptor.transport !== "stdio") {
    return { type: descriptor.transport, url: entry, headers: {} };
  }
  return { command: entry, args: [], env: {} };
}

/**
 * Every tool of every enabled layer, namespaced and scoped to `botScope`.
 * A tool with nothing to start or bridge is left out, as is one whose scopes
 * the bot scope emptied. Two layers whose namespaced names collide are an
 * error: mounting one would silently shadow the other.
 */
export function layerMcpServers(registry: LayerRegistry, botScope?: BotScope): LayerMcpServer[] {
  const servers: LayerMcpServer[] = [];
  const owners = new Map<string, string>();

  for (const registered of registry.enabled()) {
    const layer = registered.layer;
    const permissions = compileLayerPermissions(layer.manifest, botScope);
    for (const descriptor of describeLayerTools(layer.manifest, { permissions }).descriptors) {
      const entry = descriptor.entry;
      if (entry === undefined) continue;
      const name = `layer-${layer.manifest.id}-${descriptor.name}`;
      const owner = owners.get(name);
      if (owner !== undefined) {
        throw new Error(`layer tool "${name}" from layer "${layer.manifest.id}" is already exposed by layer "${owner}"`);
      }
      owners.set(name, layer.manifest.id);
      servers.push({
        name,
        layerId: layer.manifest.id,
        tool: descriptor.name,
        spec: mountSpec(descriptor, entry),
        ...(descriptor.kind === "cli" ? { bridge: { entry } } : {}),
        scopes: [...descriptor.scopes],
        permissions,
      });
    }
  }

  return servers;
}
