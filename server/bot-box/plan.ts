import { isAbsolute, join, relative } from "node:path";

export type BoxNet = "isolated" | "shared";

export interface BoxRequest {
  command: string;
  args: readonly string[];
  cwd?: string;
  env: Record<string, string | undefined>;
  allowEnv?: readonly string[];
  rw?: readonly string[];
  ro?: readonly string[];
  net?: BoxNet;
  botId?: string;
  botThreads?: boolean;
  home?: string;
  shared?: ReadonlyArray<{ source: string; target: string }>;
  signInFolders?: ReadonlyArray<{ source: string; target: string }>;
  configured?: boolean;
  relay?: string;
  threadId?: string;
  conversationFolder?: string;
  conversationBot?: string;
  engine?: string;
}

export interface BoxPlan {
  mounts: unknown[];
  options: string[];
  net: BoxNet;
  writable: string[];
  botId: string | null;
}

export const RELAY_SOCKET_NAME = "relay";

export function under(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function boxUploadsDir(dataDir: string, botId: string, threadId: string): string {
  return join(dataDir, "task-workspaces", botId, threadId, "uploads");
}
