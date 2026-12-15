// Turns a layer's tool declarations into data a host can mount: MCP server
// descriptors and CLI bridge descriptors. Nothing here starts a process; the
// host decides how to spawn or bridge each entry.
import type { CompiledPermissions } from "./permissions.ts";
import type { LayerManifest } from "./schema.ts";

export interface CliBridgeDescriptor {
  kind: "cli";
  name: string;
  entry?: string;
  scopes: string[];
}

export interface McpServerDescriptor {
  kind: "mcp";
  name: string;
  transport: "stdio" | "http" | "sse";
  entry?: string;
  scopes: string[];
}

export type LayerToolDescriptor = CliBridgeDescriptor | McpServerDescriptor;

export interface LayerToolSurface {
  layerId: string;
  descriptors: LayerToolDescriptor[];
  mcpServers: McpServerDescriptor[];
  cliBridges: CliBridgeDescriptor[];
}

export interface DescribeToolsOptions {
  /** When given, its tool scopes replace the manifest's and ungranted tools are dropped. */
  permissions?: CompiledPermissions;
  /** Tool names the bot may expose; absent means every tool. */
  allowedTools?: Iterable<string>;
}

function mcpTransport(transport: string | undefined): McpServerDescriptor["transport"] | undefined {
  switch (transport) {
    case "mcp":
    case "stdio":
      return "stdio";
    case "http":
      return "http";
    case "sse":
      return "sse";
    default:
      return undefined;
  }
}

export function describeLayerTools(layer: LayerManifest, options: DescribeToolsOptions = {}): LayerToolSurface {
  const allowed = options.allowedTools === undefined ? undefined : new Set(options.allowedTools);
  const descriptors: LayerToolDescriptor[] = [];

  for (const tool of layer.tools) {
    if (allowed && !allowed.has(tool.name)) continue;
    const scopes = options.permissions?.toolScopes[tool.name] ?? tool.scopes;
    if (options.permissions && scopes.length === 0) continue;
    const entry = tool.entry;
    const transport = mcpTransport(tool.transport);
    if (transport) {
      descriptors.push({
        kind: "mcp",
        name: tool.name,
        transport,
        ...(entry === undefined ? {} : { entry }),
        scopes: [...scopes],
      });
    } else {
      descriptors.push({
        kind: "cli",
        name: tool.name,
        ...(entry === undefined ? {} : { entry }),
        scopes: [...scopes],
      });
    }
  }

  return {
    layerId: layer.id,
    descriptors,
    mcpServers: descriptors.filter((descriptor): descriptor is McpServerDescriptor => descriptor.kind === "mcp"),
    cliBridges: descriptors.filter((descriptor): descriptor is CliBridgeDescriptor => descriptor.kind === "cli"),
  };
}
