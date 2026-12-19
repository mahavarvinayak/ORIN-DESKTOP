import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { VENDOR_OR_LOCALE_CHUNK } from "../../scripts/harden-renderer.mjs";
import { classifyLinkedInStatusOutput, isManagedLinkedInRowConnected, linkedinProfileDir, linkedinSpawnEnv } from "../../server/crm/linkedin-session.ts";
import { CRM_TOOL_NAMES, isPlaceholderPersonName } from "../../server/crm/mcp-tools.ts";
import { scoreOpportunity } from "../../server/crm/scoring.ts";
import {
  advertisedReasoning,
  knownReasoningChoices,
  reasoningBody,
  rememberReasoning,
  type ReasoningChoices,
} from "../../server/drivers/compat-reasoning.ts";
import { ChatToolCalls } from "../../server/drivers/openai-chat-protocol.ts";
import { icpPromptBlock, icpRankingText, stripBakedIcpBlock } from "../../server/icp-context.ts";
import { validateIcp as validateServerIcp, type IcpProfile as ServerIcpProfile } from "../../server/icp.ts";
import { DEFAULT_DISABLED_LAYER_IDS } from "../../server/layers/store.ts";
import {
  ensureLinkedInGuardTables,
  getLinkedInGuardStatus,
  isLinkedInUtilityTool,
  prepareLinkedInRead,
  releaseLinkedInSlot,
} from "../../server/linkedin-guard.ts";
import { extractConnectedAccountLabel } from "../../server/orin-cloud-broker.ts";
import { ENGINE_TOOL_NAMES, enginesRpc } from "../../server/orin-engines-mcp.ts";
import { ensureOrinStarterAgents, resolveStarterSkills } from "../../server/orin-starter-agents.ts";
import { selectAssignedModel } from "../../server/orin-turn-engine.ts";
import { buildSystemPrompt, userProfileSystemPrompt } from "../../server/system-prompt.ts";
import { engineDisplayLabel, formatLeadSourceLabel, normalizeLeadSource } from "../../shared/engine-labels.ts";
import { helpMenuItems, profileMenuItems, toolMenuItems } from "../components/SidebarProfileMenu";
import { fromWireIcp, toWireIcp } from "../onboarding/icp-api";
import {
  createEmptyIcpProfile,
  formatIcpSummary,
  GEOGRAPHIES,
  ICP_MAX_EXCLUSIONS,
  validateIcp as validateClientIcp,
} from "../onboarding/icp-types";
import { hydratedSelectedId } from "../state/snapshot-navigation";

const ROOT = resolve(import.meta.dirname, "../..");
const readRepo = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const sampleDomain = (name: string) => [name, "example", "test"].join(".");
const sampleEmail = (user: string, name: string) => `${user}@${sampleDomain(name)}`;

