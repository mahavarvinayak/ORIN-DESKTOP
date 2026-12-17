import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AI_PROVIDER_PRESETS, HIDDEN_DISABLED_DRIVERS } from "../../shared/ai-provider-presets.ts";
import {
  isChatCapableModel,
  isOpenAIChatModelId,
  normalizeGeminiChatModelId,
  rankChatModels,
} from "../../shared/model-filter.ts";
import { PROVIDER_ICON_PRESETS } from "../../shared/provider-icon.ts";
import {
  advertisedReasoning,
  knownReasoningChoices,
  reasoningChoices,
  type ReasoningChoices,
} from "../../server/drivers/compat-reasoning.ts";
import { GrokDriver } from "../../server/drivers/grok.ts";
import { maskApiKeyHint } from "../../server/openai-compat-endpoints.ts";
import { inferProviderPreset, providerPresetForId } from "@/components/ProviderIcons.tsx";
import { dropdownPosition } from "@/components/Select.tsx";
import { providerMarkTone } from "@/components/provider-mark-fade.ts";
import { suggestedModels } from "@/lib/custom-models.ts";
import {
  isLoopbackEndpoint,
  nextKeyDisplayName,
  sameEndpointUrl,
} from "@/lib/openai-compat-endpoints.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), "utf8");
}

function presetUrl(id: string): string {
  const preset = AI_PROVIDER_PRESETS.find((item) => item.id === id);
  if (!preset?.baseUrl) {
    throw new Error(`Missing AI_PROVIDER_PRESETS entry for ${id}`);
  }
  return preset.baseUrl;
}

describe("Phase A1: hidden Grok drivers and default model cleanup", () => {
  it("hides grokAgent, grokBuild, and freebuff drivers", () => {
    expect(HIDDEN_DISABLED_DRIVERS.has("grokAgent")).toBe(true);
    expect(HIDDEN_DISABLED_DRIVERS.has("grokBuild")).toBe(true);
    expect(HIDDEN_DISABLED_DRIVERS.has("freebuff")).toBe(true);
  });

  it("drops grok-4.7 from xAI preset and GrokDriver catalog", () => {
    const xai = AI_PROVIDER_PRESETS.find((item) => item.id === "xai");
    expect(xai).toBeDefined();
    expect(xai?.defaultModel).toBeUndefined();

    const catalog = GrokDriver.models;
    expect(catalog.default).toBe("grok-4");
    expect(catalog.options.some((option) => option.id === "grok-4.7")).toBe(false);
  });

  it("retires hidden or missing saved instances during server startup", () => {
    const serverIndex = readRepoFile("server/index.ts");
    expect(serverIndex).toContain("store.retireInstances(");
  });
});

