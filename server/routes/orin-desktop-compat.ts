// Lightweight desktop-edition compatibility routes for bot-defaults and optional upstream
// Cloud/Team endpoints that the renderer shell polls on boot or view changes, preventing
// noisy 404 retry loops and raw "no route:" banners.
import { loadConfig, saveConfig, type AppConfig } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { serverVersion } from "../environment.ts";
import { newBotDefaultsSchema } from "../new-bot-defaults.ts";
import { parseSkillMd, scanSkillText } from "../skills.ts";
import type { Store } from "../store.ts";
import { PASS, type RouteHandler } from "./pass.ts";

const SUGGESTED_NAMES = ["Assistant", "Scout", "Nova", "Atlas", "Sage", "Milo", "Aria", "Orion"];

function pickSuggestedName(store: Store): string {
  const taken = new Set(store.bots.map((b) => b.name.trim().toLowerCase()));
  for (const name of SUGGESTED_NAMES) {
    if (!taken.has(name.toLowerCase())) return name;
  }
  for (let i = 2; ; i++) {
    const candidate = `Assistant ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export interface OrinDesktopCompatDeps {
  store: Store;
  cfg: AppConfig;
  defaultSelection: () => ModelSelection;
}

export function createOrinDesktopCompatRoutes(deps: OrinDesktopCompatDeps): RouteHandler {
  const { store, cfg, defaultSelection } = deps;

  return async ({ req, res, url, path, method, json, readBody }) => {
    if (method === "GET" && path === "/api/bot-defaults") {
      const parsed = newBotDefaultsSchema.safeParse(cfg.newBotDefaults ?? {});
      const defaults = parsed.success ? parsed.data : newBotDefaultsSchema.parse({});
      const modelSelection = defaultSelection();
      const suggestedName = pickSuggestedName(store);
      const wantsChecker = url.searchParams.get("checker") === "1";
      return json(res, 200, {
        defaults,
        modelSelection,
        suggestedName,
        ...(wantsChecker ? { checkerModelSelection: null } : {}),
      });
    }

    if (path === "/api/me") {
      if (method === "GET") {
        const live = loadConfig();
        const displayName = live.profile?.name?.trim() ?? "";
        return json(res, 200, { displayName, shownAs: displayName || "You" });
      }
      if (method === "PUT") {
        const raw = await readBody(req).catch(() => null);
        const name = raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as { displayName?: unknown }).displayName === "string"
          ? (raw as { displayName: string }).displayName.trim().slice(0, 60)
          : "";
        const live = loadConfig();
        const nextProfile = { ...(live.profile ?? {}), name };
        cfg.profile = nextProfile;
        saveConfig({ profile: nextProfile });
        return json(res, 200, { displayName: name, shownAs: name || "You" });
      }
      return json(res, 405, { error: "method not allowed" });
    }

    if (method === "POST" && path === "/api/bot-defaults/skills/preview") {
      const raw = await readBody(req).catch(() => null);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return json(res, 400, { error: "Skill payload must be a JSON object." });
      }
      const body = raw as { text?: unknown; content?: unknown; source?: unknown };
      const text = typeof body.text === "string" ? body.text : typeof body.content === "string" ? body.content : "";
      if (!text.trim()) {
        return json(res, 400, { error: "Provide a SKILL.md document to preview." });
      }
      const parsed = parseSkillMd(text);
      if ("error" in parsed) {
        return json(res, 400, { error: parsed.error });
      }
      const warnings = scanSkillText(text);
      const source = typeof body.source === "string" && body.source.trim() ? body.source.trim() : "manual";
      return json(res, 200, {
        skills: [{
          name: parsed.name,
          description: parsed.description ?? "",
          warnings,
          source,
          text,
          enabled: warnings.length === 0,
        }],
      });
    }

    if (method === "POST" && path === "/api/bot-defaults/avatar") {
      return json(res, 501, {
        error: "Avatar image generation isn't configured yet — pick a color or upload an image instead.",
      });
    }

    if (method === "GET") {
      switch (path) {
        case "/api/routines":
          return json(res, 200, { routines: [], runs: [] });
        case "/api/routine-runs":
          return json(res, 200, { runs: [] });
        case "/api/webhooks":
          return json(res, 200, { webhooks: [], attempts: [] });
        case "/api/notifications":
          return json(res, 200, { notifications: [] });
        case "/api/app-triggers":
          return json(res, 200, { triggers: [], attempts: [], service: null });
        case "/api/calendar-calls":
          return json(res, 200, { calls: [] });
        case "/api/themes/active":
          return json(res, 200, { id: null, theme: null });
        case "/api/updates/check":
          return json(res, 200, {
            current: serverVersion(),
            install: "desktop",
            available: false,
          });
        case "/api/updates/clis":
          return json(res, 200, { clis: [] });
        case "/api/local-apps":
          return json(res, 200, { apps: [] });
        case "/api/logins":
          return json(res, 200, {
            logins: [],
            onePassword: { connected: false, vaults: [] },
            bitwarden: { connected: false },
            bitwardenSecrets: { connected: false },
          });
        case "/api/phones":
          return json(res, 200, { phones: [] });
        case "/api/needs-you":
          return json(res, 200, { items: [] });
        case "/api/team/people":
          return json(res, 200, { people: [] });
        case "/api/team/my-connections":
          return json(res, 200, { connections: [] });
        case "/api/team/connection-scopes":
          return json(res, 200, { scopes: [] });
        case "/api/share/library":
          return json(res, 200, { team: "", templates: [] });
        case "/api/setup-import":
          return json(res, 200, { skills: [], tools: [] });
        case "/api/org-library":
          return json(res, 200, { skills: [], bots: [], connected: false });
        case "/api/org-library/skills":
          return json(res, 200, { skills: [] });
        case "/api/sidebar-sections":
          return json(res, 200, { sections: store.sections });
        case "/api/computers/usage":
          return json(res, 200, { usage: null });
        case "/api/settings/custom-domain":
          return json(res, 200, { domain: null });
        case "/api/diagnostics/storage":
          return json(res, 200, { storage: null });
        case "/api/connectors/suggestions":
          return json(res, 200, { suggestions: [] });
        case "/api/paused":
          return json(res, 200, { paused: [] });
        case "/api/limit-resets":
          return json(res, 200, { resets: [] });
        case "/api/workspace/banner":
          res.writeHead(204, { "cache-control": "no-store" });
          res.end();
          return;
        default:
          return PASS;
      }
    }

    if (method === "PUT" && path === "/api/themes/active") {
      return json(res, 200, { ok: true });
    }
    if (method === "POST" && (path === "/api/notifications/read-all" || path === "/api/notifications/clear")) {
      return json(res, 200, { ok: true });
    }
    if (method === "POST" && path === "/api/suggested-reply") {
      return json(res, 200, { text: null });
    }
    if (method === "POST" && (path === "/api/helpers/suggestion/not-now" || path === "/api/routine-runs/seen-all")) {
      return json(res, 200, { ok: true });
    }
    if (method === "POST" && path === "/api/inbox/read-all") {
      return json(res, 200, { botId: null, threadId: null, rows: [], anchor: null });
    }
    if (method === "POST" && /^\/api\/threads\/[\w-]+\/messages\/[\w-]+\/reactions$/.test(path)) {
      return json(res, 501, { error: "Message reactions aren't enabled in ORIN." });
    }
    if ((path === "/api/routines" || path.startsWith("/api/routines/") || path === "/api/webhooks" || path.startsWith("/api/webhooks/"))
      && (method === "POST" || method === "PATCH" || method === "DELETE")) {
      return json(res, 501, { error: "Scheduled routines and webhooks aren't enabled in this version of ORIN." });
    }

    return PASS;
  };
}