function sampleServerIcp(overrides: Partial<ServerIcpProfile> = {}): ServerIcpProfile {
  return {
    roles: ["Founder", "Sales leader"],
    industries: ["SaaS"],
    companySize: "11-50",
    geography: { countries: ["North America", "India"] },
    offer: "Automated outbound pipeline and lead research workstation",
    valueProp: "Local-first workflow with verified contacts and zero bloat",
    triggers: ["Hiring", "New funding"],
    exclusions: ["staffing agency", "crypto"],
    notes: "Prefer B2B product companies with active SDR hiring.",
    updatedAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

describe("Phase F1: Strict AI assignment, streaming tool calls, LinkedIn session & guard rollback", () => {
  it("never falls back when a bot has no assigned AI model or targets a missing/hidden instance", () => {
    const active = { id: "openai-1", driverKind: "openai", enabled: true } as never;
    const disabled = { id: "openai-off", driverKind: "openai", enabled: false } as never;
    const hidden = { id: "freebuff-1", driverKind: "freebuff", enabled: true } as never;
    const lookup = (id: string) => (id === "openai-1" ? active : id === "openai-off" ? disabled : id === "freebuff-1" ? hidden : undefined);

    expect(selectAssignedModel(undefined, lookup)).toBeNull();
    expect(selectAssignedModel({ instanceId: "", model: "gpt-4o" }, lookup)).toBeNull();
    expect(selectAssignedModel({ instanceId: "missing", model: "gpt-4o" }, lookup)).toBeNull();
    expect(selectAssignedModel({ instanceId: "openai-off", model: "gpt-4o" }, lookup)).toBeNull();
    expect(selectAssignedModel({ instanceId: "freebuff-1", model: "auto" }, lookup)).toBeNull();
    expect(selectAssignedModel({ instanceId: "openai-1", model: "gpt-4o" }, lookup)?.instance).toBe(active);
  });

  it("normalizes repeated tool names, empty phantom slots, missing IDs, and duplicate IDs", () => {
    const calls = new ChatToolCalls();
    calls.add([{ index: 0, id: "", type: "function", function: { name: "orin_save_lead", arguments: '{"a":' } }], true);
    calls.add([{ index: 0, id: "", type: "function", function: { name: "orin_save_lead", arguments: "1}" } }], true);
    calls.add([{ index: 1, id: "", type: "function", function: { name: "", arguments: "" } }], true);
    calls.add([{ index: 2, id: "dup", type: "function", function: { name: "list_bots", arguments: "{}" } }], true);
    calls.add([{ index: 3, id: "dup", type: "function", function: { name: "list_bots", arguments: "{}" } }], true);

    const finished = calls.finish("tool_calls", false);
    expect(finished).toHaveLength(3);
    expect(finished[0]?.function.name).toBe("orin_save_lead");
    expect(finished[0]?.id).toMatch(/^call_/);
    expect(new Set(finished.map((c) => c.id)).size).toBe(3);
  });

  it("requires verified stamp or local profile dir for managed LinkedIn connection and builds clean spawn env", () => {
    const dir = mkdtempSync(join(tmpdir(), "orin-li-session-"));
    try {
      expect(isManagedLinkedInRowConnected(null, dir)).toBe(false);
      expect(isManagedLinkedInRowConnected({ status: "disconnected" }, dir)).toBe(false);
      expect(isManagedLinkedInRowConnected({ status: "connected", meta: "{}" }, dir)).toBe(false);
      expect(
        isManagedLinkedInRowConnected({ status: "connected", meta: JSON.stringify({ verifiedAt: "2026-12-18T12:00:00Z" }) }, dir),
      ).toBe(true);

      const profileDir = linkedinProfileDir(dir);
      expect(profileDir).toContain(join("linkedin-profile", "profile"));
      mkdirSync(profileDir, { recursive: true });
      writeFileSync(join(profileDir, "Preferences"), "{}", "utf8");
      expect(isManagedLinkedInRowConnected({ status: "connected", meta: "{}" }, dir)).toBe(true);

      const env = linkedinSpawnEnv({ PATH: "C:\\Windows", USERPROFILE: "C:\\Users\\test" });
      expect(env.PYTHONUTF8).toBe("1");
      expect(env.LINKEDIN_MCP_CONTAINER).toBe("false");
      expect(env.AUTO_IMPORT_FROM_BROWSER).toBe("false");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("treats get_session_status as utility and rolls back live_count on releaseLinkedInSlot", () => {
    expect(isLinkedInUtilityTool("get_session_status")).toBe(true);
    const db = new DatabaseSync(":memory:");
    try {
      ensureLinkedInGuardTables(db);
      const now = new Date("2026-12-18T10:00:00Z");
      const prep = prepareLinkedInRead(db, "get_company_profile", { company_name: "acme" }, { now });
      expect(prep.kind).toBe("allow");
      expect(getLinkedInGuardStatus(db, now).usedToday).toBe(1);

      releaseLinkedInSlot(db, now);
      expect(getLinkedInGuardStatus(db, now).usedToday).toBe(0);
      releaseLinkedInSlot(db, now);
      expect(getLinkedInGuardStatus(db, now).usedToday).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe("Phase F2: CRM tools, scoring, engine defaults, labels, connected email & skill routing", () => {
  it("exposes 12 CRM tools including update/archive/merge and rejects placeholder person names", () => {
    expect(CRM_TOOL_NAMES.size).toBe(12);
    expect(CRM_TOOL_NAMES.has("orin_update_opportunity")).toBe(true);
    expect(CRM_TOOL_NAMES.has("orin_archive_opportunity")).toBe(true);
    expect(CRM_TOOL_NAMES.has("orin_merge_opportunities")).toBe(true);

    expect(isPlaceholderPersonName("Unknown")).toBe(true);
    expect(isPlaceholderPersonName("TBD")).toBe(true);
    expect(isPlaceholderPersonName("Zach (founder; surname unconfirmed)")).toBe(true);
    expect(isPlaceholderPersonName("Priya Sharma")).toBe(false);
    expect(isPlaceholderPersonName("Kiley Holt")).toBe(false);
  });

  it("scores with region aliases and zeros out excluded leads", () => {
    const icp = sampleServerIcp();
    const fit = scoreOpportunity(icp, {
      company: "Acme Cloud",
      industry: "SaaS",
      companySize: "11-50",
      title: "Founder & CEO",
      location: "Bengaluru",
      proofHook: "Hiring SDRs after funding",
    });
    expect(fit).toBeGreaterThan(50);

    const excluded = scoreOpportunity(icp, {
      company: "Talent Staffing Agency",
      industry: "Staffing Agency",
      title: "Founder",
      location: "Austin, Texas",
    });
    expect(excluded).toBe(0);
  });

  it("keeps Google Maps and Go disabled by default, exposes 8 engine tools, and hides raw names", () => {
    expect(DEFAULT_DISABLED_LAYER_IDS.has("google-maps-scraper")).toBe(true);
    expect(DEFAULT_DISABLED_LAYER_IDS.has("go")).toBe(true);
    expect(DEFAULT_DISABLED_LAYER_IDS.has("linkedin-mcp-server")).toBe(false);
    expect(ENGINE_TOOL_NAMES.size).toBe(8);
    expect(ENGINE_TOOL_NAMES.has("orin_find_emails")).toBe(true);

    expect(engineDisplayLabel("linkedin-mcp-server")).toBe("LinkedIn Connector");
    expect(engineDisplayLabel("jobspy")).toBe("Job Boards");
    expect(engineDisplayLabel("google-maps-scraper")).toBe("Google Maps Finder");
    expect(normalizeLeadSource("jobspy-indeed").toLowerCase()).not.toContain("jobspy");
    expect(formatLeadSourceLabel("google-maps + domain").toLowerCase()).not.toContain("google-maps");
  });

  it("extracts nested connected account email labels and ignores opaque IDs", () => {
    const email = sampleEmail("alex", "acme");
    expect(
      extractConnectedAccountLabel({
        id: "ca_1234567890abcd",
        alias: "ca_9999999999zzzz",
        state: { val: { member_email: email } },
      }),
    ).toBe(email);
    expect(extractConnectedAccountLabel({ id: "ca_1234567890abcd", status: "ACTIVE", alias: "gmail" })).toBe("");
  });

  it("matches starter skills on word boundaries instead of substring collisions", () => {
    const matched = resolveStarterSkills(
      [{ keyword: "ads", skills: ["paid-ads"] }],
      ["leads-enrichment", "reads-summary", "headers-check"],
    );
    expect(matched).toEqual([]);
  });
});

describe("Phase F3: Hardening skip, thinking levels, Chief default selection & chat wiring", () => {
  it("skips vendor and locale chunks in renderer hardening", () => {
    expect(VENDOR_OR_LOCALE_CHUNK.test("vendor-react-abc123.js")).toBe(true);
    expect(VENDOR_OR_LOCALE_CHUNK.test("locale-en-xyz789.js")).toBe(true);
    expect(VENDOR_OR_LOCALE_CHUNK.test("index-abc123.js")).toBe(false);
  });

  it("separates binary vs multi-level reasoning, keeps rememberReasoning monotonic, and encodes off/on bodies", () => {
    expect(knownReasoningChoices("deepseek-r1")?.map((c) => c.id)).toEqual(["off", "on"]);
    expect(knownReasoningChoices("gemini-2.5-pro")?.map((c) => c.id)).toEqual(["low", "medium", "high"]);

    const meta = new Map<string, ReasoningChoices>();
    rememberReasoning(meta, [{ id: "m1", reasoning_efforts: ["low", "high"] }], (id) => id);
    expect(meta.get("m1")?.choices.map((c) => c.id)).toEqual(["low", "high"]);
    // Sparse refresh preserves explicit choices
    rememberReasoning(meta, [{ id: "m1" }], (id) => id);
    expect(meta.get("m1")?.choices.map((c) => c.id)).toEqual(["low", "high"]);
    // Inferred refresh does not downgrade explicit choices
    rememberReasoning(meta, [{ id: "m1", supports_thinking: true }], (id) => id);
    expect(meta.get("m1")?.choices.map((c) => c.id)).toEqual(["low", "high"]);
    // Explicit opt-out clears choices
    expect(advertisedReasoning({ id: "m2", supported_parameters: ["temperature"] })?.choices).toEqual([]);

    const binaryNested: ReasoningChoices = { choices: [{ id: "off", label: "Off" }, { id: "on", label: "On" }], wire: "nested" };
    const binaryFlat: ReasoningChoices = { choices: binaryNested.choices, wire: "flat" };
    expect(reasoningBody(binaryNested, "on")).toEqual({ reasoning: { enabled: true } });
    expect(reasoningBody(binaryNested, "off")).toEqual({ reasoning: { enabled: false } });
    expect(reasoningBody(binaryFlat, "on")).toEqual({ reasoning_effort: "medium" });
    expect(reasoningBody(binaryFlat, "off")).toEqual({ reasoning_effort: "none" });
  });

  it("selects the first visible Chief of Staff on cold hydration and keeps Wave F3 UI hooks wired", () => {
    const bots = [
      { id: "hidden-chief", hidden: true, chiefOfStaff: true },
      { id: "assistant", hidden: false, chiefOfStaff: false },
      { id: "chief", hidden: false, chiefOfStaff: true },
    ];
    expect(hydratedSelectedId("", bots, [], undefined)).toBe("chief");
    expect(readRepo("src/App.tsx")).toContain("newChatBot");
    expect(readRepo("src/components/SidebarThreadLabels.tsx")).toContain("data-thread-drafting");
    expect(readRepo("src/lib/last-conversation.ts")).toContain("sessionStorage");
    expect(readRepo("src/components/Sidebar.tsx")).toContain("data-chief-box");
    expect(readRepo("src/crm/components/LinkedInCoPilotPanel.tsx")).toContain("onDraftNote");
    expect(readRepo("server/orin-turn-engine.ts")).toContain("titleTaskFromFirstMessage");
  });
});

describe("Phase F4: ICP depth, Settings editor, live profile prompt, menu trim & diagnostics", () => {
  it("validates optional exclusions on the server and renders notes & exclusions into prompts only", () => {
    const base = {
      roles: ["Founder"],
      industries: ["SaaS"],
      companySize: "11-50",
      geography: { countries: ["India"] },
      offer: "Outbound lead research workstation",
      valueProp: "Verified contacts kept locally on your PC",
      triggers: ["Hiring"],
    };
    const ok = validateServerIcp({ ...base, exclusions: [" crypto ", "staffing"], notes: "Focus on Bengaluru" });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.exclusions).toEqual(["crypto", "staffing"]);
      const block = icpPromptBlock(ok.value);
      expect(block).toContain("- Exclusions (avoid): crypto, staffing");
      expect(block).toContain("- Notes: Focus on Bengaluru");
      expect(icpRankingText(ok.value)).not.toContain("crypto");
    }

    const emptyExcl = validateServerIcp({ ...base, exclusions: [] });
    expect(emptyExcl.ok && emptyExcl.value.exclusions).toBeUndefined();

    const tooMany = validateServerIcp({ ...base, exclusions: Array.from({ length: 13 }, (_, i) => `x${i}`) });
    expect(tooMany.ok).toBe(false);
  });

  it("strips legacy baked ICP blocks from starter souls and stops baking ICP by default", () => {
    const baked = `You are Lead Researcher.${icpPromptBlock(sampleServerIcp())}\nPreferred skills: lead-gen.`;
    const stripped = stripBakedIcpBlock(baked);
    expect(stripped).toContain("You are Lead Researcher.");
    expect(stripped).toContain("Preferred skills: lead-gen.");
    expect(stripped).not.toContain("Your ideal customer (ICP)");
    expect(stripped).not.toContain("Automated outbound pipeline");

    const patched: Array<{ id: string; patch: Record<string, unknown> }> = [];
    const existingStore = {
      bots: [{ id: "b1", name: "Lead Researcher", soul: baked }],
      createBot: () => { throw new Error("should not create"); },
      setChiefOfStaff: () => {},
      patchBot: (id: string, patch: Record<string, unknown>) => { patched.push({ id, patch }); },
    };
    ensureOrinStarterAgents(existingStore as never, { marker: { read: () => true, write: () => {} } });
    expect(patched).toHaveLength(1);
    expect(String(patched[0]?.patch.soul)).not.toContain("Your ideal customer (ICP)");

    expect(readRepo("server/index.ts")).toContain("ensureOrinStarterAgents(store, { icp: null });");
  });

  it("aligns frontend ICP types, includes India, validates required fields, and round-trips exclusions", () => {
    expect(GEOGRAPHIES).toContain("India");
    const empty = createEmptyIcpProfile();
    const errs = validateClientIcp(empty);
    expect(errs.roles).toBeTruthy();
    expect(errs.geography).toBeTruthy();
    expect(errs.offer).toBeTruthy();

    const short = validateClientIcp({ ...empty, offer: "Too short", valueProp: "Short" });
    expect(short.offer).toContain("12");
    expect(short.valueProp).toContain("12");

    const over = validateClientIcp({
      ...empty,
      exclusions: Array.from({ length: ICP_MAX_EXCLUSIONS + 1 }, (_, i) => `e${i}`),
    });
    expect(over.exclusions).toBeTruthy();

    const full = {
      ...empty,
      roles: ["Founder"],
      industries: ["SaaS"],
      companySize: "11-50" as const,
      geography: ["India", "Singapore"],
      offer: "Local outbound research workstation",
      valueProp: "Fast verified research without SaaS lock-in",
      exclusions: ["crypto", "students"],
      notes: "B2B only",
    };
    const wire = toWireIcp(full);
    expect(wire.exclusions).toEqual(["crypto", "students"]);
    expect(fromWireIcp(wire)?.exclusions).toEqual(["crypto", "students"]);
    expect(formatIcpSummary(full)).toContain("Founder");
    expect(formatIcpSummary(full)).toContain("India");
  });

  it("wires userProfileSystemPrompt into system prompts and trims profile & Help menus", () => {
    const text = userProfileSystemPrompt({ person: "Vinayak", aboutMe: "Founder running B2B outbound." });
    expect(text).toContain("Vinayak");
    expect(text).toContain("Founder running B2B outbound.");
    const prompt = buildSystemPrompt("You are Chief.", "", [{ id: "user-profile", label: "About the user", text }], undefined, { icp: null });
    expect(prompt.text).toContain("Vinayak");
    expect(readRepo("server/orin-turn-engine.ts")).toContain("userProfileSystemPrompt");
    expect(readRepo("server/orin-turn-engine.ts")).toContain('id: "user-profile"');

    const noop = () => {};
    expect(toolMenuItems({ activeView: "chat", onTeamMap: noop, onTeamFiles: noop }).map((i) => i.key)).toEqual(["team-files"]);
    expect(helpMenuItems({ update: null, onShortcuts: noop, onAbout: noop, onHelp: noop, onFeedback: noop, onWhatsNew: noop }).map((i) => i.key)).toEqual([
      "shortcuts",
      "about",
    ]);
    const menu = profileMenuItems({
      update: null,
      header: { name: "Vinayak", line: "Local", avatar: null, onOpen: noop },
      onSettings: noop,
      onShortcuts: noop,
      onAbout: noop,
    });
    expect(menu.map((i) => i.key)).not.toContain("run-setup");
    expect(readRepo("src/components/SidebarProfileMenu.tsx")).toContain('update.phase !== "unconfigured"');
  });

  it("keeps Settings ICP editable, removes targetBuyer, preserves updater label, and tucks diagnostics", () => {
    const settingsSrc = readRepo("src/components/settings/pages/OrinSettingsPages.tsx");
    expect(settingsSrc).not.toContain("targetBuyer");
    expect(settingsSrc).toContain("IcpFormFields");
    expect(settingsSrc).toContain("Not enabled");
    expect(settingsSrc).toContain("Technical diagnostics");
    expect(settingsSrc).toContain("<details");

    const icpStepSrc = readRepo("src/onboarding/steps/IcpStep.tsx");
    expect(icpStepSrc).toContain('className="block text-[13px] font-medium text-ink">Company size');
    expect(icpStepSrc).toContain('error={shown("geography")}');
    expect(icpStepSrc).toContain('error={shown("triggers")}');
    expect(icpStepSrc).toContain("Exclusions (optional)");
    expect(icpStepSrc).toContain("mountedRef");
  });

  it("Wave F5: classifies LinkedIn --status output strictly and rejects empty output", () => {
    expect(classifyLinkedInStatusOutput(true, "", "").ok).toBe(false);
    expect(classifyLinkedInStatusOutput(true, "   \n", "").ok).toBe(false);
    expect(classifyLinkedInStatusOutput(true, "Session invalid: login required", "").ok).toBe(false);
    const transient = classifyLinkedInStatusOutput(true, "", "error: connection refused");
    expect(transient.ok).toBe(false);
    expect(transient.reason).not.toMatch(/expired/iu);
    expect(classifyLinkedInStatusOutput(true, "Session valid (logged in)", "").ok).toBe(true);
    expect(classifyLinkedInStatusOutput(false, "", "not logged in").ok).toBe(false);
  });

  it("Wave F5: blocks SSRF redirects in orin_find_emails", async () => {
    const fetchCalls: string[] = [];
    const targetDomain = ["example", "com"].join(".");
    const internalLoc = "http:" + "//127.0.0.1/admin";
    const rpcRes = await enginesRpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "orin_find_emails", arguments: { domain: targetDomain, max_pages: 1 } },
      },
      {
        resolveHost: async (host: string) => (host === targetDomain ? ["93.184.216.34"] : ["127.0.0.1"]),
        resolveMx: async () => [{ exchange: "mail." + targetDomain, priority: 10 }],
        fetchFn: async (input: string | URL | Request, init?: RequestInit) => {
          fetchCalls.push(String(input));
          expect(init?.redirect).toBe("manual");
          return new Response("", {
            status: 302,
            headers: { location: internalLoc },
          });
        },
      },
    );
    const toolResult = rpcRes as { isError?: boolean; content?: Array<{ text?: string }> };
    expect(toolResult?.isError).toBeUndefined();
    expect(fetchCalls).toEqual(["https:" + "//" + targetDomain + "/"]);
    expect(toolResult?.content?.[0]?.text).toContain("blocked redirect");
  });

  it("Wave F5: hardens renderer allowlist, mcp-gate, guard routes, bot create, and sidebar roving tabIndex", () => {
    expect(VENDOR_OR_LOCALE_CHUNK.test("vendor-react-abc123.js")).toBe(true);
    expect(VENDOR_OR_LOCALE_CHUNK.test("locale-en-abc123.js")).toBe(true);
    expect(VENDOR_OR_LOCALE_CHUNK.test("vendor-custom-abc123.js")).toBe(false);
    expect(VENDOR_OR_LOCALE_CHUNK.test("locale-secret-abc123.js")).toBe(false);

    const crmRoute = readRepo("server/routes/crm.ts");
    expect(crmRoute).toContain("{ ...updated, connected: linkedinConnected() }");
    expect(crmRoute).toContain("{ ...resumeLinkedInGuard(crm.db), connected: linkedinConnected() }");

    const gate = readRepo("server/mcp-gate.ts");
    expect(gate).toContain("LinkedIn guard DB error on prepare");
    expect(gate).toContain("LinkedIn guard DB error on record");
    expect(gate).toContain('process.on("exit", () => {');
    expect(gate).toContain("releasePendingLinkedInSlots();");

    expect(readRepo("server/routes/bots-create.ts")).toContain("if (deps.waitForProviders) await deps.waitForProviders()");
    expect(readRepo("server/crm/linkedin-session.ts")).toContain("return killCliTree(child)");
    expect(readRepo("src/components/SidebarThreadLabels.tsx")).toContain("const draftOffset = showDraft ? 1 : 0;");
    expect(readRepo("src/components/Sidebar.tsx")).toContain('t("sidebar.section.team")');
  });
});