describe("Phase A2: universal chat-model filter, no unverified fallback, and ranking", () => {
  it("rejects non-chat model IDs and metadata across providers", () => {
    const rejectedIds = [
      "bigcode/starcoder2-15b",
      "fastino/gliner2-pii",
      "nvidia/nv-embedqa-e5-v5",
      "nvidia/llama-3.2-nv-rerankqa-1b-v2",
      "openai/whisper-large-v3",
      "openai/tts-1-hd",
      "black-forest-labs/flux.1-dev",
      "meta/llama-guard-3-8b",
      "nvidia/nemotron-4-340b-reward",
    ];
    for (const id of rejectedIds) {
      expect(isChatCapableModel(id), id).toBe(false);
    }

    expect(isChatCapableModel("acme/custom-embed", { type: "embedding" })).toBe(false);
    expect(isChatCapableModel("acme/custom-rerank", { type: "reranker" })).toBe(false);
    expect(
      isChatCapableModel("acme/image-only", { architecture: { output_modalities: ["image"] } }),
    ).toBe(false);
    expect(isChatCapableModel("acme/classifier", { task: { name: "classification" } })).toBe(false);
  });

  it("accepts real chat-capable models across providers", () => {
    const acceptedIds = [
      "qwen/qwen4-35b-a3b",
      "meta/llama-3.3-70b-instruct",
      "deepseek/deepseek-v3",
      "qwen/qwen2.5-coder-32b-instruct",
      "gpt-5",
      "gemini-2.5-pro",
    ];
    for (const id of acceptedIds) {
      expect(isChatCapableModel(id), id).toBe(true);
    }

    expect(isOpenAIChatModelId("gpt-5")).toBe(true);
    expect(isOpenAIChatModelId("text-embedding-3-large")).toBe(false);
    expect(normalizeGeminiChatModelId("models/gemini-2.5-pro")).toBe("gemini-2.5-pro");
  });

  it("ranks stronger chat models first and pins valid current/default in suggestedModels", () => {
    const options = [
      { id: "acme/small-1b-instruct" },
      { id: "meta/llama-3.3-70b-instruct" },
      { id: "deepseek/deepseek-v3" },
      { id: "qwen/qwen4-35b-a3b" },
    ];
    const ranked = rankChatModels(options);
    expect(ranked.at(-1)?.id).toBe("acme/small-1b-instruct");

    const picked = suggestedModels(options, "deepseek/deepseek-v3", "acme/small-1b-instruct", 3);
    expect(picked.map((item) => item.id)).toEqual([
      "acme/small-1b-instruct",
      "deepseek/deepseek-v3",
      ranked.find(
        (item) => item.id !== "acme/small-1b-instruct" && item.id !== "deepseek/deepseek-v3",
      )?.id,
    ]);

    const withNonChatDefault = suggestedModels(
      [{ id: "bigcode/starcoder2-15b" }, { id: "meta/llama-3.3-70b-instruct" }],
      "bigcode/starcoder2-15b",
      undefined,
      1,
    );
    expect(withNonChatDefault[0]?.id).toBe("meta/llama-3.3-70b-instruct");
  });

  it("removes hardcoded DEFAULT_MODELS fallback from openai-compat driver", () => {
    const driverSrc = readRepoFile("server/drivers/openai-compat.ts");
    expect(driverSrc).not.toMatch(/\bDEFAULT_MODELS\b/);
  });
});

