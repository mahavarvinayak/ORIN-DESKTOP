/** Codex starts every MCP server from one shared environment, so each harness family needs its own token variable. */
export function harnessMcpTokenEnv(kind: "browser" | "computer" | "data" | "email" | "device" | "engines" | "skills"): string {
  return `ORIN_MCP_TOKEN_${kind.toUpperCase()}`;
}
