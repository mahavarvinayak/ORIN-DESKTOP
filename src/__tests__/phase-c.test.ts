import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { createDesktopUpdater, UPDATES_DISABLED_MESSAGE as ELECTRON_DISABLED_MSG } from "../../electron/updater.mjs";
import { formatLayerKind, formatLayerVersion, HIDDEN_UI_LAYER_IDS, isLayerVisibleInSettings } from "../components/layers/LayersSection";
import { canUnfold, pinnedThreads, threadLabels } from "../components/sidebar-thread-labels";
import { BOT_MENU_ITEMS } from "../components/SidebarBotMenu";
import {
  accountDot,
  simpleUpdateTop,
  toolMenuItems,
  updateLabel,
  updateNoteworthy,
  updatePhase,
} from "../components/SidebarProfileMenu";
import { skillBurgerEnabled } from "../lib/feature-flags";
import {
  setOnlyThreadsUnfolded,
  setThreadsUnfolded,
  unfoldedThreadBots,
} from "../lib/thread-fold-preferences";
import {
  UPDATES_DISABLED_MESSAGE,
  updaterConfigured,
  updaterMessage,
  type UpdaterState,
} from "../lib/updater";

const ROOT = resolve(import.meta.dirname, "../..");
const readRepo = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("Phase C1: Settings layout wrapper, copy cleanup & layer filtering", () => {
  it("wraps SettingsWindow dialog in SettingsLook.Provider and data-settings-look=simple", () => {
    const src = readRepo("src/components/settings/SettingsWindow.tsx");
    expect(src).toContain("<SettingsLook.Provider value={true}>");
    expect(src).toContain("</SettingsLook.Provider>");
    expect(src).toContain('data-settings-look="simple"');
  });

  it("wraps EmailCard in SettingsRows and strips user-facing OAuth/MCP jargon", () => {
    const src = readRepo("src/components/settings/pages/OrinSettingsPages.tsx");
    expect(src).toMatch(/<SettingsRows>\s*<EmailCard \/>\s*<\/SettingsRows>/);
    expect(src).toContain('title="One-Click Email Sign-In"');
    expect(src).not.toContain("via OAuth");
    expect(src).not.toContain("ORIN Email OAuth Bridge");
    expect(src).not.toContain("Checking managed OAuth status");
    expect(src).not.toContain("LinkedIn MCP connected");
    expect(src).not.toContain("LinkedIn MCP session verified");
    expect(src).not.toContain("Connected via local LinkedIn MCP");
  });

  it("cleans legacy Skin default, Routines/Triggers, and updater unavailable copy in en.json", () => {
    const en = JSON.parse(readRepo("src/locales/en.json")) as Record<string, string>;
    expect(en["settings.font.skin"]).toBe("Theme default");
    expect(en["sidebar.toolsLayout.subtitle"]).not.toMatch(/Routines|Triggers/);
    expect(en["update.error.unavailable"]).toBe(UPDATES_DISABLED_MESSAGE);
  });

  it("hides redundant aiosmtplib and imap-tools rows and formats layer kind/version cleanly", () => {
    expect(HIDDEN_UI_LAYER_IDS.has("aiosmtplib")).toBe(true);
    expect(HIDDEN_UI_LAYER_IDS.has("imap-tools")).toBe(true);
    expect(isLayerVisibleInSettings({ id: "aiosmtplib" })).toBe(false);
    expect(isLayerVisibleInSettings({ id: "imap-tools" })).toBe(false);
    expect(isLayerVisibleInSettings({ id: "agent-browser" })).toBe(true);

    expect(formatLayerVersion("0.36.0-omb.1")).toBe("0.36.0");
    expect(formatLayerVersion("1.2.3-omb.42-rc.1")).toBe("1.2.3");
    expect(formatLayerVersion("0.45.1")).toBe("0.45.1");

    expect(formatLayerKind("skill-pack")).toBe("Skill pack");
    expect(formatLayerKind("engine")).toBe("Engine");
    expect(formatLayerKind("runtime")).toBe("Runtime");
    expect(formatLayerKind("mcp")).toBe("Integration");
    expect(formatLayerKind("tool")).toBe("Tool");
  });
});