describe("Phase A3: adaptive per-model thinking levels and dropdown placement", () => {
  const emptyCatalog = {
    default: "acme/unknown-model",
    options: [{ id: "acme/unknown-model", label: "Unknown" }],
  };

  it("maps known model families to their supported effort levels", () => {
    expect(knownReasoningChoices("openai/gpt-5.2")?.map((c) => c.id)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(knownReasoningChoices("anthropic/claude-opus-4-6")?.map((c) => c.id)).toEqual([
      "low",
      "medium",
      "high",
      "max",
    ]);
    expect(knownReasoningChoices("x-ai/grok-3-mini")?.map((c) => c.id)).toEqual(["low", "high"]);
    expect(knownReasoningChoices("qwen/qwen4-35b-a3b")?.map((c) => c.id)).toEqual([
      "low",
      "medium",
      "high",
    ]);
    expect(knownReasoningChoices("google/gemini-2.5-pro")?.map((c) => c.id)).toEqual([
      "low",
      "medium",
      "high",
    ]);
    expect(knownReasoningChoices("openai/gpt-4o")).toBeUndefined();
    expect(knownReasoningChoices("deepseek/deepseek-chat")).toBeUndefined();
  });

  it("omits blind 5-level fallback, honors advertised levels/opt-outs, and preserves catalog variants", () => {
    const metadata = new Map<string, ReasoningChoices>();

    const unknown = reasoningChoices({
      model: "acme/unknown-model",
      catalog: emptyCatalog,
      metadata,
      manual: true,
      wire: "flat",
    });
    expect(unknown).toBeUndefined();

    const explicit = advertisedReasoning({ reasoning: { effort_levels: ["low", "high"] } });
    expect(explicit?.choices.map((c) => c.id)).toEqual(["low", "high"]);
    if (explicit) metadata.set("openai/gpt-5.2", explicit);

    const fromAdvertised = reasoningChoices({
      model: "openai/gpt-5.2",
      catalog: emptyCatalog,
      metadata,
      manual: false,
      wire: "flat",
    });
    expect(fromAdvertised?.choices.map((c) => c.id)).toEqual(["low", "high"]);

    const optOut = advertisedReasoning({ supports_reasoning_effort: false });
    expect(optOut?.choices).toEqual([]);
    if (optOut) metadata.set("qwen/qwen4-35b-a3b", optOut);

    const suppressed = reasoningChoices({
      model: "qwen/qwen4-35b-a3b",
      catalog: emptyCatalog,
      metadata,
      manual: false,
      wire: "flat",
    });
    expect(suppressed?.choices).toEqual([]);

    const preserved = reasoningChoices({
      model: "qwen3:8b",
      catalog: {
        default: "qwen3:8b",
        options: [{ id: "qwen3:8b", label: "Qwen3 8B", variants: [{ id: "on", label: "On" }] }],
      },
      metadata: new Map(),
      manual: false,
      wire: "flat",
      preserveCatalogVariants: true,
    });
    expect(preserved).toBeUndefined();
  });

  it("opens thinking dropdown upward and end-aligned when space permits, flipping down near top", () => {
    const anchor = { left: 260, right: 420, top: 380, bottom: 412 };
    const menu = { width: 220, height: 180 };
    const viewport = { width: 800, height: 600 };

    const up = dropdownPosition(anchor, menu, viewport, false, "end", "top");
    expect(up.top + menu.height).toBeLessThanOrEqual(anchor.top);
    expect(up.left + menu.width).toBe(anchor.right);

    const nearTop = dropdownPosition(
      { left: 260, right: 420, top: 40, bottom: 72 },
      menu,
      viewport,
      false,
      "end",
      "top",
    );
    expect(nearTop.top).toBeGreaterThanOrEqual(72);
  });
});

describe("Phase A4: same-provider multiple API keys and endpoint helpers", () => {
  it("masks API keys down to the last 4 characters and hides empty/short keys", () => {
    expect(maskApiKeyHint(undefined)).toBeUndefined();
    expect(maskApiKeyHint("")).toBeUndefined();
    expect(maskApiKeyHint("   ")).toBeUndefined();
    expect(maskApiKeyHint("abc12")).toBeUndefined();
    expect(maskApiKeyHint("sk-test-1234567890abcd")).toBe("…abcd");
  });

  it("compares normalized endpoint URLs case-insensitively on origin and trailing slash", () => {
    const nvidia = presetUrl("nvidia");
    const parsed = new URL(nvidia);
    const upperOriginTrailing = `${parsed.origin.toUpperCase()}${parsed.pathname}/`;
    const openai = presetUrl("openai");

    expect(sameEndpointUrl(nvidia, upperOriginTrailing)).toBe(true);
    expect(sameEndpointUrl(nvidia, openai)).toBe(false);
    expect(sameEndpointUrl(undefined, nvidia)).toBe(false);
  });

  it("detects loopback endpoints and auto-numbers additional key labels", () => {
    expect(isLoopbackEndpoint(presetUrl("ollama"))).toBe(true);
    expect(isLoopbackEndpoint(presetUrl("lmstudio"))).toBe(true);
    expect(isLoopbackEndpoint(presetUrl("nvidia"))).toBe(false);

    expect(nextKeyDisplayName("NVIDIA NIM", [])).toBe("NVIDIA NIM");
    expect(nextKeyDisplayName("NVIDIA NIM", ["NVIDIA NIM"])).toBe("NVIDIA NIM · Key 2");
    expect(nextKeyDisplayName("NVIDIA NIM · Key 2", ["NVIDIA NIM", "NVIDIA NIM · Key 2"])).toBe(
      "NVIDIA NIM · Key 3",
    );
    expect(nextKeyDisplayName("NVIDIA NIM", [], true)).toBe("NVIDIA NIM · Key 2");
  });
});

describe("Phase A5: offline SVG provider logos for all 36 named presets", () => {
  const namedPresets = AI_PROVIDER_PRESETS.filter((item) => item.id !== "custom");
  const iconSet = new Set<string>(PROVIDER_ICON_PRESETS);

  it("registers 36 icon presets and maps every named AI provider preset to a valid icon", () => {
    expect(PROVIDER_ICON_PRESETS).toHaveLength(36);
    expect(namedPresets).toHaveLength(36);

    for (const preset of namedPresets) {
      const icon = providerPresetForId(preset.id);
      expect(icon, `preset ${preset.id}`).not.toBeNull();
      expect(iconSet.has(icon ?? ""), `preset ${preset.id} -> ${icon}`).toBe(true);
    }
  });

  it("infers provider icons from non-template URLs, template URLs, loopback ports, and display names", () => {
    for (const preset of namedPresets) {
      if (preset.local || preset.baseUrl.includes("{")) continue;
      expect(inferProviderPreset(undefined, preset.baseUrl), preset.id).toBe(
        providerPresetForId(preset.id),
      );
    }

    const qwenWorkspaceUrl = presetUrl("qwen-workspace").replace("{WorkspaceId}", "ws123");
    expect(inferProviderPreset(undefined, qwenWorkspaceUrl)).toBe("qwen");
    expect(inferProviderPreset(undefined, presetUrl("lmstudio"))).toBe("lmstudio");
    expect(inferProviderPreset(undefined, presetUrl("ollama"))).toBe("ollama");
    expect(inferProviderPreset("NVIDIA NIM · Key 2")).toBe("nvidia");
  });

  it("assigns brand vs mono tone and supports hyphenated openai-compat driver IDs", () => {
    expect(
      providerMarkTone({ driverKind: "openai-compat", icon: { kind: "preset", preset: "nvidia" } }),
    ).toBe("brand");
    expect(
      providerMarkTone({ driverKind: "openai-compat", icon: { kind: "preset", preset: "vercel" } }),
    ).toBe("mono");
    expect(
      providerMarkTone({ driverKind: "openai-compat", icon: { kind: "preset", preset: "baseten" } }),
    ).toBe("mono");
    expect(providerMarkTone({ driverKind: "lmStudio" })).toBe("brand");

    const iconsSrc = readRepoFile("src/components/ProviderIcons.tsx");
    expect(iconsSrc).toContain('"openai-compat"');
    expect(iconsSrc).toContain("instance.url ?? instance.baseUrl");
  });
});

describe("Phase A6 & A7: uv installer fix and dev-only reset script", () => {
  it("does not pass unsupported --prefer-binary flag to uv pip install", () => {
    const installerSrc = readRepoFile("server/layers/installer.ts");
    expect(installerSrc).not.toContain('"--prefer-binary"');
    expect(installerSrc).not.toContain("'--prefer-binary'");
  });

  it("keeps uninstaller non-destructive while hardening RESET-ORIN-TEST.bat", () => {
    const builderCfg = readRepoFile("electron-builder.yml");
    expect(builderCfg).toContain("deleteAppDataOnUninstall: false");

    const resetBat = readRepoFile("RESET-ORIN-TEST.bat");
    expect(resetBat).toContain('if /I not "%CONFIRM%"=="RESET"');
    expect(resetBat).toContain("taskkill /F /T /IM ORIN.exe");
    expect(resetBat).toContain("%USERPROFILE%\\.orin");
    expect(resetBat).toContain("%APPDATA%\\ORIN");
    expect(resetBat).toContain("exit /b 1");
  });
});
