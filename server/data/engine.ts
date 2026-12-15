import { createRequire } from "node:module";
import { dirname } from "node:path";

export function duckdbDirectory(): string {
  return dirname(createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk"));
}

export function nativeRequire() {
  return createRequire(import.meta.url);
}
