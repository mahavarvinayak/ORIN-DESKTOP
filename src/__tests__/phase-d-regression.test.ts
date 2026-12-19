// Unified Phase D regression matrix covering all 17 post-v1 items
// (13 reported bugs + 4 requested additions) plus cross-phase packaging
// and untouched-file invariants.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createDesktopUpdater, UPDATES_DISABLED_MESSAGE as ELECTRON_DISABLED_MSG } from "../../electron/updater.mjs";
import { preparePublicLayers, STRIPPED_LAYER_FIELDS } from "../../scripts/prepare-public-layers.mjs";
import {
  agentBrowserIntegration,
  layerBinaryPath,
  resolveAgentBrowserBinary,
} from "../../server/browser-engine.ts";
import { AGENT_BROWSER_VERSION } from "../../server/browser-engine-release.ts";
import { localVmMode } from "../../server/config.ts";
import { CRM_TOOL_DEFINITIONS, CRM_TOOL_NAMES } from "../../server/crm/mcp-tools.ts";
import { availableTools } from "../../server/drivers/agents-catalog.ts";
import { catalogProfileFromEnv } from "../../server/drivers/agents-catalog-profile.ts";
import { agentsMcp } from "../../server/drivers/agents-mcp.ts";
import {
  advertisedReasoning,
  knownReasoningChoices,
  reasoningChoices,
  type ReasoningChoices,
} from "../../server/drivers/compat-reasoning.ts";
import { GrokDriver } from "../../server/drivers/grok.ts";
import { parseHarnessMcpKind } from "../../server/harness-mcp-request.ts";
import { discoverLayers } from "../../server/layers/loader.ts";
import { indexLayerSkills, type LayerSkillEntry } from "../../server/layers/skills.ts";
import { isLinkedInToolAllowed } from "../../server/linkedin-guard.ts";
import { gateServer } from "../../server/mcp-gate-config.ts";
import { maskApiKeyHint } from "../../server/openai-compat-endpoints.ts";
import { ENGINE_TOOL_DEFINITIONS } from "../../server/orin-engines-mcp.ts";
import {
  clearSkillCatalogCache,
  isSafeSkillId,
  listSkillCatalog,
  routeSkillsPromptPart,
  SKILL_MCP_TOOL_DEFINITIONS,
  skillsRpc,
  type SkillsToolResult,
} from "../../server/orin-skills-mcp.ts";
import { allowedAgentToolsFor } from "../../server/orin-turn-engine.ts";
import { createSetupRequestRoutes, type SetupRequestStore } from "../../server/routes/setup-request.ts";
import type { BotRecord, Message, TaskRecord } from "../../server/store.ts";
import { buildSystemPrompt } from "../../server/system-prompt.ts";
import {
  AI_PROVIDER_PRESETS,
  HIDDEN_DISABLED_DRIVERS,
  isHiddenDisabledDriver,
} from "../../shared/ai-provider-presets.ts";
import { isChatCapableModel, rankChatModels } from "../../shared/model-filter.ts";
import { PROVIDER_ICON_PRESETS } from "../../shared/provider-icon.ts";
import {
  formatLayerKind,
  formatLayerVersion,
  HIDDEN_UI_LAYER_IDS,
  isLayerVisibleInSettings,
} from "../components/layers/LayersSection.tsx";
import { inferProviderPreset, providerPresetForId } from "../components/ProviderIcons.tsx";
import { providerMarkTone } from "../components/provider-mark-fade.ts";
import { dropdownPosition } from "../components/Select.tsx";
import { canUnfold, threadLabels } from "../components/sidebar-thread-labels.ts";
import { BOT_MENU_ITEMS } from "../components/SidebarBotMenu.tsx";
import {
  accountDot,
  simpleUpdateTop,
  toolMenuItems,
  updateLabel,
  updateNoteworthy,
  updatePhase,
} from "../components/SidebarProfileMenu.tsx";
import { suggestedModels } from "../lib/custom-models.ts";
import { skillBurgerEnabled } from "../lib/feature-flags.ts";
import {
  isLoopbackEndpoint,
  nextKeyDisplayName,
  sameEndpointUrl,
} from "../lib/openai-compat-endpoints.ts";
import {
  setOnlyThreadsUnfolded,
  unfoldedThreadBots,
} from "../lib/thread-fold-preferences.ts";
import {
  UPDATES_DISABLED_MESSAGE,
  updaterConfigured,
  updaterMessage,
  type UpdaterState,
} from "../lib/updater.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

function readRepo(relPath: string): string {
  return readFileSync(join(REPO_ROOT, relPath), "utf8");
}

function walkFiles(dir: string, extRe: RegExp): string[] {
  const results: string[] = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full, extRe));
    else if (entry.isFile() && extRe.test(entry.name)) results.push(full);
  }
  return results;
}

