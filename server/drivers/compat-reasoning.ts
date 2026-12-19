import { isModelVariant, type ModelCatalog, type ModelVariantOption } from "../contracts.ts";

export type ReasoningWire = "flat" | "nested";
export interface ReasoningChoices {
  choices: ModelVariantOption[];
  wire?: ReasoningWire;
  inferred?: boolean;
}

const toChoices = (ids: readonly string[]): ModelVariantOption[] => ids.map((id) => ({ id, label: id }));
const STANDARD_INFERRED_CHOICES = toChoices(["low", "medium", "high"]);
const BINARY_INFERRED_CHOICES = toChoices(["off", "on"]);
const NON_REASONING_RE = /^(?:o1-(?:mini|preview)|gpt-3\.5|gpt-4(?:o|\.1|-|$)|gpt-[\d.]+-chat(?:$|[-_.])|gemini-1\.|gemini-2\.0-flash(?!-thinking)|qwen2(?:\.5)?|qwen3(?:-coder|.*-instruct)|llama-?[34]|mistral-|gemma-|deepseek-chat$|deepseek-v3(?!.*(?:r1|reasoner|thinking))|kimi-k2-instruct|grok-3(?!-mini))/i;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export async function waitForCatalog(loading: Promise<unknown>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  let cancel!: () => void;
  const stopped = new Promise<never>((_resolve, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try { await Promise.race([loading, stopped]); }
  finally { signal.removeEventListener("abort", cancel); }
  signal.throwIfAborted();
}

function choices(value: unknown): ModelVariantOption[] | undefined {
  if (!Array.isArray(value) || value.length > 32) return undefined;
  const seen = new Set<string>();
  const result: ModelVariantOption[] = [];
  for (const item of value) {
    const entry = record(item);
    const id = typeof item === "string" ? item : entry?.value ?? entry?.id;
    if (!isModelVariant(id)) return undefined;
    if (seen.has(id)) continue;
    seen.add(id);
    const label = typeof entry?.label === "string" && entry.label.trim() && entry.label.length <= 256 ? entry.label : id;
    result.push({ id, label });
  }
  return result;
}

export function decodeReasoningEfforts(value: unknown): Record<string, string[]> | undefined {
  if (value === undefined) return undefined;
  const entries = Object.entries(record(value) ?? {});
  if (!entries.length || entries.length > 1024) throw new Error("reasoningEfforts must map 1 to 1024 model IDs to effort lists");
  for (const [model, levels] of entries) {
    const parsed = choices(levels);
    if (!model.trim() || model.length > 500 || !Array.isArray(levels) || !levels.length ||
      levels.some((level) => typeof level !== "string") || !parsed || parsed.length !== levels.length) {
      throw new Error("reasoningEfforts contains an invalid model ID or effort list");
    }
  }
  return Object.fromEntries(entries.map(([model, levels]) => [model, [...levels as string[]]]));
}

/** Verified per-model reasoning effort levels for well-known families when an endpoint omits explicit level metadata. */
export function knownReasoningChoices(model: string): ModelVariantOption[] | undefined {
  const bare = model
    .trim()
    .toLowerCase()
    .replace(/^models\//, "")
    .replace(/:(?:free|extended|nitro|floor|online|latest|exacto)$/i, "");
  const name = bare.includes("/") ? bare.slice(bare.lastIndexOf("/") + 1) : bare;
  if (!name || /(?:^|[-_.])chat$/.test(name) || NON_REASONING_RE.test(name)) return undefined;

  if (/^(?:gpt-5\.(?:[2-9]|\d{2})|gpt-5-pro|o3-pro)(?:$|[-_.])/.test(name)) {
    return toChoices(["low", "medium", "high", "xhigh"]);
  }
  if (/^(?:gpt-(?:[5-9]|[1-9]\d)|o1|o[3-9]|gpt-oss)(?:$|[-_.])/.test(name)) {
    return toChoices(["low", "medium", "high"]);
  }
  if (/^grok-3-mini(?:$|[-_.])/.test(name)) {
    return toChoices(["low", "high"]);
  }
  if (/^claude-opus-(?:4[.-][6-9]|[5-9])(?:$|[-_.])/.test(name)) {
    return toChoices(["low", "medium", "high", "max"]);
  }
  if (/^claude-(?:3[.-]7-sonnet|(?:sonnet|opus)-[4-9]|haiku-4[.-][5-9])(?:$|[-_.])/.test(name)) {
    return toChoices(["low", "medium", "high"]);
  }
  if (/^(?:gemini-(?:2\.5|[3-9])|qwen4(?:\.|$|-))/.test(name)) {
    return toChoices(["low", "medium", "high"]);
  }
  if (/^(?:gemini-2\.0-flash-thinking|deepseek-(?:r1|reasoner)|qwq|qwen3(?:\.|$|-)|kimi-k(?:2[.-](?:thinking|5)|3(?:\.|$|-))|glm-(?:4\.[5-9]|[5-9])|nemotron-3|minimax-m[12])/.test(name)) {
    return BINARY_INFERRED_CHOICES;
  }
  if (/(?:^|[-_.])thinking(?:$|[-_.])|:thinking$/.test(bare)) {
    return BINARY_INFERRED_CHOICES;
  }
  return undefined;
}

export function advertisedReasoning(row: Record<string, unknown>): ReasoningChoices | undefined {
  const caps = record(row.capabilities);
  const reasoning = record(row.reasoning);
  const thinking = record(row.thinking);
  if (row.supports_reasoning_effort === false || caps?.supports_reasoning === false || caps?.supports_reasoning_effort === false) {
    return { choices: [] };
  }
  const params = Array.isArray(row.supported_parameters) ? row.supported_parameters : undefined;
  const nested = params?.includes("reasoning") === true;
  const flat = params?.includes("reasoning_effort") === true;
  const wire = nested === flat ? undefined : nested ? "nested" : "flat";
  for (const value of [
    record(row.effort)?.supported_levels,
    reasoning?.supported_efforts,
    reasoning?.effort_levels,
    thinking?.levels,
    row.supported_effort_levels,
    row.reasoning_efforts,
    row.supported_reasoning_efforts,
    caps?.reasoning_effort,
    caps?.reasoning_efforts,
    caps?.thinking_levels,
  ]) {
    const parsed = choices(value);
    if (parsed !== undefined) return { choices: parsed, wire };
  }
  const supportsThinking = row.supports_thinking === true || caps?.thinking === true;
  if (params && !nested && !flat && !supportsThinking) return { choices: [], wire };
  if (row.supports_reasoning_effort === true || flat) {
    return { choices: STANDARD_INFERRED_CHOICES, wire, inferred: true };
  }
  if (caps?.supports_reasoning === true || nested || supportsThinking) {
    return { choices: BINARY_INFERRED_CHOICES, wire, inferred: true };
  }
  return undefined;
}

export function rememberReasoning(metadata: Map<string, ReasoningChoices>, rows: unknown[], normalize: (id: string) => string | null): void {
  for (const value of rows) {
    const row = record(value);
    if (typeof row?.id !== "string") continue;
    const id = normalize(row.id);
    if (!id) continue;
    const advertised = advertisedReasoning(row);
    // Preserve cached reasoning metadata across sparse model refreshes; explicit opt-outs return { choices: [] }.
    if (!advertised) continue;
    const previous = metadata.get(id);
    if (previous && !previous.inferred && advertised.inferred) continue;
    metadata.set(id, advertised);
  }
}

export function reasoningChoices(input: {
  model: string;
  catalog: ModelCatalog;
  configured?: Record<string, string[]>;
  metadata: Map<string, ReasoningChoices>;
  /** Kept for caller compatibility; unknown models no longer receive a blind 5-level fallback. */
  manual: boolean;
  wire: ReasoningWire;
  /** Preserve the catalog's own probed variants (e.g. Ollama /api/show) without family inference. */
  preserveCatalogVariants?: boolean;
}): ReasoningChoices | undefined {
  const advertised = input.metadata.get(input.model);
  const wire = advertised?.wire ?? input.wire;
  if (advertised?.choices.length === 0) return { ...advertised, wire };
  if (input.configured && Object.hasOwn(input.configured, input.model)) {
    return { choices: toChoices(input.configured[input.model]), wire };
  }
  if (advertised && !advertised.inferred) return { ...advertised, wire };
  if (input.preserveCatalogVariants) return undefined;
  const known = knownReasoningChoices(input.model);
  if (known) return { choices: known, wire };
  if (advertised?.inferred) return { ...advertised, wire };
  if (input.catalog.options.find((option) => option.id === input.model)?.variants !== undefined) return undefined;
  return undefined;
}

export function reasoningCatalog(catalog: ModelCatalog, selection: (id: string) => ReasoningChoices | undefined): ModelCatalog {
  return { ...catalog, options: catalog.options.map((option) => {
    const selected = selection(option.id);
    if (!selected) return option;
    const { variants: _old, ...rest } = option;
    return selected.choices.length ? { ...rest, variants: selected.choices } : rest;
  }) };
}

export function reasoningBody(selected: ReasoningChoices | undefined, variant: string | undefined): Record<string, unknown> | undefined {
  if (!selected || !variant) return undefined;
  if (!selected.choices.some((choice) => choice.id === variant)) {
    throw new Error("Selected reasoning effort is unavailable for this model. Refresh models and choose a supported effort or use the provider default.");
  }
  if (variant === "off" || variant === "on") {
    return selected.wire === "nested"
      ? { reasoning: { enabled: variant === "on" } }
      : { reasoning_effort: variant === "on" ? "medium" : "none" };
  }
  return selected.wire === "nested" ? { reasoning: { effort: variant } } : { reasoning_effort: variant };
}
