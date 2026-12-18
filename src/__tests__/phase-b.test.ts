import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  agentBrowserIntegration,
  layerBinaryPath,
  resolveAgentBrowserBinary,
} from "../../server/browser-engine.ts";
import { CRM_TOOL_DEFINITIONS, CRM_TOOL_NAMES, crmRpc } from "../../server/crm/mcp-tools.ts";
import { availableTools } from "../../server/drivers/agents-catalog.ts";
import { catalogProfileFromEnv } from "../../server/drivers/agents-catalog-profile.ts";
import { agentsMcp } from "../../server/drivers/agents-mcp.ts";
import { parseHarnessMcpKind } from "../../server/harness-mcp-request.ts";
import type { LayerSkillEntry } from "../../server/layers/skills.ts";
import { isLinkedInToolAllowed } from "../../server/linkedin-guard.ts";
import { gateServer } from "../../server/mcp-gate-config.ts";
import {
  ENGINE_TOOL_DEFINITIONS,
  enginesRpc,
  type EngineExecOptions,
  type EngineToolResult,
} from "../../server/orin-engines-mcp.ts";
import {
  clearSkillCatalogCache,
  isSafeSkillId,
  routeSkillsPromptPart,
  SKILL_MCP_TOOL_DEFINITIONS,
  skillsRpc,
  type SkillsToolResult,
} from "../../server/orin-skills-mcp.ts";
import { allowedAgentToolsFor } from "../../server/orin-turn-engine.ts";
import { createSetupRequestRoutes, type SetupRequestStore } from "../../server/routes/setup-request.ts";
import type { BotRecord, Message, TaskRecord } from "../../server/store.ts";
import { buildSystemPrompt } from "../../server/system-prompt.ts";
import { ToolResults } from "../../server/tool-results.ts";

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "orin-pb-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      rmSync(dir, { recursive: true, force: true });
    });
}

function mockUrl(scheme: "http" | "https", host: string, path = "/"): string {
  return `${scheme}://${host}${path}`;
}

describe("Phase B: agents catalog allowlist & dead-tool kill (B6)", () => {
  const baseEnv = (chief: boolean): NodeJS.ProcessEnv => ({
    ORIN_BOT_ID: chief ? "chief" : "lead-researcher",
    ORIN_THREAD_ID: "t-1",
    ORIN_LOCAL_VM: "0",
    ORIN_SKILL_BURGER: "0",
    ORIN_MEMORY_ENABLED: "0",
    ORIN_TEAMMATE_SKILLS: "0",
    ORIN_CHIEF_OF_STAFF: chief ? "1" : "0",
    ORIN_ALLOWED_AGENT_TOOLS: allowedAgentToolsFor(chief).join(","),
  });

  const liveBackedRoutes: Record<string, string> = {
    list_bots: "GET /api/internal/agents",
    coordinate_bots: "POST /api/internal/coordinate-bots",
    assignment_status: "GET /api/internal/assignment-status",
    list_models: "GET /api/internal/models",
    tool_result_read: "GET /api/internal/tool-result",
    list_team_setup: "GET /api/internal/team-setup-catalog",
    list_team_library: "GET /api/internal/team-library",
  };

  for (const chief of [false, true]) {
    it(`advertises only live-backed tools for ${chief ? "chief" : "specialist"} bot`, () => {
      const profile = catalogProfileFromEnv(baseEnv(chief));
      const tools = availableTools(profile);
      const names = tools.map((t) => t.name);

      expect(names).not.toContain("vm_exec");
      expect(names).not.toContain("agents_vm_exec");
      expect(names).not.toContain("publish_page");
      expect(names).not.toContain("publish_app");
      expect(names).not.toContain("run_workflow");
      expect(names).not.toContain("workflow_edit");
      expect(names).not.toContain("memory_update");
      expect(names).not.toContain("select_computer");
      expect(names).not.toContain("propose_team_setup");

      const expected = allowedAgentToolsFor(chief);
      expect(names.length).toBe(expected.length);
      for (const name of names) {
        expect(CRM_TOOL_NAMES.has(name) || Boolean(liveBackedRoutes[name])).toBe(true);
      }
      if (chief) {
        expect(names).toContain("list_team_setup");
        expect(names).toContain("list_team_library");
      } else {
        expect(names).not.toContain("list_team_setup");
        expect(names).not.toContain("list_team_library");
      }
    });
  }

  it("blocks direct tools/call to vm_exec even if requested", async () => {
    const rpc = agentsMcp({
      ...baseEnv(false),
      ORIN_HARNESS_URL: mockUrl("http", "127.0.0.1:9899", "").replace(/\/$/, ""),
      ORIN_COMMS_TOKEN: "tok-test",
    });
    const reply = (await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "vm_exec", arguments: { command: "echo hi" } },
    })) as { result?: { isError?: boolean }; error?: unknown };
    expect(reply?.result?.isError === true || Boolean(reply?.error)).toBe(true);
  });

  it("recognizes engines and skills harness MCP kinds", () => {
    expect(parseHarnessMcpKind("engines")).toBe("engines");
    expect(parseHarnessMcpKind("skills")).toBe("skills");
  });

  it("stores and reads overflow tool results scoped to owner", () => {
    const results = new ToolResults(() => 1_700_000_000_000);
    const saved = results.save({ botId: "b1", threadId: "t1" }, "hello world", false);
    expect(saved.id).toMatch(/^r-[0-9a-f-]{36}$/);
    const readOwn = results.read({ botId: "b1", threadId: "t1" }, saved.id, 6);
    expect(readOwn?.text).toBe("world");
    const readOther = results.read({ botId: "b2", threadId: "t1" }, saved.id, 0);
    expect(readOther).toBeNull();
  });
});

