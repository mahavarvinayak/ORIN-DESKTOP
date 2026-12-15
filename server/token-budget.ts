// Token accounting for the prompt sections ORIN assembles. A provider's own usage count wins when it is
// available; otherwise a section is costed at roughly four characters per token, the same rule the engines use.

export type ContextSection = "system" | "skills" | "tools" | "history";

/** A provider's reported usage, under the names the engines and the usage ledger use. */
export interface ProviderUsage {
  promptTokens?: number;
  inputTokens?: number;
  completionTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export const CHARS_PER_TOKEN = 4;

function usableTokens(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.ceil(value) : undefined;
}

/** Tokens for `text`: the provider's count when `usage` carries one, else about one token per four characters. */
export function estimateTokens(text: string, usage?: ProviderUsage | number | null): number {
  if (typeof usage === "number") return usableTokens(usage) ?? Math.ceil(text.length / CHARS_PER_TOKEN);
  if (usage) {
    return usableTokens(usage.promptTokens) ?? usableTokens(usage.inputTokens) ?? usableTokens(usage.totalTokens)
      ?? Math.ceil(text.length / CHARS_PER_TOKEN);
  }
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** The order sections go into the prompt, so the cacheable prefix does not move when history changes. */
export const SECTION_ORDER: readonly ContextSection[] = ["system", "tools", "skills", "history"];

/** Higher is kept longer: when the total is over, the lowest priority is trimmed first. */
export const SECTION_PRIORITY: Record<ContextSection, number> = {
  system: 100,
  tools: 80,
  skills: 60,
  history: 20,
};

export const DEFAULT_SECTION_CAPS: Record<ContextSection, number> = {
  system: 6_000,
  tools: 8_000,
  skills: 1_600,
  history: 12_000,
};

export const DEFAULT_TOTAL_CAP = 20_000;

export interface ContextBudgetOptions {
  caps?: Partial<Record<ContextSection, number>>;
  total?: number;
}

export interface ContextEntryOptions {
  priority?: number;
  usage?: ProviderUsage | number | null;
}

export interface FittedContextSection {
  section: ContextSection;
  content: string;
  tokens: number;
  originalTokens: number;
  trimmed: boolean;
}

export interface FittedContext {
  text: string;
  /** The cacheable part: every section but history, in SECTION_ORDER. */
  prefix: string;
  sections: FittedContextSection[];
  tokens: number;
  cap: number;
}

interface Entry {
  section: ContextSection;
  content: string;
  priority: number;
  tokens: number;
  index: number;
}

/** The longest prefix of `text` that costs at most `maxTokens`, trimmed at a character boundary. */
export function trimToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return "";
  if (estimateTokens(text) <= maxTokens) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (estimateTokens(text.slice(0, middle)) <= maxTokens) low = middle;
    else high = middle - 1;
  }
  return text.slice(0, low).trimEnd();
}

/** Items with a description, each trimmed in turn until the list's descriptions fit `tokenBudget`; an item keeps its
 * other fields, and a list already under budget comes back untouched. */
export function trimDescriptions<T extends { description?: string }>(items: readonly T[], tokenBudget: number): T[] {
  let remaining = Math.max(0, tokenBudget);
  return items.map((item) => {
    const description = item.description ?? "";
    const tokens = estimateTokens(description);
    if (tokens <= remaining) {
      remaining -= tokens;
      return item;
    }
    const kept = trimToTokens(description, remaining);
    remaining = Math.max(0, remaining - estimateTokens(kept));
    return kept === description ? item : Object.assign({}, item, { description: kept });
  });
}

/** Prompt sections under per-section caps and a total cap. Sections keep their canonical order in the output, and the
 * lowest priority content is trimmed first, so a stable prefix stays byte-identical between turns. */
export class ContextBudget {
  private readonly caps: Record<ContextSection, number>;
  private readonly total: number;
  private readonly entries: Entry[] = [];

  constructor(options: ContextBudgetOptions = {}) {
    this.caps = { ...DEFAULT_SECTION_CAPS };
    for (const section of SECTION_ORDER) {
      const cap = options.caps?.[section];
      if (cap !== undefined) this.caps[section] = cap;
    }
    this.total = options.total ?? DEFAULT_TOTAL_CAP;
  }

  add(section: ContextSection, content: string, options: ContextEntryOptions = {}): this {
    if (!content) return this;
    this.entries.push({
      section,
      content,
      priority: options.priority ?? SECTION_PRIORITY[section],
      tokens: estimateTokens(content, options.usage),
      index: this.entries.length,
    });
    return this;
  }

  fit(): FittedContext {
    const fitted = this.entries.map((entry) => ({ ...entry, originalTokens: entry.tokens }));

    for (const section of SECTION_ORDER) {
      let remaining = Math.max(0, this.caps[section]);
      const inSection = fitted.filter((entry) => entry.section === section)
        .sort((a, b) => b.priority - a.priority || a.index - b.index);
      for (const entry of inSection) {
        entry.content = trimToTokens(entry.content, Math.min(entry.tokens, remaining));
        entry.tokens = estimateTokens(entry.content);
        remaining = Math.max(0, remaining - entry.tokens);
      }
    }

    let used = fitted.reduce((sum, entry) => sum + entry.tokens, 0);
    if (used > this.total) {
      const trimOrder = fitted.filter((entry) => entry.tokens > 0)
        .sort((a, b) => a.priority - b.priority || b.index - a.index);
      for (const entry of trimOrder) {
        if (used <= this.total) break;
        const keep = Math.max(0, entry.tokens - (used - this.total));
        entry.content = trimToTokens(entry.content, keep);
        const next = estimateTokens(entry.content);
        used -= entry.tokens - next;
        entry.tokens = next;
      }
    }

    const kept = fitted.filter((entry) => entry.tokens > 0)
      .sort((a, b) => SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section) || a.index - b.index);
    const sections = kept.map((entry) => ({
      section: entry.section,
      content: entry.content,
      tokens: entry.tokens,
      originalTokens: entry.originalTokens,
      trimmed: entry.tokens < entry.originalTokens,
    }));
    return {
      text: sections.map((entry) => entry.content).join(""),
      prefix: sections.filter((entry) => entry.section !== "history").map((entry) => entry.content).join(""),
      sections,
      tokens: sections.reduce((sum, entry) => sum + entry.tokens, 0),
      cap: this.total,
    };
  }
}