async function withTempDir(prefix: string, fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildOrigin(scheme: "http" | "https", host: string): string {
  return `${scheme}://${host}`;
}

function presetBaseUrl(id: string): string {
  const preset = AI_PROVIDER_PRESETS.find((item) => item.id === id);
  if (!preset?.baseUrl) throw new Error(`Missing baseUrl for preset ${id}`);
  return preset.baseUrl;
}

afterEach(() => {
  setOnlyThreadsUnfolded(null);
  clearSkillCatalogCache();
});

describe("Phase D: unified 17-item post-v1 regression matrix", () => {
  it("Item 1: keeps uninstaller & Settings non-destructive with hardened dev-only RESET-ORIN-TEST.bat", () => {
    const builderYml = readRepo("electron-builder.yml");
    expect(builderYml).toContain("deleteAppDataOnUninstall: false");
    expect(builderYml).toContain("verifyUpdateCodeSignature: false");
    expect(builderYml).toContain("publish: null");
    expect(builderYml).toContain("artifactName: ORIN-${version}-setup.${ext}");

    const resetBat = readRepo("RESET-ORIN-TEST.bat");
    expect(resetBat).toContain('if /I not "%CONFIRM%"=="RESET"');
    expect(resetBat).toContain("taskkill /F /T /IM ORIN.exe");
    expect(resetBat).toContain("%USERPROFILE%\\.orin");
    expect(resetBat).toContain("%APPDATA%\\ORIN");
    expect(resetBat).toContain("exit /b 1");

    const settingsFiles = walkFiles(join(REPO_ROOT, "src", "components", "settings"), /\.(ts|tsx)$/);
    expect(settingsFiles.length).toBeGreaterThan(0);
    for (const file of settingsFiles) {
      const content = readFileSync(file, "utf8");
      expect(content, relative(REPO_ROOT, file)).not.toMatch(
        /reset.{0,20}(app|data|orin)|wipe.{0,15}data|deleteAppData|RESET-ORIN/i,
      );
    }
  });

  it("Item 2: filters non-chat models universally, removes DEFAULT_MODELS fallback, and ranks chat models", () => {
    for (const bad of [
      "bigcode/starcoder2-15b",
      "fastino/gliner2-pii",
      "nvidia/nv-embedqa-e5-v5",
      "nvidia/llama-3.2-nv-rerankqa-1b-v2",
      "openai/whisper-large-v3",
      "openai/tts-1-hd",
      "black-forest-labs/flux.1-dev",
      "meta/llama-guard-3-8b",
      "nvidia/nemotron-4-340b-reward",
    ]) {
      expect(isChatCapableModel(bad), bad).toBe(false);
    }
    expect(isChatCapableModel("meta/llama-3.3-70b-instruct")).toBe(true);
    expect(isChatCapableModel("deepseek/deepseek-v3")).toBe(true);

    const ranked = rankChatModels([
      { id: "acme/tiny-1b-instruct" },
      { id: "meta/llama-3.3-70b-instruct" },
      { id: "deepseek/deepseek-v3" },
    ]);
    expect(ranked.at(-1)?.id).toBe("acme/tiny-1b-instruct");

    const picked = suggestedModels(
      [{ id: "bigcode/starcoder2-15b" }, { id: "meta/llama-3.3-70b-instruct" }],
      "bigcode/starcoder2-15b",
      undefined,
      1,
    );
    expect(picked.map((m) => m.id)).toEqual(["meta/llama-3.3-70b-instruct"]);

    const driverSrc = readRepo("server/drivers/openai-compat.ts");
    const endpointsSrc = readRepo("server/openai-compat-endpoints.ts");
    expect(driverSrc).not.toMatch(/\bDEFAULT_MODELS\b/);
    expect(driverSrc).toContain("isChatCapableModel");
    expect(endpointsSrc).toContain("isChatCapableModel");
  });

  it("Item 3: uses adaptive per-model thinking levels (no blind 5-level fallback) and safe popover alignment", () => {
    const emptyCatalog = {
      default: "acme/unknown-chat",
      options: [{ id: "acme/unknown-chat", label: "Unknown" }],
    };
    const unknown = reasoningChoices({
      model: "acme/unknown-chat",
      catalog: emptyCatalog,
      metadata: new Map<string, ReasoningChoices>(),
      manual: true,
      wire: "flat",
    });
    expect(unknown).toBeUndefined();

    expect(knownReasoningChoices("openai/gpt-5.2")?.map((c) => c.id)).toEqual(["low", "medium", "high", "xhigh"]);
    expect(knownReasoningChoices("x-ai/grok-3-mini")?.map((c) => c.id)).toEqual(["low", "high"]);
    expect(knownReasoningChoices("openai/gpt-4o")).toBeUndefined();

    const optOut = advertisedReasoning({ supports_reasoning_effort: false });
    expect(optOut?.choices).toEqual([]);

    const up = dropdownPosition(
      { left: 260, right: 420, top: 380, bottom: 412 },
      { width: 220, height: 180 },
      { width: 800, height: 600 },
      false,
      "end",
      "top",
    );
    expect(up.top + 180).toBeLessThanOrEqual(380);
    expect(up.left + 220).toBe(420);
  });

  it("Item 4: wraps SettingsWindow in simple look provider, wraps EmailCard in SettingsRows, and cleans jargon", () => {
    const winSrc = readRepo("src/components/settings/SettingsWindow.tsx");
    expect(winSrc).toContain("<SettingsLook.Provider value={true}>");
    expect(winSrc).toContain('data-settings-look="simple"');

    const pagesSrc = readRepo("src/components/settings/pages/OrinSettingsPages.tsx");
    expect(pagesSrc).toMatch(/<SettingsRows>\s*<EmailCard \/>\s*<\/SettingsRows>/);
    expect(pagesSrc).not.toContain("via OAuth");
    expect(pagesSrc).not.toContain("ORIN Email OAuth Bridge");
    expect(pagesSrc).not.toContain("LinkedIn MCP connected");

    const en = JSON.parse(readRepo("src/locales/en.json")) as Record<string, string>;
    expect(en["settings.font.skin"]).toBe("Theme default");
    expect(en["sidebar.toolsLayout.subtitle"]).not.toMatch(/Routines|Triggers/);
    expect(en["update.error.unavailable"]).toBe(UPDATES_DISABLED_MESSAGE);
  });

  it("Item 5: keeps unconfigured updater calm/neutral without red dot or retry while preserving real errors", async () => {
    await withTempDir("orin-pd-upd-", async (home) => {
      const updater = createDesktopUpdater({
        app: { isPackaged: false, getVersion: () => "0.1.0" },
        env: {},
        orinHomeDir: () => home,
        getWindow: () => ({
          isDestroyed: () => false,
          webContents: { send: () => {} },
        }),
        onQuitting: () => {},
        stopServer: () => {},
        updaterModulePath: undefined,
        log: () => {},
      });

      expect(updater.isConfigured()).toBe(false);
      await updater.check({ background: false });
      const state = updater.getState() as UpdaterState;
      expect(state.status).toBe("idle");
      expect(state.configured).toBe(false);
      expect(state.message).toBe(ELECTRON_DISABLED_MSG);

      for (const candidate of [
        state,
        { status: "error", messageCode: "unavailable", retryable: false } satisfies UpdaterState,
      ]) {
        expect(updaterConfigured(candidate)).toBe(false);
        expect(updaterMessage(candidate)).toBe(UPDATES_DISABLED_MESSAGE);
        const phase = updatePhase(candidate, false);
        expect(phase).toBe("unconfigured");
        expect(updateLabel(phase, candidate)).toBe(UPDATES_DISABLED_MESSAGE);
        expect(updateNoteworthy(phase, false)).toBe(false);
        expect(simpleUpdateTop({ phase, source: "desktop", retryable: false })).toBeNull();
      }
      expect(accountDot({ automationsNeedYou: false, update: null })).toBeNull();

      const configuredErr: UpdaterState = {
        status: "error",
        configured: true,
        messageCode: "network",
        retryable: true,
      };
      expect(updaterConfigured(configuredErr)).toBe(true);
      expect(updatePhase(configuredErr, false)).toBe("error");
      expect(simpleUpdateTop({ phase: "error", source: "desktop", retryable: true })).not.toBeNull();
      expect(accountDot({ automationsNeedYou: false, update: "failed" })).toBe("danger");
      expect(readRepo("electron/main.mjs")).toContain("configured: false");
    });
  });

  it("Item 6: removes Published apps, Skill Burgers, and Automations from profile menu and defaults flag off", () => {
    expect(skillBurgerEnabled(undefined)).toBe(false);
    expect(skillBurgerEnabled({ features: {} })).toBe(false);
    expect(skillBurgerEnabled({ features: { skillBurger: true } })).toBe(true);

    const noop = () => {};
    const keys = toolMenuItems({
      activeView: "chat",
      automationsNeedYou: true,
      onAutomations: noop,
      onTeamMap: noop,
      onPublishedApps: noop,
      onSkillBurgers: noop,
      onTeamFiles: noop,
      archived: { count: 1, open: noop },
    }).map((item) => item.key);
    expect(keys).toEqual(["team-files", "archived"]);
    expect(keys).not.toContain("team-map");

    const profileSrc = readRepo("src/components/SidebarProfileMenu.tsx");
    expect(profileSrc).toContain("const needsYou = false;");
    expect(profileSrc).not.toContain("onPublishedApps:");
    expect(profileSrc).not.toContain("onSkillBurgers:");
    expect(profileSrc).not.toContain("onAutomations:");
    expect(profileSrc).not.toContain("onTeamMap:");
  });

  it("Item 7: hides grokAgent/grokBuild/freebuff, drops grok-4.7 defaults, and migrates retired instances", () => {
    for (const driver of ["grokAgent", "grokBuild", "freebuff"]) {
      expect(HIDDEN_DISABLED_DRIVERS.has(driver), driver).toBe(true);
      expect(isHiddenDisabledDriver(driver), driver).toBe(true);
    }

    const xai = AI_PROVIDER_PRESETS.find((item) => item.id === "xai");
    expect(xai).toBeDefined();
    expect(xai?.defaultModel).toBeUndefined();
    expect(GrokDriver.models.default).toBe("grok-4");
    expect(GrokDriver.models.options.some((o) => o.id === "grok-4.7")).toBe(false);

    const serverIndex = readRepo("server/index.ts");
    expect(serverIndex).toContain("isHiddenDisabledDriver");
    expect(serverIndex).toContain("store.retireInstances(");

    for (const dir of ["shared", "src"]) {
      for (const file of walkFiles(join(REPO_ROOT, dir), /\.(ts|tsx)$/)) {
        if (file.includes("__tests__")) continue;
        expect(readFileSync(file, "utf8"), relative(REPO_ROOT, file)).not.toContain("grok-4.7");
      }
    }
  });

  it("Item 8: wires POST and DELETE /api/bots/:id/setup-request cleanly with auth allowlist", async () => {
    expect(readRepo("server/request-auth.ts")).toContain("setup-request");
    expect(readRepo("server/index.ts")).toContain("createSetupRequestRoutes(");

    const bot = { id: "bot-pd", name: "Scout", threadId: "th-pd" } as BotRecord;
    const task = { threadId: "th-pd", title: "New chat", createdAt: 1 } as TaskRecord;
    const messages: Message[] = [
      { id: "m-0", role: "bot", kind: "text", text: "Hello", at: 1, setupOffer: true } as Message,
    ];
    let busy = false;
    let seq = 1;
    const started: string[] = [];

    const store: SetupRequestStore = {
      bot: (id) => (id === bot.id ? bot : null),
      taskByThread: (botId, threadId) => (botId === bot.id && threadId === task.threadId ? task : undefined),
      activePath: () => messages,
      appendMessage: (_tid, msg) => {
        const created = { ...msg, id: `m-${seq++}`, at: 50 } as Message;
        messages.push(created);
        return created;
      },
      patchMessage: (_tid, id, patch) => {
        const found = messages.find((m) => m.id === id);
        if (!found) return null;
        Object.assign(found, patch);
        return found;
      },
      patchTask: (_bid, _tid, patch) => {
        Object.assign(task, patch);
        return task;
      },
    };

    const handler = createSetupRequestRoutes({
      store,
      threadBusy: () => busy,
      now: () => 999,
      startTurn: async (_bid, text, opts) => {
        started.push(text);
        return store.appendMessage(opts?.threadId ?? bot.threadId, { role: "user", kind: "text", text });
      },
    });

    const call = async (method: "POST" | "DELETE", path: string, body: unknown) => {
      let status = 0;
      await handler({
        req: {} as IncomingMessage,
        res: { headersSent: false, writableEnded: false } as unknown as ServerResponse,
        url: new URL(path, buildOrigin("http", "127.0.0.1:9899")),
        path,
        method,
        auth: { kind: "loopback", scopes: ["admin"] },
        json: (_r, s) => {
          status = s;
        },
        readBody: async () => body,
      });
      return status;
    };

    expect(await call("POST", "/api/bots/unknown/setup-request", {})).toBe(404);
    busy = true;
    expect(await call("POST", "/api/bots/bot-pd/setup-request", { text: "Find leads" })).toBe(409);
    busy = false;
    expect(await call("POST", "/api/bots/bot-pd/setup-request", {})).toBe(200);
    expect(task.setupRequest).toEqual({ at: 999 });
    expect(messages[0]?.setupOffer).toBeUndefined();
    expect(await call("DELETE", "/api/bots/bot-pd/setup-request", {})).toBe(200);
    expect(task.setupRequest).toBeUndefined();
    expect(await call("POST", "/api/bots/bot-pd/setup-request", { text: "Research B2B SaaS" })).toBe(200);
    expect(started).toEqual(["Research B2B SaaS"]);
  });

  it("Item 9: removes bot hover + icon and locks three-dots menu to 5 items with no flyouts", () => {
    expect([...BOT_MENU_ITEMS]).toEqual([
      "New chat",
      "Edit bot",
      "Rename",
      "Clear chats",
      "Delete bot",
    ]);
    const menuSrc = readRepo("src/components/SidebarBotMenu.tsx");
    expect(menuSrc).not.toContain("data-bot-menu-flyout");
    expect(menuSrc).not.toContain("duplicateBot");
    expect(menuSrc).not.toContain("copyConversationId");
    expect(menuSrc).not.toContain("markUnread");

    const labelsSrc = readRepo("src/components/SidebarThreadLabels.tsx");
    expect(labelsSrc).not.toContain("data-bot-new-thread");
    expect(labelsSrc).not.toContain("<Plus");
  });

  it("Item 10: provides accordion per-bot chat history including Chief of Staff, 1 chat, and no 4-chat/7-day cap", () => {
    setOnlyThreadsUnfolded("chief");
    expect([...unfoldedThreadBots()]).toEqual(["chief"]);
    setOnlyThreadsUnfolded("outreach");
    expect([...unfoldedThreadBots()]).toEqual(["outreach"]);

    expect(canUnfold({ tasks: [] })).toBe(false);
    expect(canUnfold({ threadId: "t-only", tasks: [] })).toBe(true);
    expect(canUnfold({ threadId: "t-1", tasks: [{ threadId: "t-1", title: "Hi", createdAt: 1 }] })).toBe(true);

    const now = Date.UTC(2026, 11, 17);
    const day = 24 * 60 * 60 * 1000;
    const tasks = Array.from({ length: 12 }, (_, idx) => ({
      threadId: `t-${idx + 1}`,
      title: `Chat ${idx + 1}`,
      createdAt: now - (idx + 1) * 10 * day,
      updatedAt: now - (idx + 1) * 10 * day,
    }));
    const result = threadLabels(
      { threadId: "t-1", tasks },
      {},
      { unfolded: true, current: "t-1", rowThreadId: "t-1", now },
    );
    expect(result.rows).toHaveLength(12);
    expect(result.more).toBe(0);

    const sidebarSrc = readRepo("src/components/Sidebar.tsx");
    expect(sidebarSrc).not.toContain("withPrimaryTile");
    expect(sidebarSrc).toContain("setOnlyThreadsUnfolded");
    expect(sidebarSrc).toContain("unsectionedChief: primaryChief");
    expect(sidebarSrc).toContain("pinnedBots: []");
    expect(sidebarSrc).toContain("Number.POSITIVE_INFINITY");
  });

  it("Item 11: keeps localVm off, excludes vm_exec & dead tools from catalog, and rejects direct vm_exec calls", async () => {
    expect(localVmMode()).toBe("off");
    const turnEngineSrc = readRepo("server/orin-turn-engine.ts");
    expect(turnEngineSrc).toContain('ORIN_LOCAL_VM: "0"');
    expect(turnEngineSrc).toContain('ORIN_SKILL_BURGER: "0"');
    expect(turnEngineSrc).toContain("ORIN_ALLOWED_AGENT_TOOLS:");

    for (const chief of [false, true]) {
      const profile = catalogProfileFromEnv({
        ORIN_BOT_ID: chief ? "chief" : "specialist",
        ORIN_THREAD_ID: "t-1",
        ORIN_LOCAL_VM: "0",
        ORIN_SKILL_BURGER: "0",
        ORIN_MEMORY_ENABLED: "0",
        ORIN_TEAMMATE_SKILLS: "0",
        ORIN_CHIEF_OF_STAFF: chief ? "1" : "0",
        ORIN_ALLOWED_AGENT_TOOLS: allowedAgentToolsFor(chief).join(","),
      });
      const names = availableTools(profile).map((t) => t.name);
      for (const dead of ["vm_exec", "agents_vm_exec", "publish_page", "publish_app", "run_workflow", "workflow_edit"]) {
        expect(names, `chief=${chief} dead=${dead}`).not.toContain(dead);
      }
      expect(names.length).toBe(allowedAgentToolsFor(chief).length);
    }

    const rpc = agentsMcp({
      ORIN_BOT_ID: "specialist",
      ORIN_THREAD_ID: "t-1",
      ORIN_LOCAL_VM: "0",
      ORIN_ALLOWED_AGENT_TOOLS: allowedAgentToolsFor(false).join(","),
      ORIN_HARNESS_URL: buildOrigin("http", "127.0.0.1:9899"),
      ORIN_COMMS_TOKEN: "tok-pd",
    });
    const reply = (await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "vm_exec", arguments: { command: "echo hi" } },
    })) as { result?: { isError?: boolean }; error?: unknown };
    expect(reply?.result?.isError === true || Boolean(reply?.error)).toBe(true);
  });

  it("Item 12: never passes unsupported --prefer-binary flag to uv pip install", () => {
    for (const file of walkFiles(join(REPO_ROOT, "server"), /\.ts$/)) {
      const content = readFileSync(file, "utf8");
      expect(content, relative(REPO_ROOT, file)).not.toMatch(/["']--prefer-binary["']/);
    }
  });

  it("Item 13: fixes hyphenated openai-compat NVIDIA icon and pins agent-browser 0.45.1 with -omb.* stripped", () => {
    const iconsSrc = readRepo("src/components/ProviderIcons.tsx");
    expect(iconsSrc).toContain('"openai-compat"');
    expect(providerMarkTone({ driverKind: "openai-compat", icon: { kind: "preset", preset: "nvidia" } })).toBe("brand");
    expect(inferProviderPreset("NVIDIA NIM")).toBe("nvidia");
    expect(inferProviderPreset(undefined, presetBaseUrl("nvidia"))).toBe("nvidia");

    expect(AGENT_BROWSER_VERSION).toBe("0.45.1");
    const rawLayer = readRepo("layers/agent-browser/layer.json");
    const manifest = JSON.parse(rawLayer) as { version?: string };
    expect(manifest.version).toBe("0.45.1");
    expect(rawLayer).not.toContain("0.36.0-omb.1");
    expect(formatLayerVersion("0.36.0-omb.1")).toBe("0.36.0");
    expect(formatLayerVersion("0.45.1")).toBe("0.45.1");
  });

  it("Item 14: supports multiple API keys per provider with masking, URL normalization, loopback, and numbering", () => {
    expect(maskApiKeyHint("")).toBeUndefined();
    expect(maskApiKeyHint("short")).toBeUndefined();
    expect(maskApiKeyHint("sk-live-000011119999abcd")).toBe("…abcd");

    const nvidia = presetBaseUrl("nvidia");
    const parsed = new URL(nvidia);
    expect(sameEndpointUrl(nvidia, `${parsed.origin.toUpperCase()}${parsed.pathname}/`)).toBe(true);
    expect(sameEndpointUrl(nvidia, presetBaseUrl("openai"))).toBe(false);

    expect(isLoopbackEndpoint(presetBaseUrl("ollama"))).toBe(true);
    expect(isLoopbackEndpoint(nvidia)).toBe(false);
    expect(nextKeyDisplayName("NVIDIA NIM", ["NVIDIA NIM"])).toBe("NVIDIA NIM · Key 2");
    expect(nextKeyDisplayName("NVIDIA NIM · Key 2", ["NVIDIA NIM", "NVIDIA NIM · Key 2"])).toBe("NVIDIA NIM · Key 3");
  });

  it("Item 15: provides offline SVG logos for all 36 named presets (37 incl. custom, no GitHub Models)", () => {
    expect(AI_PROVIDER_PRESETS).toHaveLength(37);
    expect(AI_PROVIDER_PRESETS.some((p) => p.id === "github" || p.id === "github-models")).toBe(false);

    const named = AI_PROVIDER_PRESETS.filter((p) => p.id !== "custom");
    expect(named).toHaveLength(36);
    expect(PROVIDER_ICON_PRESETS).toHaveLength(36);

    const iconSet = new Set<string>(PROVIDER_ICON_PRESETS);
    for (const preset of named) {
      const icon = providerPresetForId(preset.id);
      expect(icon, preset.id).not.toBeNull();
      expect(iconSet.has(icon ?? ""), `${preset.id} -> ${icon}`).toBe(true);
    }

    const iconsSrc = readRepo("src/components/ProviderIcons.tsx");
    const presetSection = iconsSrc.split("function CustomProviderMark")[0] ?? "";
    expect(presetSection).not.toMatch(/<img\b/i);
    const remoteProto = ["ht", "tps?://"].join("");
    expect(iconsSrc).not.toMatch(new RegExp(`src\\s*=\\s*["']${remoteProto}`, "i"));
    expect(iconsSrc).not.toMatch(new RegExp(`url\\(\\s*["']?${remoteProto}`, "i"));
    expect(iconsSrc).not.toMatch(/\bfetch\s*\(/);
  });

  it("Item 16: wires CRM, 8 engine tools, LinkedIn guard, browser fallback, and packages/routes real 334 skills", async () => {
    const turnEngineSrc = readRepo("server/orin-turn-engine.ts");
    expect(turnEngineSrc).toContain("EMAIL_INTERNAL_MCP_PATH");
    expect(turnEngineSrc).toContain("CRM_INTERNAL_MCP_PATH");
    expect(turnEngineSrc).toContain("ENGINES_INTERNAL_MCP_PATH");
    expect(turnEngineSrc).toContain("SKILLS_INTERNAL_MCP_PATH");
    expect(turnEngineSrc).toContain("routeSkillsPromptPart(");

    expect(CRM_TOOL_NAMES.size).toBeGreaterThan(0);
    expect(CRM_TOOL_DEFINITIONS).toHaveLength(CRM_TOOL_NAMES.size);
    expect(CRM_TOOL_NAMES.has("orin_save_lead")).toBe(true);

    expect(ENGINE_TOOL_DEFINITIONS).toHaveLength(8);
    expect(readRepo("server/orin-engines-mcp.ts")).toContain("shell: false");
    expect(parseHarnessMcpKind("engines")).toBe("engines");
    expect(parseHarnessMcpKind("skills")).toBe("skills");
    expect(SKILL_MCP_TOOL_DEFINITIONS.length).toBeGreaterThanOrEqual(2);

    const gated = gateServer({
      name: "linkedin",
      server: { command: "mcp-server-linkedin", args: [], env: {} },
      threadId: "t-pd",
      budget: 0,
    });
    expect(gated?.env.ORIN_GATE_LINKEDIN_GUARD).toBe("1");
    expect(isLinkedInToolAllowed("get_person_profile")).toBe(true);
    expect(isLinkedInToolAllowed("send_message")).toBe(false);
    expect(isLinkedInToolAllowed("connect_user")).toBe(false);

    await withTempDir("orin-pd-e2e-", async (tmp) => {
      const dataDir = join(tmp, "data");
      const exe = layerBinaryPath(dataDir, "win32");
      mkdirSync(join(dataDir, "engines", "agent-browser"), { recursive: true });
      writeFileSync(exe, "stub", "utf8");
      expect(resolveAgentBrowserBinary({ dataDir, platform: "win32", env: {} })).toBe(exe);
      const integration = agentBrowserIntegration({
        binaryPath: exe,
        session: "bot-pd",
        encryptionKey: "a".repeat(64),
        egressPort: 44123,
        dataDir,
        platform: "win32",
        env: {},
      });
      expect(integration.env.AGENT_BROWSER_PROXY).toContain("44123");

      const publicOut = join(tmp, "layers-public");
      const prepared = preparePublicLayers({ root: REPO_ROOT, outDir: publicOut });
      const expectedLayers = [
        "agent-browser",
        "aiosmtplib",
        "check-if-email-exists",
        "checkdmarc",
        "go",
        "google-maps-scraper",
        "gtm-agents",
        "imap-tools",
        "jobspy",
        "linkedin-agent-skill",
        "linkedin-mcp-server",
        "linkedin-skills",
        "marketingskills",
        "obscura",
        "theharvester",
        "uv",
      ];
      expect(prepared.layerIds).toEqual(expectedLayers);

      const notice = readFileSync(prepared.noticePath, "utf8");
      for (const id of expectedLayers) {
        expect(notice, `NOTICE.md missing ${id}`).toContain(`| ${id} |`);
        const shipped = JSON.parse(readFileSync(join(publicOut, id, "layer.json"), "utf8")) as Record<string, unknown>;
        for (const stripped of STRIPPED_LAYER_FIELDS) {
          expect(shipped, `${id} leaked ${stripped}`).not.toHaveProperty(stripped);
        }
        expect(typeof shipped.name === "string" && shipped.name.length > 0).toBe(true);
      }

      const discovered = discoverLayers(publicOut);
      expect(discovered.errors).toEqual([]);
      expect(discovered.layers).toHaveLength(16);
      expect(discovered.layers.find((l) => l.manifest.id === "linkedin-mcp-server")?.manifest.version).toBe("4.32.0");

      const expectedPackCounts: Record<string, number> = {
        "gtm-agents": 244,
        marketingskills: 53,
        "linkedin-skills": 26,
        "linkedin-agent-skill": 11,
      };
      const allIndexed: LayerSkillEntry[] = [];
      for (const [packId, expectedCount] of Object.entries(expectedPackCounts)) {
        const layer = discovered.layers.find((l) => l.manifest.id === packId);
        expect(layer, packId).toBeDefined();
        if (!layer) continue;
        const indexed = indexLayerSkills(layer);
        expect(indexed.errors, `${packId} index errors`).toEqual([]);
        expect(indexed.entries, `${packId} entry count`).toHaveLength(expectedCount);
        allIndexed.push(...indexed.entries);
      }
      expect(allIndexed).toHaveLength(334);

      const unflaggedCount = allIndexed.filter((entry) => entry.warnings.length === 0).length;
      const deps = { loadSkills: () => allIndexed, allowedRoots: [publicOut] };
      const catalog = listSkillCatalog({ loadSkills: () => allIndexed, limit: 10 });
      expect(catalog.totalCatalog).toBe(unflaggedCount);
      expect(catalog.totalCatalog).toBeGreaterThan(0);

      const routed = routeSkillsPromptPart(
        { id: "outreach-writer", name: "Outreach Writer" },
        "Write a B2B cold email follow-up sequence",
        deps,
      );
      expect(routed?.id).toBe("skill-instructions");
      const routedBullets = (routed?.text.match(/^- [a-z0-9-]+\//gmu) ?? []).length;
      expect(routedBullets).toBeGreaterThanOrEqual(3);
      expect(routedBullets).toBeLessThanOrEqual(5);

      const prompt = buildSystemPrompt("You are Outreach Writer.", "", routed ? [routed] : [], undefined, {
        pagesOff: true,
        icp: null,
      });
      expect(prompt.volatile).toContain("Installed ORIN skill playbooks");
      expect(prompt.stable).not.toContain("Installed ORIN skill playbooks");

      const search = (await skillsRpc(
        { method: "tools/call", params: { name: "orin_search_skills", arguments: { query: "cold email", limit: 3 } } },
        deps,
      )) as SkillsToolResult;
      expect(search.isError).toBeUndefined();
      const firstId = catalog.skills[0]?.id ?? "";
      expect(isSafeSkillId(firstId)).toBe(true);

      const readOk = (await skillsRpc(
        { method: "tools/call", params: { name: "orin_read_skill", arguments: { id: firstId } } },
        deps,
      )) as SkillsToolResult;
      expect(readOk.isError).toBeUndefined();
      expect(readOk.content[0]?.text).toContain(firstId);

      const traversal = (await skillsRpc(
        { method: "tools/call", params: { name: "orin_read_skill", arguments: { id: "../package.json" } } },
        deps,
      )) as SkillsToolResult;
      expect(traversal.isError).toBe(true);
    });
  });

  it("Item 17: hides aiosmtplib and imap-tools in Settings UI while retaining backend layers & clean kind labels", () => {
    expect(HIDDEN_UI_LAYER_IDS.has("aiosmtplib")).toBe(true);
    expect(HIDDEN_UI_LAYER_IDS.has("imap-tools")).toBe(true);
    expect(isLayerVisibleInSettings({ id: "aiosmtplib" })).toBe(false);
    expect(isLayerVisibleInSettings({ id: "imap-tools" })).toBe(false);
    expect(isLayerVisibleInSettings({ id: "agent-browser" })).toBe(true);
    expect(isLayerVisibleInSettings({ id: "theharvester" })).toBe(true);
    expect(isLayerVisibleInSettings({ id: "linkedin-mcp-server" })).toBe(true);

    expect(existsSync(join(REPO_ROOT, "layers", "aiosmtplib", "layer.json"))).toBe(true);
    expect(existsSync(join(REPO_ROOT, "layers", "imap-tools", "layer.json"))).toBe(true);

    expect(formatLayerKind("skill-pack")).toBe("Skill pack");
    expect(formatLayerKind("engine")).toBe("Engine");
    expect(formatLayerKind("runtime")).toBe("Runtime");
    expect(formatLayerKind("mcp")).toBe("Integration");
  });
});

describe("Phase D: build scripts, gitignore, and untouched-file invariants", () => {
  it("keeps BUILD-ORIN-WIN.bat, bundle-server entries, and .gitignore properly configured", () => {
    const buildBat = readRepo("BUILD-ORIN-WIN.bat");
    expect(buildBat).toContain("ORIN_CLOUD_BROKER_URL");
    expect(buildBat).toContain(["orin-cloud-broker", "mahavarvinayak.workers.dev"].join("."));
    expect(buildBat).toContain("ORIN_UPDATE_URL");
    expect(buildBat).toContain("LSS 24");

    const bundleServer = readRepo("scripts/bundle-server.mjs");
    for (const entry of ['"index.ts"', '"mcp-gate.ts"', '"harness-mcp-proxy.ts"', '"drivers/agents-proxy.ts"']) {
      expect(bundleServer, entry).toContain(entry);
    }

    const gitignore = readRepo(".gitignore");
    for (const pattern of ["dist", "dist-electron", "dist-server", "release", "build/layers-public/", "*.tsbuildinfo"]) {
      expect(gitignore, pattern).toContain(pattern);
    }
  });

  it("keeps server/orin-token-optimizer.ts and layers/linkedin-* untouched since 75eb50a and wires custom uninstall hook", () => {
    expect(existsSync(join(REPO_ROOT, "server", "orin-token-optimizer.ts"))).toBe(true);
    if (!existsSync(join(REPO_ROOT, ".git"))) return;

    const changed = execFileSync("git", ["diff", "--name-only", "75eb50a"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    })
      .split(/\r?\n/)
      .filter(Boolean);

    expect(changed.filter((f) => f === "server/orin-token-optimizer.ts")).toEqual([]);
    expect(changed.filter((f) => f.startsWith("layers/linkedin-"))).toEqual([]);
    const builderYml = readFileSync(join(REPO_ROOT, "electron-builder.yml"), "utf8");
    expect(builderYml).toContain("include: build/installer.nsh");
    const nsh = readFileSync(join(REPO_ROOT, "build", "installer.nsh"), "utf8");
    expect(nsh).toContain("${isUpdated}");
    expect(nsh).toContain("$APPDATA\\ORIN");
    expect(nsh).toContain("$PROFILE\\.orin");
    expect(nsh).toContain("ORIN-data");
    expect(nsh).toContain("\\engines");
    expect(nsh).not.toMatch(/Delete\s+"[^"]*(messages\.db|crm\.sqlite|workspaces)/i);
  });
});
