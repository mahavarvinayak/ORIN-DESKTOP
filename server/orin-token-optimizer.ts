/**
 * ORIN Token Optimizer
 *
 * Cuts wasted LLM token spend across multi-agent turns via:
 * 1. Top-K Skill Injection Budget (caps 334 skills -> <= 6 skills / 4,800 chars)
 * 2. Tool-Output Compaction (strips verbose HTML/JSON noise before re-injection)
 * 3. Sliding Context Window (keeps recent high-signal turns + compact older recap)
 * 4. Task Complexity Tiering (routes lightweight turns to fast/low-cost models)
 */

import type { SkillDescriptor } from "./orin-skill-router.ts";

export interface TokenBudgetOptions {
  maxSkills?: number;
  maxSkillChars?: number;
  maxToolOutputChars?: number;
  maxHistoryTurns?: number;
}

export interface TokenOptimizationReport {
  estimatedInputTokensBefore: number;
  estimatedInputTokensAfter: number;
  estimatedTokensSaved: number;
  savingsPercent: number;
  recommendedTier: "fast" | "balanced" | "reasoning";
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Formats only the routed top-K skills under a strict character budget.
 */
export function buildCompactSkillPrompt(
  routedSkills: readonly SkillDescriptor[],
  options: Pick<TokenBudgetOptions, "maxSkills" | "maxSkillChars"> = {},
): string {
  const maxSkills = options.maxSkills ?? 6;
  const maxChars = options.maxSkillChars ?? 4800;
  const lines: string[] = ["[ORIN ACTIVE SKILLS — TOP-K ROUTED]"];
  let used = lines[0].length;

  for (const skill of routedSkills.slice(0, maxSkills)) {
    const entry = `- ${skill.name} (${skill.id}): ${skill.description.trim()}`;
    if (used + entry.length + 1 > maxChars) break;
    lines.push(entry);
    used += entry.length + 1;
  }
  return lines.join("\n");
}

/**
 * Compacts verbose tool output (scrapes, large JSON arrays, raw HTML) before feeding back to an LLM.
 */
export function compactToolPayload(raw: string, maxChars = 3200): string {
  const cleaned = raw
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  const head = cleaned.slice(0, Math.floor(maxChars * 0.72));
  const tail = cleaned.slice(-Math.floor(maxChars * 0.2));
  const omitted = cleaned.length - head.length - tail.length;
  return `${head}\n\n[...ORIN Token Optimizer compacted ${omitted} chars...]\n\n${tail}`;
}

export interface ChatTurn {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

/**
 * Applies a sliding context window while preserving the system prompt and summarizing older turns.
 */
export function optimizeHistoryWindow(
  turns: readonly ChatTurn[],
  maxRecentTurns = 10,
): ChatTurn[] {
  const systemTurns = turns.filter((t) => t.role === "system");
  const dialogTurns = turns.filter((t) => t.role !== "system");

  if (dialogTurns.length <= maxRecentTurns) {
    return [...systemTurns, ...dialogTurns];
  }

  const older = dialogTurns.slice(0, dialogTurns.length - maxRecentTurns);
  const recent = dialogTurns.slice(-maxRecentTurns);

  const digest = older
    .map((t) => `${t.role.toUpperCase()}: ${t.content.replace(/\s+/g, " ").slice(0, 120)}`)
    .join(" | ")
    .slice(0, 1400);

  return [
    ...systemTurns,
    { role: "system", content: `[ORIN COMPACTED EARLIER CONTEXT (${older.length} turns)]: ${digest}` },
    ...recent,
  ];
}

/**
 * Recommends which model tier should handle a turn so simple tasks don't burn flagship tokens.
 */
export function recommendModelTier(prompt: string, roleId?: string): "fast" | "balanced" | "reasoning" {
  const text = prompt.toLowerCase();
  const fastSignals = ["status", "count", "list", "check", "dedupe", "format", "csv", "stage", "ping", "verify"];
  const reasoningSignals = ["strategy", "architect", "orchestrate", "campaign plan", "debug", "root cause", "multi-step", "icp framework"];

  if (roleId?.includes("chief") || reasoningSignals.some((k) => text.includes(k)) || prompt.length > 900) {
    return "reasoning";
  }
  if (roleId?.includes("crm") || (prompt.length < 220 && fastSignals.some((k) => text.includes(k)))) {
    return "fast";
  }
  return "balanced";
}

export function measureTokenSavings(params: {
  fullCatalogChars: number;
  compactSkillPrompt: string;
  rawHistoryChars: number;
  optimizedHistoryChars: number;
  prompt: string;
  roleId?: string;
}): TokenOptimizationReport {
  const before = Math.ceil((params.fullCatalogChars + params.rawHistoryChars) / 4);
  const after = Math.ceil((params.compactSkillPrompt.length + params.optimizedHistoryChars) / 4);
  const saved = Math.max(0, before - after);
  const pct = before > 0 ? Math.round((saved / before) * 100) : 0;
  return {
    estimatedInputTokensBefore: before,
    estimatedInputTokensAfter: after,
    estimatedTokensSaved: saved,
    savingsPercent: pct,
    recommendedTier: recommendModelTier(params.prompt, params.roleId),
  };
}
