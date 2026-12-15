import { Blocks, type LucideIcon } from "lucide-react";

import type { LocaleKey } from "@/locales";
import { POSTIZ_SERVER } from "../../shared/postiz";

export interface HostedMcpApp {
  /** The card's id (`data-app-tile`) and the name the server is added under (then `-2`, `-3`…): a valid server name. */
  readonly id: string;
  /** The service's own name, never translated. */
  readonly label: string;
  /** Its official hosted MCP endpoint. A server is this app only at exactly this address, over streamable HTTP. */
  readonly url: string;
  /** A service with no browser sign-in takes a key the person pastes, sent as `Authorization: Bearer`; `url` is where
   * they make one. Without it the card signs in with browser OAuth. */
  readonly key?: { readonly url: string };
  /** Its licensed logo, or a neutral lucide glyph when the service publishes none we may ship. */
  readonly icon: { readonly image: string } | { readonly glyph: LucideIcon };
  readonly description: LocaleKey;
  /** What signing in grants, and who owns the service's own approvals. Shown on the card and on the server's row. */
  readonly notice: LocaleKey;
  /** Search words besides the label and the description. */
  readonly keywords: string;
}

/** Hosted MCP apps surfaced in ORIN: strictly Composio Connect (plus LinkedIn MCP & direct SMTP/IMAP). */
export const HOSTED_MCP_APPS: readonly HostedMcpApp[] = [
  {
    id: "composio-connect",
    label: "Composio Connect",
    url: "https://connect.composio.dev/mcp",
    icon: { glyph: Blocks },
    description: "composioConnect.description",
    notice: "composioConnect.notice",
    keywords: "composio connect email gmail outlook mcp oauth",
  },
];

export type HostedApp = HostedMcpApp;
export type HostedMcpAppId = string;

export type HostedConnections = Readonly<Record<HostedMcpAppId, boolean>>;

interface ServerAddress {
  type?: string;
  url?: string;
}

export function hostedMcpApp(server: ServerAddress): HostedApp | undefined {
  if (server.type !== "http" || !server.url) return undefined;
  let address: URL;
  try {
    address = new URL(server.url);
  } catch {
    return undefined;
  }
  if (address.search || address.hash || address.username || address.password) return undefined;
  return HOSTED_MCP_APPS.find((app) => {
    const own = new URL(app.url);
    return address.origin === own.origin && (address.pathname === own.pathname || address.pathname === `${own.pathname}/`);
  });
}

export function hostedServerName(app: HostedMcpApp, servers: ReadonlyArray<{ name: string }>): string {
  const names = new Set(servers.map((server) => server.name));
  let name: string = app.id;
  for (let suffix = 2; names.has(name); suffix++) name = `${app.id}-${suffix}`;
  return name;
}

export const HOSTED_KEY_HEADER = "Authorization";

export function hostedConnections(
  servers: ReadonlyArray<ServerAddress & { enabled: boolean; auth?: "signed-in" | "needs-sign-in"; headerKeys?: readonly string[] }>,
): HostedConnections {
  const holdsKey = (server: (typeof servers)[number]) =>
    server.headerKeys?.some((name) => name.toLowerCase() === HOSTED_KEY_HEADER.toLowerCase()) === true;
  return Object.fromEntries(
    HOSTED_MCP_APPS.map((app) => [
      app.id,
      servers.some((server) => hostedMcpApp(server) === app && server.enabled && (app.key ? holdsKey(server) : server.auth === "signed-in")),
    ]),
  ) as HostedConnections;
}

export function ownMcpServer(server: ServerAddress & { name: string }): boolean {
  return server.url === undefined || !(hostedMcpApp(server) || server.name === POSTIZ_SERVER);
}

export function mcpServerConnected(server: { enabled: boolean; auth?: "signed-in" | "needs-sign-in" }): boolean {
  return server.enabled && server.auth !== "needs-sign-in";
}