describe("Phase B: CRM MCP RPC (B1)", () => {
  const fakeService = {} as never;

  it("lists all CRM tools", async () => {
    const res = await crmRpc({ method: "tools/list" }, { service: fakeService });
    expect("tools" in res && res.tools.length).toBe(CRM_TOOL_DEFINITIONS.length);
    expect(CRM_TOOL_DEFINITIONS.length).toBeGreaterThanOrEqual(9);
  });

  it("returns isError for unknown tool and throws 400 for unsupported method", async () => {
    const unknown = await crmRpc(
      { method: "tools/call", params: { name: "orin_nonexistent", arguments: {} } },
      { service: fakeService },
    );
    expect("isError" in unknown && unknown.isError).toBe(true);

    await expect(crmRpc({ method: "resources/list" }, { service: fakeService })).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe("Phase B: local engines MCP RPC (B2)", () => {
  const calls: Array<{ file: string; args: readonly string[]; opts: EngineExecOptions }> = [];
  const makeDeps = (overrides: Partial<Parameters<typeof enginesRpc>[1]> = {}) => ({
    dataDir: "C:\\orin-test",
    platform: "win32" as const,
    exists: () => true,
    isEnabled: () => true,
    resolveHost: async (host: string) => (host === "internal.example.org" ? ["192.168.1.10"] : ["93.184.216.34"]),
    exec: async (file: string, args: readonly string[], opts: EngineExecOptions) => {
      calls.push({ file, args, opts });
      return { code: 0, stdout: '{"ok":true}', stderr: "" };
    },
    ...overrides,
  });

  it("lists all 8 engine tools", async () => {
    const listed = await enginesRpc({ method: "tools/list" }, makeDeps());
    expect("tools" in listed && listed.tools.length).toBe(8);
    expect(ENGINE_TOOL_DEFINITIONS.length).toBe(8);
  });

  it("reports engine status accurately", async () => {
    const res = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_engines_status", arguments: {} } },
      makeDeps({
        exists: (p) => p.includes("obscura"),
        isEnabled: (id) => id !== "jobspy",
      }),
    )) as EngineToolResult;
    expect(res.isError).toBeUndefined();
    const parsed = JSON.parse(res.content[0]!.text) as { engines: Array<{ id: string; ready: boolean; enabled: boolean; installed: boolean }> };
    expect(parsed.engines.find((e) => e.id === "obscura")?.ready).toBe(true);
    expect(parsed.engines.find((e) => e.id === "jobspy")?.enabled).toBe(false);
    expect(parsed.engines.find((e) => e.id === "theharvester")?.installed).toBe(false);
  });

  it("runs obscura with shell:false and blocks private hosts & leading-dash selectors", async () => {
    calls.length = 0;
    const good = (await enginesRpc(
      {
        method: "tools/call",
        params: {
          name: "orin_fetch_page",
          arguments: { url: mockUrl("https", "example.org", "/pricing"), dump: "markdown", selector: "main" },
        },
      },
      makeDeps({ exec: async (file, args, opts) => { calls.push({ file, args, opts }); return { code: 0, stdout: "# Pricing", stderr: "" }; } }),
    )) as EngineToolResult;
    expect(good.isError).toBeUndefined();
    expect(good.content[0]!.text).toBe("# Pricing");
    expect(calls[0]!.opts.shell).toBe(false);
    expect(calls[0]!.opts.windowsHide).toBe(true);
    expect(calls[0]!.args).toContain("fetch");
    expect(calls[0]!.args).toContain("--dump");
    expect(calls[0]!.args).toContain("markdown");
    expect(calls[0]!.args).toContain("--selector");
    expect(calls[0]!.args).toContain("main");

    for (const badUrl of [
      mockUrl("http", "127.0.0.1:9899", "/api/crm"),
      mockUrl("http", "10.0.0.5", "/"),
      mockUrl("http", "169.254.169.254", "/latest/meta-data"),
      mockUrl("http", "localhost:3000", "/"),
      mockUrl("https", "internal.example.org", "/"),
    ]) {
      const bad = (await enginesRpc(
        { method: "tools/call", params: { name: "orin_fetch_page", arguments: { url: badUrl } } },
        makeDeps(),
      )) as EngineToolResult;
      expect(bad.isError).toBe(true);
    }

    const badSel = (await enginesRpc(
      {
        method: "tools/call",
        params: { name: "orin_fetch_page", arguments: { url: mockUrl("https", "example.org"), selector: "--eval" } },
      },
      makeDeps(),
    )) as EngineToolResult;
    expect(badSel.isError).toBe(true);
  });

  it("runs remaining 5 engines with shell:false and validates inputs", async () => {
    calls.length = 0;
    const emailRes = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_verify_email", arguments: { email: "alex@acme.org", check_gravatar: false } } },
      makeDeps(),
    )) as EngineToolResult;
    expect(emailRes.isError).toBeUndefined();
    expect(calls.at(-1)!.opts.shell).toBe(false);
    expect(calls.at(-1)!.args).toEqual(["--check-gravatar", "false", "alex@acme.org"]);

    const dnsRes = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_check_domain_dns", arguments: { domain: "acme.org", skip_tls: true } } },
      makeDeps(),
    )) as EngineToolResult;
    expect(dnsRes.isError).toBeUndefined();
    expect(calls.at(-1)!.opts.shell).toBe(false);
    expect(calls.at(-1)!.args[0]).toBe("-c");
    expect(calls.at(-1)!.args[2]).toBe("acme.org");
    expect(calls.at(-1)!.args[3]).toBe("1");

    const mapsRes = (await enginesRpc(
      {
        method: "tools/call",
        params: { name: "orin_search_google_maps", arguments: { queries: ["dentists in Austin"], depth: 2, extract_email: true } },
      },
      makeDeps({
        exec: async (file, args, opts) => {
          calls.push({ file, args, opts });
          const outIdx = args.indexOf("-results");
          writeFileSync(args[outIdx + 1]!, '{"title":"Smile Clinic"}\n', "utf8");
          return { code: 0, stdout: "", stderr: "" };
        },
      }),
    )) as EngineToolResult;
    expect(mapsRes.isError).toBeUndefined();
    expect(calls.at(-1)!.opts.shell).toBe(false);
    expect(mapsRes.content[0]!.text).toContain("Smile Clinic");

    const jobsRes = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_search_jobs", arguments: { search_term: "Account Executive", sites: ["indeed"] } } },
      makeDeps(),
    )) as EngineToolResult;
    expect(jobsRes.isError).toBeUndefined();
    expect(calls.at(-1)!.opts.shell).toBe(false);
    expect(JSON.parse(calls.at(-1)!.args[2]!).search_term).toBe("Account Executive");

    const badSite = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_search_jobs", arguments: { search_term: "AE", sites: ["unknown"] } } },
      makeDeps(),
    )) as EngineToolResult;
    expect(badSite.isError).toBe(true);

    const harvRes = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_search_domain_osint", arguments: { domain: "acme.org", sources: ["crtsh"], limit: 50 } } },
      makeDeps({
        exec: async (file, args, opts) => {
          calls.push({ file, args, opts });
          const fIdx = args.indexOf("-f");
          writeFileSync(`${args[fIdx + 1]!}.json`, '{"hosts":["app.acme.org"]}', "utf8");
          return { code: 0, stdout: "", stderr: "" };
        },
      }),
    )) as EngineToolResult;
    expect(harvRes.isError).toBeUndefined();
    expect(calls.at(-1)!.opts.shell).toBe(false);
    expect(harvRes.content[0]!.text).toContain("app.acme.org");

    const badDash = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_check_domain_dns", arguments: { domain: "--version" } } },
      makeDeps(),
    )) as EngineToolResult;
    expect(badDash.isError).toBe(true);
  });

  it("handles missing binary, disabled layer, and output truncation", async () => {
    const missing = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_verify_email", arguments: { email: "a@acme.org" } } },
      makeDeps({ exists: () => false }),
    )) as EngineToolResult;
    expect(missing.isError).toBe(true);
    expect(missing.content[0]!.text).toMatch(/not installed/i);

    const disabled = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_verify_email", arguments: { email: "a@acme.org" } } },
      makeDeps({ isEnabled: () => false }),
    )) as EngineToolResult;
    expect(disabled.isError).toBe(true);
    expect(disabled.content[0]!.text).toMatch(/disabled/i);

    const truncated = (await enginesRpc(
      { method: "tools/call", params: { name: "orin_verify_email", arguments: { email: "a@acme.org" } } },
      makeDeps({
        maxOutputChars: 50,
        exec: async () => ({ code: 0, stdout: "x".repeat(200), stderr: "" }),
      }),
    )) as EngineToolResult;
    expect(truncated.isError).toBeUndefined();
    expect(truncated.content[0]!.text).toContain("[Output truncated at 50 characters");
  });
});