describe("Phase C2: Calm neutral updater state when unconfigured", () => {
  it("reports idle + configured: false from createDesktopUpdater without ORIN_UPDATE_URL or app-update.yml", async () => {
    const home = mkdtempSync(join(tmpdir(), "orin-updater-test-"));
    const sent: unknown[] = [];
    try {
      const updater = createDesktopUpdater({
        app: { isPackaged: false, getVersion: () => "0.1.0" },
        env: {},
        orinHomeDir: () => home,
        getWindow: () => ({
          isDestroyed: () => false,
          webContents: { send: (_ch: string, payload: unknown) => sent.push(payload) },
        }),
        onQuitting: () => {},
        stopServer: () => {},
        updaterModulePath: undefined,
        log: () => {},
      });

      expect(updater.isConfigured()).toBe(false);
      const initial = updater.getState() as UpdaterState;
      expect(initial.status).toBe("idle");
      expect(initial.configured).toBe(false);
      expect(initial.message).toBe(ELECTRON_DISABLED_MSG);

      await updater.check({ background: false });
      const after = updater.getState() as UpdaterState;
      expect(after.status).toBe("idle");
      expect(after.configured).toBe(false);
      expect(after.messageCode).toBeUndefined();
      expect(after.message).toBe(ELECTRON_DISABLED_MSG);
      expect(sent.length).toBeGreaterThan(0);
      expect(readRepo("electron/main.mjs")).toContain("configured: false");
      expect(readRepo("src/components/settings/pages/OrinSettingsPages.tsx")).toContain("Not enabled");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("maps unconfigured and legacy unavailable states to calm non-error UI without retry or red dot", () => {
    const unconfigured: UpdaterState = { status: "idle", configured: false };
    const legacyUnavailable: UpdaterState = { status: "error", messageCode: "unavailable", retryable: false };

    for (const state of [unconfigured, legacyUnavailable]) {
      expect(updaterConfigured(state)).toBe(false);
      const msg = updaterMessage(state);
      expect(msg).toBe(UPDATES_DISABLED_MESSAGE);
      expect(msg).not.toMatch(/Quit and reopen|unavailable/i);

      const phase = updatePhase(state, false);
      expect(phase).toBe("unconfigured");
      expect(updateLabel(phase, state)).toBe(UPDATES_DISABLED_MESSAGE);
      expect(updateNoteworthy(phase, false)).toBe(false);
      expect(simpleUpdateTop({ phase, source: "desktop", retryable: false })).toBeNull();
    }

    expect(accountDot({ automationsNeedYou: false, update: null })).toBeNull();
  });

  it("preserves real error reporting and retry when the updater feed is configured", () => {
    const netError: UpdaterState = {
      status: "error",
      configured: true,
      messageCode: "network",
      retryable: true,
    };
    expect(updaterConfigured(netError)).toBe(true);
    const phase = updatePhase(netError, false);
    expect(phase).toBe("error");
    expect(updateNoteworthy(phase, false)).toBe(true);
    const top = simpleUpdateTop({ phase, source: "desktop", retryable: true });
    expect(top).not.toBeNull();
    expect(simpleUpdateTop({ phase: "error", source: "desktop", retryable: false })).toBeNull();
    expect(accountDot({ automationsNeedYou: false, update: "failed" })).toBe("danger");
  });
});

describe("Phase C3: Profile menu trim & skillBurgerEnabled default", () => {
  it("defaults skillBurgerEnabled to false unless explicitly true", () => {
    expect(skillBurgerEnabled(undefined)).toBe(false);
    expect(skillBurgerEnabled({})).toBe(false);
    expect(skillBurgerEnabled({ features: {} })).toBe(false);
    expect(skillBurgerEnabled({ features: { skillBurger: false } })).toBe(false);
    expect(skillBurgerEnabled({ features: { skillBurger: true } })).toBe(true);
  });

  it("omits Automations, Published apps, Skill Burgers, and Team map from toolMenuItems", () => {
    const noop = () => {};
    const items = toolMenuItems({
      activeView: "chat",
      automationsNeedYou: true,
      onAutomations: noop,
      onTeamMap: noop,
      onPublishedApps: noop,
      onSkillBurgers: noop,
      onTeamFiles: noop,
      archived: { count: 2, open: noop },
    });
    const keys = items.map((item) => item.key);
    expect(keys).toEqual(["team-files", "archived"]);
    expect(keys).not.toContain("team-map");
    expect(keys).not.toContain("automations");
    expect(keys).not.toContain("published-apps");
    expect(keys).not.toContain("skill-burgers");
  });

  it("suppresses automations red dot in SidebarProfileMenu", () => {
    const src = readRepo("src/components/SidebarProfileMenu.tsx");
    expect(src).toContain("const needsYou = false;");
    expect(src).not.toContain("onPublishedApps:");
    expect(src).not.toContain("onSkillBurgers:");
    expect(src).not.toContain("onAutomations:");
    expect(src).not.toContain("onTeamMap:");
  });
});

describe("Phase C4: No hover + on bots & strictly 5-item bot menu", () => {
  it("locks BOT_MENU_ITEMS to exactly the 5 approved actions with no flyouts", () => {
    expect([...BOT_MENU_ITEMS]).toEqual([
      "New chat",
      "Edit bot",
      "Rename",
      "Clear chats",
      "Delete bot",
    ]);
    const src = readRepo("src/components/SidebarBotMenu.tsx");
    expect(src.match(/data-bot-menu-item=\{key\}/g) ?? []).toHaveLength(1);
    const itemKeys = [...src.matchAll(/^\s{12}"(new-chat|edit-bot|rename|clear-chats|delete-bot)",$/gm)].map((m) => m[1]);
    expect(itemKeys).toEqual(["new-chat", "edit-bot", "rename", "clear-chats", "delete-bot"]);
    expect(src.match(/\{item\(/g) ?? []).toHaveLength(5);
    for (const label of ["\"New chat\"", "\"Edit bot\"", "\"Rename\"", "\"Clear chats\"", "\"Delete bot\""]) {
      expect(src).toContain(label);
    }
    expect(src).not.toContain("data-bot-menu-flyout");
    expect(src).not.toContain("submenuIntent");
    expect(src).not.toContain("duplicateBot");
    expect(src).not.toContain("copyConversationId");
    expect(src).not.toContain("markUnread");
  });

  it("removes hover + button from ThreadFoldChevron and BotListItem", () => {
    const labelsSrc = readRepo("src/components/SidebarThreadLabels.tsx");
    expect(labelsSrc).not.toContain("data-bot-new-thread");
    expect(labelsSrc).not.toContain("<Plus");

    const sidebarSrc = readRepo("src/components/Sidebar.tsx");
    expect(sidebarSrc).not.toContain('right-[3.75rem]');
  });
});

describe("Phase C5: Accordion per-bot chat history (incl. Chief of Staff, 1 chat, uncapped)", () => {
  beforeEach(() => {
    setOnlyThreadsUnfolded(null);
  });

  it("supports accordion-style single-bot unfolding via setOnlyThreadsUnfolded", () => {
    setThreadsUnfolded("a", true);
    setThreadsUnfolded("b", true);
    expect(unfoldedThreadBots().size).toBe(2);

    setOnlyThreadsUnfolded("chief");
    expect([...unfoldedThreadBots()]).toEqual(["chief"]);

    setOnlyThreadsUnfolded("sales");
    expect([...unfoldedThreadBots()]).toEqual(["sales"]);

    setOnlyThreadsUnfolded(null);
    expect(unfoldedThreadBots().size).toBe(0);
  });

  it("allows unfolding even a single chat (or threadId fallback when tasks is empty)", () => {
    expect(canUnfold({ tasks: [] })).toBe(false);
    expect(canUnfold({ threadId: "t-only", tasks: [] })).toBe(true);
    expect(
      canUnfold({
        threadId: "t1",
        tasks: [{ threadId: "t1", title: "Hello", createdAt: 1 }],
      }),
    ).toBe(true);
  });

  it("returns all open chats when unfolded with no 4-chat or 7-day cap", () => {
    const now = Date.UTC(2026, 11, 17);
    const day = 24 * 60 * 60 * 1000;
    const tasks = Array.from({ length: 12 }, (_, idx) => ({
      threadId: `t-${idx + 1}`,
      title: `Chat ${idx + 1}`,
      createdAt: now - (idx + 1) * 10 * day,
      updatedAt: now - (idx + 1) * 10 * day,
    }));
    const result = threadLabels(
      { threadId: "t-1", mainThreadId: "t-12", tasks },
      {},
      { unfolded: true, current: "t-5", rowThreadId: "t-1", now },
    );
    expect(result.rows).toHaveLength(12);
    expect(result.more).toBe(0);
    expect(result.rows[0]?.task.threadId).toBe("t-12");
    expect(result.rows[1]?.task.threadId).toBe("t-1");
    expect(result.rows.find((r) => r.task.threadId === "t-5")?.current).toBe(true);

    const pinnedSingle = pinnedThreads({
      tasks: [{ threadId: "p1", title: "Pinned", createdAt: 1, pinned: true }],
    });
    expect(pinnedSingle.map((t) => t.threadId)).toEqual(["p1"]);
  });

  it("keeps Chief of Staff and pinned bots in the accordion list without withPrimaryTile", () => {
    const sidebarSrc = readRepo("src/components/Sidebar.tsx");
    expect(sidebarSrc).not.toContain("withPrimaryTile");
    expect(sidebarSrc).toContain("setOnlyThreadsUnfolded");
    expect(sidebarSrc).toContain("unsectionedChief: primaryChief");
    expect(sidebarSrc).toContain("pinnedBots: []");
    expect(sidebarSrc).toContain("Number.POSITIVE_INFINITY");
  });
});