describe("Phase B: LinkedIn read-only gating (B3)", () => {
  it("wraps LinkedIn stdio server with ORIN_GATE_LINKEDIN_GUARD=1", () => {
    const gated = gateServer({
      name: "linkedin",
      server: { command: "mcp-server-linkedin", args: [], env: {} },
      threadId: "t-li",
      budget: 0,
    });
    expect(gated).not.toBeNull();
    expect(gated?.env.ORIN_GATE_LINKEDIN_GUARD).toBe("1");
  });

  it("allows read-only tools and blocks write actions", () => {
    expect(isLinkedInToolAllowed("get_person_profile")).toBe(true);
    expect(isLinkedInToolAllowed("search_people")).toBe(true);
    expect(isLinkedInToolAllowed("get_company_profile")).toBe(true);
    expect(isLinkedInToolAllowed("send_message")).toBe(false);
    expect(isLinkedInToolAllowed("create_post")).toBe(false);
    expect(isLinkedInToolAllowed("connect_user")).toBe(false);
    expect(isLinkedInToolAllowed("like_post")).toBe(false);
    expect(isLinkedInToolAllowed("comment_on_post")).toBe(false);
    expect(isLinkedInToolAllowed("follow_company")).toBe(false);
  });
});

describe("Phase B: browser version & layer fallback (B4)", () => {
  it("pins layers/agent-browser/layer.json to 0.45.1", () => {
    const raw = readFileSync(resolve(process.cwd(), "layers", "agent-browser", "layer.json"), "utf8");
    const manifest = JSON.parse(raw) as { version?: string };
    expect(manifest.version).toBe("0.45.1");
    expect(raw).not.toContain("0.36.0-omb.1");
  });

  it("resolves DATA_DIR/engines/agent-browser/agent-browser.exe and carries egressPort", async () => {
    await withTempDir((dir) => {
      const exe = layerBinaryPath(dir, "win32");
      mkdirSync(join(dir, "engines", "agent-browser"), { recursive: true });
      writeFileSync(exe, "stub", "utf8");
      const found = resolveAgentBrowserBinary({ dataDir: dir, platform: "win32", env: {} });
      expect(found).toBe(exe);

      const integration = agentBrowserIntegration({
        binaryPath: exe,
        session: "bot-test",
        encryptionKey: "a".repeat(64),
        egressPort: 43210,
        dataDir: dir,
        platform: "win32",
        env: {},
      });
      expect(integration.env.AGENT_BROWSER_PROXY).toContain("43210");
    });
  });
});

describe("Phase B: skills MCP & per-turn routing (B5)", () => {
  it("searches, reads, routes top 3-5, and blocks traversal/outside/symlink/flagged skills", async () => {
    clearSkillCatalogCache();
    await withTempDir((root) => {
      const packDir = join(root, "packs", "gtm-agents");
      const outsideDir = join(root, "outside");
      mkdirSync(packDir, { recursive: true });
      mkdirSync(outsideDir, { recursive: true });

      const makeSkill = (slug: string, name: string, desc: string, warnings: string[] = []): LayerSkillEntry => {
        const file = join(packDir, `${slug}.md`);
        writeFileSync(file, `Body for ${name}`, "utf8");
        return { layerId: "gtm-agents", path: `${slug}.md`, file, name, description: desc, tags: ["outreach", "cold-email"], warnings };
      };

      const outsideFile = join(outsideDir, "secret.md");
      writeFileSync(outsideFile, "TOP SECRET", "utf8");

      const symlinkFile = join(packDir, "link-skill.md");
      let symlinkCreated = false;
      try {
        symlinkSync(outsideFile, symlinkFile);
        symlinkCreated = true;
      } catch {
        // Windows without Developer Mode may disallow symlink creation; skip only symlink assertion.
      }

      const entries: LayerSkillEntry[] = [
        makeSkill("cold-email-1", "Cold Email Opener", "Write personalized cold email openers for B2B outreach"),
        makeSkill("cold-email-2", "Cold Email Followup", "Follow-up sequence for outreach"),
        makeSkill("cold-email-3", "Objection Handling", "Handle outreach and cold email objections"),
        makeSkill("cold-email-4", "CTA Variants", "Cold email CTA testing"),
        makeSkill("cold-email-5", "Subject Lines", "High open rate cold email subjects"),
        makeSkill("cold-email-6", "Tone Guide", "Cold email copywriting tone"),
        makeSkill("flagged-skill", "Flagged", "Should be hidden", ["suspicious prompt"]),
        { layerId: "gtm-agents", path: "escaped.md", file: outsideFile, name: "Escaped", description: "Outside root", warnings: [] },
        ...(symlinkCreated
          ? [{ layerId: "gtm-agents", path: "link-skill.md", file: symlinkFile, name: "Link", description: "Symlink", warnings: [] }]
          : []),
      ];
      const deps = { loadSkills: () => entries, allowedRoots: [join(root, "packs")] };

      expect(isSafeSkillId("gtm-agents/cold-email-1")).toBe(true);
      expect(isSafeSkillId("../secret")).toBe(false);
      expect(isSafeSkillId("gtm-agents/../../etc/passwd")).toBe(false);
      expect(isSafeSkillId("gtm-agents\\cold-email-1")).toBe(false);

      const routed = routeSkillsPromptPart(
        { id: "outreach-writer", name: "Outreach Writer" },
        "Draft a cold email sequence",
        deps,
      );
      expect(routed?.id).toBe("skill-instructions");
      const bulletCount = (routed?.text.match(/^- gtm-agents\//gmu) ?? []).length;
      expect(bulletCount).toBeGreaterThanOrEqual(3);
      expect(bulletCount).toBeLessThanOrEqual(5);

      const prompt = buildSystemPrompt("You are Outreach Writer.", "", routed ? [routed] : [], undefined, {
        pagesOff: true,
        icp: null,
      });
      expect(prompt.volatile).toContain("skill-instructions".length > 0 ? "gtm-agents/" : "");
      expect(prompt.stable).not.toContain("Installed ORIN skill playbooks");
      expect(prompt.text).not.toContain("publish_page");

      return (async () => {
        const listed = await skillsRpc({ method: "tools/list" }, deps);
        expect("tools" in listed && listed.tools.length).toBe(SKILL_MCP_TOOL_DEFINITIONS.length);

        const search = (await skillsRpc(
          { method: "tools/call", params: { name: "orin_search_skills", arguments: { query: "follow-up" } } },
          deps,
        )) as SkillsToolResult;
        expect(search.isError).toBeUndefined();
        expect(search.content[0]!.text).toContain("gtm-agents/cold-email-2");
        expect(search.content[0]!.text).not.toContain("flagged-skill");

        const readOk = (await skillsRpc(
          { method: "tools/call", params: { name: "orin_read_skill", arguments: { id: "gtm-agents/cold-email-1" } } },
          deps,
        )) as SkillsToolResult;
        expect(readOk.isError).toBeUndefined();
        expect(readOk.content[0]!.text).toContain("Body for Cold Email Opener");

        const traversal = (await skillsRpc(
          { method: "tools/call", params: { name: "orin_read_skill", arguments: { id: "gtm-agents/../secret" } } },
          deps,
        )) as SkillsToolResult;
        expect(traversal.isError).toBe(true);

        const escaped = (await skillsRpc(
          { method: "tools/call", params: { name: "orin_read_skill", arguments: { id: "gtm-agents/escaped" } } },
          deps,
        )) as SkillsToolResult;
        expect(escaped.isError).toBe(true);

        if (symlinkCreated) {
          const sym = (await skillsRpc(
            { method: "tools/call", params: { name: "orin_read_skill", arguments: { id: "gtm-agents/link-skill" } } },
            deps,
          )) as SkillsToolResult;
          expect(sym.isError).toBe(true);
        }
      })();
    });
  });
});

describe("Phase B: setup-request routes (B7)", () => {
  function makeHarness() {
    const bot = { id: "bot-1", name: "Scout", threadId: "th-1" } as BotRecord;
    const task: TaskRecord = { threadId: "th-1", title: "Chat", createdAt: 1 } as TaskRecord;
    const messages: Message[] = [
      { id: "m-0", role: "bot", kind: "text", text: "Hi!", at: 1, setupOffer: true } as Message,
    ];
    let busy = false;
    let nextId = 1;
    let failStart: unknown = null;
    const started: Array<{ botId: string; text: string; threadId?: string }> = [];

    const store: SetupRequestStore = {
      bot: (id) => (id === bot.id ? bot : null),
      taskByThread: (botId, threadId) => (botId === bot.id && threadId === task.threadId ? task : undefined),
      activePath: () => messages,
      appendMessage: (_threadId, msg) => {
        const created = { ...msg, id: `m-${nextId++}`, at: 100 } as Message;
        messages.push(created);
        return created;
      },
      patchMessage: (_threadId, messageId, patch) => {
        const found = messages.find((m) => m.id === messageId);
        if (!found) return null;
        Object.assign(found, patch);
        return found;
      },
      patchTask: (_botId, _threadId, patch) => {
        Object.assign(task, patch);
        return task;
      },
    };

    const handler = createSetupRequestRoutes({
      store,
      threadBusy: () => busy,
      language: () => "en",
      now: () => 12345,
      startTurn: async (botId, text, opts) => {
        if (failStart) throw failStart;
        started.push({ botId, text, threadId: opts?.threadId });
        return store.appendMessage(opts?.threadId ?? bot.threadId, { role: "user", kind: "text", text });
      },
    });

    const invoke = async (method: string, path: string, body: unknown) => {
      let status = 0;
      let payload: unknown = null;
      const res = { headersSent: false, writableEnded: false } as unknown as ServerResponse;
      await handler({
        req: {} as IncomingMessage,
        res,
        url: new URL(path, mockUrl("http", "127.0.0.1:9899", "")),
        path,
        method,
        auth: { kind: "loopback", scopes: ["admin"] },
        json: (_r, s, b) => {
          status = s;
          payload = b;
        },
        readBody: async () => body,
      });
      return { status, payload: payload as Record<string, unknown> };
    };

    return { task, messages, started, invoke, setBusy: (v: boolean) => { busy = v; }, setFailStart: (e: unknown) => { failStart = e; } };
  }

  it("handles POST without text, POST with text, DELETE, 404, 409", async () => {
    const h = makeHarness();

    const notFound = await h.invoke("POST", "/api/bots/missing/setup-request", { threadId: "th-1" });
    expect(notFound.status).toBe(404);

    h.setBusy(true);
    const busyRes = await h.invoke("POST", "/api/bots/bot-1/setup-request", { threadId: "th-1", text: "Research" });
    expect(busyRes.status).toBe(409);
    h.setBusy(false);

    const other = await h.invoke("POST", "/api/bots/bot-1/setup-request", { threadId: "th-1" });
    expect(other.status).toBe(200);
    expect(h.task.setupRequest).toEqual({ at: 12345 });
    expect(h.messages[0]!.setupOffer).toBeUndefined();
    expect(h.messages.length).toBe(2);

    // Idempotent second POST without text
    const otherAgain = await h.invoke("POST", "/api/bots/bot-1/setup-request", { threadId: "th-1" });
    expect(otherAgain.status).toBe(200);
    expect(h.messages.length).toBe(2);

    const choice = await h.invoke("POST", "/api/bots/bot-1/setup-request", { threadId: "th-1", text: "Research leads" });
    expect(choice.status).toBe(200);
    expect(h.started).toEqual([{ botId: "bot-1", text: "Research leads", threadId: "th-1" }]);
    expect((choice.payload.message as Message).setupRequest).toBe(true);
    expect(h.task.setupRequest).toBeUndefined();

    h.messages[0]!.setupOffer = true;
    h.task.setupRequest = { at: 99 };
    const del = await h.invoke("DELETE", "/api/bots/bot-1/setup-request", { threadId: "th-1" });
    expect(del.status).toBe(200);
    expect(h.task.setupRequest).toBeUndefined();
    expect(h.messages[0]!.setupOffer).toBeUndefined();

    h.setFailStart({ status: 409, body: { error: "No AI configured", code: "no_ai" } });
    const noAi = await h.invoke("POST", "/api/bots/bot-1/setup-request", { threadId: "th-1", text: "Research" });
    expect(noAi.status).toBe(409);
    expect(noAi.payload.code).toBe("no_ai");
  });
});
