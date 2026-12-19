import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdirSync } from "node:fs";
import { basename } from "node:path";

import { isHiddenDisabledDriver } from "../shared/ai-provider-presets.ts";
import { approvalModeFor } from "../shared/approval-mode.ts";
import { failedTurnTool } from "../shared/failed-turn.ts";
import { isPersistentQuestionCard } from "../shared/ask-question.ts";
import type { ResolvedSender } from "../shared/wire.ts";
import { admit } from "./admission.ts";
import { saveImage } from "./attachments.ts";
import { autoVerdict, deliverFullAccessApproval, undeliveredApprovalTool } from "./auto-approve.ts";
import {
  agentBrowserIntegration,
  browserEngineEncryptionKey,
  browserEngineStatus,
  browserSessionId,
  BUILT_IN_BROWSER_SYSTEM_PROMPT,
} from "./browser-engine.ts";
import type { BrowserRuntime } from "./browser-runtime.ts";
import { openGate, type EgressGate } from "./browser/egress/gate.ts";
import { refusalFor, REFUSAL_TEXT } from "./browser/egress/policy.ts";
import { commandAllowlistCandidate, type CommandAllowlistStore } from "./command-allowlist.ts";
import * as composio from "./composio.ts";
import { DATA_DIR, builtInBrowserEnabled, customMcpServers, type AppConfig } from "./config.ts";
import type { ModelSelection, ProviderInstance, RequestOutcome, RuntimeEvent, SendTurnInput } from "./contracts.ts";
import type { Coordinator, HostTurnResult } from "./coordinator.ts";
import { CRM_INSTRUCTIONS, CRM_INTERNAL_MCP_PATH, CRM_TOOL_NAMES, crmRpc } from "./crm/mcp-tools.ts";
import { isManagedLinkedInInstalled, isManagedLinkedInRowConnected, linkedinBinaryPath, linkedinServerArgs, linkedinSpawnEnv } from "./crm/linkedin-session.ts";
import { getCrmService } from "./crm/service.ts";
import { appendDecision } from "./decision-log.ts";
import type { DirectSendInput, DirectSendReceipt } from "./direct-send.ts";
import { createEmailHost, EMAIL_INTERNAL_MCP_PATH, type EmailHostDeps } from "./email/host.ts";
import type { EmailService } from "./email/service.ts";
import { EventBus } from "./harness/bus.ts";
import { publicReplyEvent } from "./harness/public-reply.ts";
import type { ProviderRegistry } from "./harness/registry.ts";
import { harnessMcpTokenEnv } from "./harness-mcp-token.ts";
import { createDispatchClaims } from "./host/dispatch-claims.ts";
import type { createAutomaticThreadTitles } from "./host/thread-titles.ts";
import { readIcpProfile } from "./icp-context.ts";
import { gateServer } from "./mcp-gate-config.ts";
import { ENGINES_INTERNAL_MCP_PATH, enginesRpc } from "./orin-engines-mcp.ts";
import { listSkillCatalog, routeSkillsPromptPart, SKILLS_INTERNAL_MCP_PATH, skillsRpc } from "./orin-skills-mcp.ts";
import { AGENTS_NODE_FLAG, SPAWNED_PROXIES } from "./proxy-paths.ts";
import { redactSecrets, redactSecretsInText } from "./redact.ts";
import { ownerOrAdmin, type RequestAuth } from "./request-auth.ts";
import { createInternalChiefTeamRoutes } from "./routes/internal-chief-team.ts";
import { createInternalModelRoutes, modelMenu } from "./routes/internal-models.ts";
import { dispatchRoutes, type RouteHandler } from "./routes/table.ts";
import type { RoutineManager } from "./routines.ts";
import { RuntimeCoordinator } from "./runtime-coordinator.ts";
import { acceptedSendMatch, parseSendId, SendSequencer } from "./send-idempotency.ts";
import type { SessionRegistry } from "./sessions.ts";
import { drainSteeredMessages, queueSteeredMessage } from "./steer-queue.ts";
import type { BotRecord, GroupRecord, Message, Store } from "./store.ts";
import { botPersona, buildSystemPrompt, composioSystemPrompt, userProfileSystemPrompt } from "./system-prompt.ts";

import { ToolResults } from "./tool-results.ts";
import { workspaceDir } from "./workspace.ts";

/** Resolves only the bot's explicitly assigned AI instance; never falls back to another provider. */
export function selectAssignedModel(
  preferred: ModelSelection | undefined,
  getInstance: (id: string) => ProviderInstance | null | undefined,
): { instance: ProviderInstance; selection: ModelSelection } | null {
  const instanceId = preferred?.instanceId?.trim();
  if (!instanceId) return null;
  const exact = getInstance(instanceId);
  if (!exact || exact.enabled === false || isHiddenDisabledDriver(exact.driverKind)) return null;
  const model = preferred?.model?.trim() || exact.models?.default?.trim() || "";
  return { instance: exact, selection: { ...preferred, instanceId, model } };
}

const BASE_ALLOWED_AGENT_TOOLS = [
  "list_bots",
  "coordinate_bots",
  "assignment_status",
  "list_models",
  "tool_result_read",
] as const;

const CHIEF_EXTRA_AGENT_TOOLS = [
  "list_team_setup",
  "list_team_library",
] as const;

/** Exact agents-MCP tool names backed by live handlers in this desktop harness. */
export function allowedAgentToolsFor(chief: boolean): string[] {
  return [
    ...BASE_ALLOWED_AGENT_TOOLS,
    ...CRM_TOOL_NAMES,
    ...(chief ? CHIEF_EXTRA_AGENT_TOOLS : []),
  ];
}

export class DirectSendRefused extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.error === "string" ? body.error : "send refused");
    this.status = status;
    this.body = body;
  }
}

export interface InternalCapability {
  token: string;
  botId: string;
  threadId: string;
  generation: string;
  turnId?: string;
  kind: "agents" | "connectors" | "email" | "hooks" | "browser" | "engines" | "skills";
  depth: number;
  revoked?: true;
}

export interface OrinTurnEngineDeps {
  port: () => number;
  cfg: () => AppConfig;
  store: Store;
  registry: ProviderRegistry;
  bus: EventBus;
  sessions: SessionRegistry;
  commandAllowlist: CommandAllowlistStore;
  emailService: EmailService;
  routines: () => RoutineManager | null;
  broadcast: (payload: Record<string, unknown>, options?: { adminOnly?: boolean }) => void;
  configStatus: () => Record<string, unknown>;
  persistMcpServers: (next: Record<string, unknown>) => void;
  mcpConfigBusy: { get(): boolean; set(v: boolean): void };
  browserRuntime?: BrowserRuntime | (() => BrowserRuntime | null | undefined);
  automaticTitles?: ReturnType<typeof createAutomaticThreadTitles>;
  waitForProviders?: () => Promise<void>;
}

export function createOrinTurnEngine(deps: OrinTurnEngineDeps) {
  const { store, registry, bus, sessions, commandAllowlist, broadcast, automaticTitles } = deps;
  const sendSequencer = new SendSequencer();
  const toolResults = new ToolResults();

  let egressGate: EgressGate | null = null;
  let egressGatePromise: Promise<EgressGate> | null = null;
  const ensureEgressGate = async (): Promise<EgressGate> => {
    if (egressGate) return egressGate;
    if (!egressGatePromise) {
      egressGatePromise = openGate({
        decide: async (target, addresses) => {
          const reason = await refusalFor(target, addresses, {
            host: "desktop",
            ownPort: (p) => p === deps.port(),
            botPort: async () => false,
            localNetwork: deps.cfg().browserEngine?.egress?.localNetwork === true,
            allowed: () => false,
          });
          return reason ? REFUSAL_TEXT[reason] : null;
        },
      })
        .then((gate) => {
          egressGate = gate;
          return gate;
        })
        .catch((err) => {
          egressGatePromise = null;
          throw err;
        });
    }
    return egressGatePromise;
  };
  const activeBrowserRuntime = (): BrowserRuntime | null =>
    typeof deps.browserRuntime === "function" ? (deps.browserRuntime() ?? null) : (deps.browserRuntime ?? null);

  const internalCapabilities = new Map<string, InternalCapability>();
  const activeInternalGenerationByThread = new Map<string, string>();
  const runningTurnEngines = new Map<string, ProviderInstance>();
  const liveTurnByThread = new Map<string, string>();
  const toolTurnMessages = new Map<string, string>();
  const askMessageByRequest = new Map<string, string>();
  const pendingCommandRules = new Map<string, { botId: string; candidate: ReturnType<typeof commandAllowlistCandidate> }>();
  const directTurnDispatchClaims = createDispatchClaims<{ id: string; threadId: string; botId: string; cancelled?: boolean }>();
  const directTurnBots = new Map<string, BotRecord>();
  const groupSpeakers = new Map<string, { botId: string; name: string; color: string }>();
  const groupTurnOperations = new Map<string, Set<{ threadId: string; botId: string; cancelled: boolean }>>();
  const retiredTurns = new Set<string>();
  const stoppedTurns = new Set<string>();
  const erroredTurns = new Set<string>();
  const activeRootWaiters = new Map<string, { resolve(result: HostTurnResult): void; texts: string[] }>();
  const activeRootGenerationByThread = new Map<string, string>();
  const activeCoordinatorNodeByThread = new Map<string, string>();

  function finishCoordinatorRoot(threadId: string, result: HostTurnResult): void {
    activeCoordinatorNodeByThread.delete(threadId);
    const rootGen = activeRootGenerationByThread.get(threadId);
    if (!rootGen) return;
    activeRootGenerationByThread.delete(threadId);
    try {
      coordinator.endTurn(rootGen, result);
    } catch {}
  }

  const emailHost = createEmailHost({
    service: deps.emailService,
    dataDir: DATA_DIR,
    bot: (id) => store.bot(id) ?? undefined,
    inRoom: (threadId) => Boolean(store.groupByThread(threadId)),
    appendMessage: (threadId, message) => store.appendMessage(threadId, message as Omit<Message, "id" | "at">),
  } satisfies EmailHostDeps);

  const threadBusy = (botId: string, threadId: string): boolean => {
    const task = store.taskByThread(botId, threadId);
    return Boolean(task?.busy) || directTurnDispatchClaims.has(threadId);
  };

  const botForThread = (botId: string, threadId: string): BotRecord | null =>
    directTurnBots.get(threadId) ?? store.projectBotForTask(botId, threadId) ?? store.bot(botId);

  const runningTurnInstance = (bot: BotRecord | null | undefined, threadId: string): ProviderInstance | null =>
    runningTurnEngines.get(threadId) ?? (bot ? registry.get(bot.modelSelection.instanceId) : null) ?? null;

  const activeGroupTurnForBot = (botId: string, threadId?: string): { group: GroupRecord; threadId: string } | null => {
    for (const [tid, speaker] of groupSpeakers.entries()) {
      if (speaker.botId !== botId) continue;
      if (threadId && tid !== threadId) continue;
      const group = store.groupByThread(tid);
      if (group) return { group, threadId: tid };
    }
    return null;
  };

  const groupThreadIsWorking = (_groupId: string, threadId: string): boolean => groupSpeakers.has(threadId);
  const groupIsWorking = (group: GroupRecord): boolean => Boolean(group.busyBotId) || groupTurnOperations.has(group.id);

  function groupTurnsForBot(botId: string): { group: GroupRecord; threadId: string }[] {
    const hits: { group: GroupRecord; threadId: string }[] = [];
    for (const [tid, speaker] of groupSpeakers.entries()) {
      if (speaker.botId !== botId) continue;
      const group = store.groupByThread(tid);
      if (group) hits.push({ group, threadId: tid });
    }
    return hits;
  }

  function cancelGroupTurnOperations(groupId: string, threadId: string): void {
    const ops = groupTurnOperations.get(groupId);
    if (!ops) return;
    for (const op of ops) {
      if (op.threadId === threadId) op.cancelled = true;
    }
  }

  function mintInternalCapability(input: Omit<InternalCapability, "token">): string {
    const token = randomBytes(24).toString("base64url");
    internalCapabilities.set(token, { ...input, token });
    return token;
  }

  function revokeInternalCapabilitiesForThread(threadId: string): void {
    activeInternalGenerationByThread.delete(threadId);
    for (const [tok, cap] of internalCapabilities.entries()) {
      if (cap.threadId === threadId) {
        cap.revoked = true;
        internalCapabilities.delete(tok);
      }
    }
  }

  function revokeInternalCapabilityGeneration(threadId: string, generation: string): void {
    if (activeInternalGenerationByThread.get(threadId) === generation) {
      activeInternalGenerationByThread.delete(threadId);
    }
    for (const [tok, cap] of internalCapabilities.entries()) {
      if (cap.threadId === threadId && cap.generation === generation) {
        cap.revoked = true;
        internalCapabilities.delete(tok);
      }
    }
  }

  function authorizedInternalCapability(authHeader: string | undefined): InternalCapability | null {
    if (!authHeader?.startsWith("Bearer ")) return null;
    const token = authHeader.slice(7).trim();
    if (!token) return null;
    const cap = internalCapabilities.get(token);
    if (!cap || cap.revoked) return null;
    const expected = Buffer.from(cap.token);
    const actual = Buffer.from(token);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    return cap;
  }

  function hasActiveCapability(token: string, kind?: string): boolean {
    const cap = authorizedInternalCapability(`Bearer ${token}`);
    if (!cap) return false;
    return kind === undefined || cap.kind === kind;
  }

  let followupsReady = false;
  let kickingCoordinator = false;

  const coordinator: Coordinator = new RuntimeCoordinator({
    dataDir: DATA_DIR,
    wrote: () => {
      if (kickingCoordinator) return;
      kickingCoordinator = true;
      queueMicrotask(() => {
        kickingCoordinator = false;
        coordinator.tick();
      });
    },
    host: {
      validate(node) {
        const bot = store.bot(node.botId);
        if (!bot || bot.hidden) return `Agent ${node.botId} is unavailable.`;
        return undefined;
      },
      busy(node) {
        return threadBusy(node.botId, node.threadId);
      },
      names(node, parent) {
        const assignee = store.bot(node.botId)?.name ?? node.botId;
        const requester = parent ? (store.bot(parent.botId)?.name ?? parent.botId) : "User";
        return { assignee, requester };
      },
      park(node, question) {
        store.appendMessage(node.threadId, {
          role: "bot",
          kind: "activity",
          tool: { name: `Waiting for answer: ${question.slice(0, 140)}`, ok: true },
        });
      },
      levelOf(target) {
        const bot = store.projectBotForTask(target.botId, target.threadId) ?? store.bot(target.botId);
        const instance = bot ? registry.get(bot.modelSelection.instanceId) : null;
        return {
          level: bot ? approvalModeFor(bot) : "ask",
          driverKind: instance?.driverKind,
        };
      },
      chiefOf(address) {
        return Boolean(store.bot(address.botId)?.chiefOfStaff);
      },
      report(child, parent) {
        if (!parent) return;
        const fromBot = store.bot(child.botId);
        const label = fromBot?.name ?? child.botId;
        const summary = child.result ? redactSecretsInText(child.result, child.botId) : `Finished (${child.status})`;
        if (parent.threadId !== child.threadId) {
          store.appendMessage(parent.threadId, {
            role: "bot",
            kind: "activity",
            tool: { name: `${label}: ${summary.slice(0, 180)}`, ok: child.status === "completed" },
          });
        }
      },
      changed(_groupIds, _directThreadIds) {
        if (followupsReady) drainQueuedSends();
      },
      async run(node, _resumed, signal, composed): Promise<HostTurnResult> {
        const bot = store.bot(node.botId);
        if (!bot) return { ok: false, text: "Agent not found" };
        let targetThreadId = node.threadId;
        if (!store.taskByThread(bot.id, targetThreadId) && bot.threadId !== targetThreadId && !store.groupByThread(targetThreadId)) {
          const created = store.createTask(bot.id, composed.text.slice(0, 60) || "Coordinated task", false);
          if (created) targetThreadId = created.threadId;
        }
        return new Promise<HostTurnResult>((resolve) => {
          const onAbort = () => {
            activeRootWaiters.delete(targetThreadId);
            void interruptDirectThread(node.botId, targetThreadId);
            resolve({ ok: false, text: "Stopped" });
          };
          if (signal.aborted) {
            resolve({ ok: false, text: "Stopped" });
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
          activeRootWaiters.set(targetThreadId, {
            texts: [],
            resolve: (result) => {
              signal.removeEventListener("abort", onAbort);
              resolve(result);
            },
          });
          void startTurn(node.botId, composed.text, {
            threadId: targetThreadId,
            unattended: node.origin?.kind !== "user",
            coordinatorNodeId: node.id,
          }).catch((err) => {
            signal.removeEventListener("abort", onAbort);
            activeRootWaiters.delete(targetThreadId);
            resolve({ ok: false, text: err instanceof Error ? err.message : "Turn failed to start" });
          });
        });
      },
    },
  });

  function resolveAssignedInstance(preferred?: ModelSelection): { instance: ProviderInstance; selection: ModelSelection } | null {
    return selectAssignedModel(preferred, (id) => registry.get(id));
  }

  function closeOpenApprovals(threadId: string): void {
    for (const key of pendingCommandRules.keys()) {
      if (key.startsWith(`${threadId}:`)) pendingCommandRules.delete(key);
    }
    for (const message of store.messagesFor(threadId)) {
      const card = message.card;
      if (!card?.requestId || card.answered || card.dismissed) continue;
      if (isPersistentQuestionCard(card)) {
        askMessageByRequest.delete(`${threadId}:${card.requestId}`);
        continue;
      }
      store.patchMessage(threadId, message.id, { card: { ...card, answered: "failed", dismissed: true } });
      askMessageByRequest.delete(`${threadId}:${card.requestId}`);
    }
  }

  async function interruptDirectThread(botId: string, threadId: string): Promise<void> {
    stoppedTurns.add(threadId);
    const claim = directTurnDispatchClaims.get(threadId);
    if (claim) claim.cancelled = true;
    const running = runningTurnEngines.get(threadId) ?? registry.get(store.projectBotForTask(botId, threadId)?.modelSelection.instanceId ?? "");
    const liveTurnId = liveTurnByThread.get(threadId);
    if (liveTurnId) retiredTurns.add(liveTurnId);
    revokeInternalCapabilitiesForThread(threadId);
    closeOpenApprovals(threadId);
    await running?.adapter.interruptTurn(threadId, liveTurnId).catch(() => {});
    directTurnDispatchClaims.delete(threadId);
    directTurnBots.delete(threadId);
    runningTurnEngines.delete(threadId);
    liveTurnByThread.delete(threadId);
    const waiter = activeRootWaiters.get(threadId);
    if (waiter) {
      activeRootWaiters.delete(threadId);
      waiter.resolve({ ok: false, text: "Stopped by user." });
    }
    finishCoordinatorRoot(threadId, { ok: false, text: "Stopped by user." });
    if (store.taskByThread(botId, threadId)) store.setTaskActivity(botId, threadId, "idle");
    store.setActivity(botId, "idle", threadId);
  }

  async function interruptAllDirectThreads(botId: string): Promise<void> {
    const tasks = store.tasks(botId);
    await Promise.allSettled(tasks.map((t) => interruptDirectThread(botId, t.threadId)));
  }

  function buildBotMcpEnvAndArgs(bot: BotRecord, threadId: string, generation: string, cfg: AppConfig): {
    integrations: NonNullable<SendTurnInput["integrations"]>;
    hasBrowser: boolean;
    hasLinkedIn: boolean;
  } {
    const port = deps.port();
    const baseUrl = `http://127.0.0.1:${port}`;
    const agentsToken = mintInternalCapability({
      botId: bot.id,
      threadId,
      generation,
      kind: "agents",
      depth: 0,
    });
    const emailToken = mintInternalCapability({
      botId: bot.id,
      threadId,
      generation,
      kind: "email",
      depth: 0,
    });
    const enginesToken = mintInternalCapability({
      botId: bot.id,
      threadId,
      generation,
      kind: "engines",
      depth: 0,
    });
    const skillsToken = mintInternalCapability({
      botId: bot.id,
      threadId,
      generation,
      kind: "skills",
      depth: 0,
    });
    const connectorsToken = mintInternalCapability({
      botId: bot.id,
      threadId,
      generation,
      kind: "connectors",
      depth: 0,
    });

    const customServers = { ...customMcpServers(cfg, bot.mcpServers ?? undefined, bot.id) };
    let hasLinkedIn = Object.keys(customServers).some((name) => /linkedin/iu.test(name));
    if (!hasLinkedIn && isManagedLinkedInInstalled(DATA_DIR)) {
      let liConnected = false;
      try {
        const liRow = getCrmService().repositories.connections.get("linkedin");
        liConnected = isManagedLinkedInRowConnected(liRow, DATA_DIR);
      } catch (err) {
        console.warn("[orin] failed to check LinkedIn connection state:", err instanceof Error ? err.message : String(err));
        liConnected = false;
      }
      if (liConnected) {
        const gated = gateServer({
          name: "linkedin",
          server: {
            command: linkedinBinaryPath(DATA_DIR),
            args: linkedinServerArgs(DATA_DIR),
            env: linkedinSpawnEnv(),
          },
          threadId,
          budget: 0,
          nodeEnv: AGENTS_NODE_FLAG,
        });
        if (gated) {
          customServers.linkedin = gated;
          hasLinkedIn = true;
        }
      }
    }

    const hasBrowser =
      builtInBrowserEnabled(cfg) &&
      bot.browser !== false &&
      Boolean(activeBrowserRuntime()) &&
      browserEngineStatus().kind === "ready";

    const integrations: NonNullable<SendTurnInput["integrations"]> = {
      agents: {
        command: process.execPath,
        args: [SPAWNED_PROXIES.agents],
        env: {
          ...AGENTS_NODE_FLAG,
          ORIN_HARNESS_URL: baseUrl,
          ORIN_BOT_ID: bot.id,
          ORIN_THREAD_ID: threadId,
          ORIN_COMMS_TOKEN: agentsToken,
          ORIN_LOCAL_VM: "0",
          ORIN_SKILL_BURGER: "0",
          ORIN_MEMORY_ENABLED: "0",
          ORIN_TEAMMATE_SKILLS: "0",
          ORIN_CHIEF_OF_STAFF: bot.chiefOfStaff ? "1" : "0",
          ORIN_ALLOWED_AGENT_TOOLS: allowedAgentToolsFor(Boolean(bot.chiefOfStaff)).join(","),
        },
      },
      email: {
        command: process.execPath,
        args: [SPAWNED_PROXIES.harnessMcp, "email"],
        env: {
          ...AGENTS_NODE_FLAG,
          ORIN_HARNESS_URL: baseUrl,
          [harnessMcpTokenEnv("email")]: emailToken,
        },
      },
      engines: {
        command: process.execPath,
        args: [SPAWNED_PROXIES.harnessMcp, "engines"],
        env: {
          ...AGENTS_NODE_FLAG,
          ORIN_HARNESS_URL: baseUrl,
          [harnessMcpTokenEnv("engines")]: enginesToken,
        },
      },
      skills: {
        command: process.execPath,
        args: [SPAWNED_PROXIES.harnessMcp, "skills"],
        env: {
          ...AGENTS_NODE_FLAG,
          ORIN_HARNESS_URL: baseUrl,
          [harnessMcpTokenEnv("skills")]: skillsToken,
        },
      },
      ...(Object.keys(customServers).length > 0 ? { custom: customServers } : {}),
    };

    if (hasBrowser) {
      const browserToken = mintInternalCapability({
        botId: bot.id,
        threadId,
        generation,
        kind: "browser",
        depth: 0,
      });
      integrations.browser = {
        command: process.execPath,
        args: [SPAWNED_PROXIES.harnessMcp, "browser"],
        env: {
          ...AGENTS_NODE_FLAG,
          ORIN_HARNESS_URL: baseUrl,
          [harnessMcpTokenEnv("browser")]: browserToken,
        },
      };
    }

    if (composio.configured(cfg)) {
      integrations.composio = {
        command: process.execPath,
        args: [SPAWNED_PROXIES.connectors],
        env: {
          ...AGENTS_NODE_FLAG,
          ORIN_HARNESS_URL: baseUrl,
          ORIN_BOT_ID: bot.id,
          ORIN_THREAD_ID: threadId,
          ORIN_CONNECTOR_TOKEN: connectorsToken,
        },
      };
    }

    return { integrations, hasBrowser, hasLinkedIn };
  }

  function buildBotSystemPrompt(
    bot: BotRecord,
    cfg: AppConfig,
    agentsIntegration: { env?: Record<string, string | undefined> } | undefined,
    flags: { taskPrompt?: string; hasBrowser?: boolean; hasLinkedIn?: boolean; hasEmail?: boolean; hasComposio?: boolean },
  ) {
    const icp = readIcpProfile();
    const crmNote = [
      CRM_INSTRUCTIONS,
      "Do not call local HTTP URLs directly; use your mounted MCP tools.",
      "For public research and verification, use orin_engines_status and the local research tools (orin_fetch_page, orin_find_emails, orin_verify_email, orin_check_domain_dns, orin_search_jobs, orin_search_domain_osint). Only use orin_search_google_maps when the user explicitly asks for local directory or Maps-style businesses (such as doctors, clinics, or restaurants).",
      "In replies to the user, never reveal raw upstream package or protocol names (say LinkedIn Connector, Job Boards, Web Page Reader, Email Verification, Domain Lookup, or Google Maps Finder instead).",
      flags.hasLinkedIn
        ? "The read-only LinkedIn Connector is connected and is the primary source for B2B company, profile, and job research; automated connection requests, DMs, comments, likes, and posts are blocked in v1."
        : "The LinkedIn Connector is not connected right now. If the user needs LinkedIn-sourced leads, ask them to sign in under Settings -> Email & LinkedIn -> LinkedIn Connector.",
      flags.hasBrowser
        ? ""
        : "The built-in browser is currently unavailable on this run; rely on orin_fetch_page, orin_find_emails, and the mounted research tools instead.",
    ]
      .filter(Boolean)
      .join(" ");
    const composioNote = flags.hasComposio ? composioSystemPrompt(bot.connectorTools) : "";
    const emailNote = flags.hasEmail && emailHost.available() ? emailHost.prompt(bot) : "";
    const userProfileNote = userProfileSystemPrompt({ person: cfg.profile?.name, aboutMe: cfg.profile?.aboutMe });
    const skillPart = routeSkillsPromptPart(bot, flags.taskPrompt ?? "");
    const parts = [
      ...(userProfileNote ? [{ id: "user-profile", label: "About the user", text: userProfileNote }] : []),
      { id: "crm-engine", label: "ORIN CRM & Pipeline", text: `\n\n${crmNote}` },
      ...(emailNote ? [{ id: "email", label: "Email", text: emailNote }] : []),
      ...(composioNote ? [{ id: "composio", label: "Connected Email", text: composioNote }] : []),
      ...(flags.hasBrowser ? [{ id: "browser", label: "Built-in Browser", text: BUILT_IN_BROWSER_SYSTEM_PROMPT }] : []),
      ...(skillPart ? [skillPart] : []),
    ];
    return buildSystemPrompt(botPersona(bot), bot.soul ?? "", parts, agentsIntegration, {
      rules: cfg.everyBotRules,
      pagesOff: true,
      icp,
    });
  }

  async function startTurn(
    botId: string,
    text: string,
    opts: {
      threadId?: string;
      replyTo?: Message;
      sendId?: string;
      sender?: ResolvedSender;
      unattended?: boolean;
      coordinatorNodeId?: string;
      excludeMessageIds?: readonly string[];
      userMessage?: Message;
    } = {},
  ): Promise<Message> {
    const rawBot = store.bot(botId);
    if (!rawBot) throw Object.assign(new Error("no such bot"), { status: 404 });
    const threadId = opts.threadId ?? rawBot.threadId;
    const bot = store.projectBotForTask(botId, threadId) ?? rawBot;
    const cfg = deps.cfg();

    if (deps.waitForProviders) await deps.waitForProviders().catch(() => {});
    const resolved = resolveAssignedInstance(bot.modelSelection);
    if (!resolved) {
      const error = bot.modelSelection?.instanceId?.trim()
        ? `The AI provider assigned to ${bot.name} is unavailable or disabled. Pick an active model for ${bot.name} in its model menu or Settings → AI & Models.`
        : `No AI model is assigned to ${bot.name} yet. Pick a model from ${bot.name}'s model menu (or Settings → AI & Models) before sending a message.`;
      throw new DirectSendRefused(409, { error, code: "no_ai" });
    }
    const { instance, selection } = resolved;

    const generation = opts.coordinatorNodeId ?? randomUUID();
    const claim = { id: generation, threadId, botId: bot.id, cancelled: false };
    directTurnDispatchClaims.set(threadId, claim);
    directTurnBots.set(threadId, bot);
    activeInternalGenerationByThread.set(threadId, generation);
    stoppedTurns.delete(threadId);
    erroredTurns.delete(threadId);

    const userMessage =
      opts.userMessage ??
      store.appendMessage(threadId, {
        role: "user",
        kind: "text",
        text,
        replyToId: opts.replyTo?.id,
        sendId: opts.sendId,
        sender: opts.sender,
      });

    if (!opts.unattended && !opts.coordinatorNodeId && text.trim()) {
      const titled = store.titleTaskFromFirstMessage(bot.id, text, threadId);
      if (titled && automaticTitles) {
        const machineTitle = titled.title;
        automaticTitles.start(threadId, {
          request: text,
          stillCurrent: () => {
            const current = store.taskByThread(bot.id, threadId);
            return Boolean(current && current.title === machineTitle && current.titleMode !== "manual");
          },
          model: () => {
            const live = store.bot(bot.id);
            const resolvedModel = resolveAssignedInstance(selection.instanceId ? selection : (live?.modelSelection ?? selection));
            return resolvedModel && typeof resolvedModel.instance.generateText === "function"
              ? { ok: true, instance: resolvedModel.instance }
              : { ok: false, refusal: "no engine" };
          },
          apply: (nextTitle) => {
            store.retitleTask(bot.id, threadId, machineTitle, nextTitle);
          },
        });
      }
    }

    if (store.taskByThread(bot.id, threadId)) store.setTaskActivity(bot.id, threadId, "working");
    store.setActivity(bot.id, "working", threadId);
    runningTurnEngines.set(threadId, instance);

    if (!opts.coordinatorNodeId) {
      try {
        coordinator.beginTurn({
          id: generation,
          address: { botId: bot.id, threadId },
          brief: text,
          level: approvalModeFor(bot),
          origin: opts.unattended ? { kind: "outside" } : { kind: "user", request: text.slice(0, 200) },
        });
        activeRootGenerationByThread.set(threadId, generation);
      } catch {}
    } else {
      activeCoordinatorNodeByThread.set(threadId, opts.coordinatorNodeId);
    }

    const cwd = bot.cwd || workspaceDir(bot.id);
    try {
      mkdirSync(cwd, { recursive: true });
    } catch {}

    const existingTask = store.taskByThread(bot.id, threadId);
    if (existingTask?.setupRequest) {
      store.patchTask(bot.id, threadId, { setupRequest: undefined });
    }
    const { integrations, hasBrowser, hasLinkedIn } = buildBotMcpEnvAndArgs(bot, threadId, generation, cfg);
    const systemPrompt = buildBotSystemPrompt(bot, cfg, integrations.agents, {
      taskPrompt: text,
      hasBrowser,
      hasLinkedIn,
      hasEmail: Boolean(integrations.email),
      hasComposio: Boolean(integrations.composio),
    });
    const task = store.taskByThread(bot.id, threadId);
    const resumeCursor = task?.resumeCursors?.[instance.instanceId] ?? bot.resumeCursors?.[instance.instanceId];
    const approvalMode = approvalModeFor(bot);
    const history = store
      .activePath(threadId)
      .filter((m) => m.id !== userMessage.id && m.kind === "text" && m.text && !opts.excludeMessageIds?.includes(m.id))
      .slice(-30)
      .map((m) => ({
        role: (m.role === "user" ? "user" : "assistant") as "user" | "assistant",
        text: m.text ?? "",
      }));

    try {
      const dispatch = await instance.adapter.sendTurn({
        threadId,
        botId: bot.id,
        text,
        cwd,
        approvalMode,
        approvalModeNow: () => approvalModeFor(store.projectBotForTask(bot.id, threadId) ?? bot),
        model: selection.model,
        effort: selection.effort,
        ...(selection.variant !== undefined ? { variant: selection.variant } : {}),
        resumeCursor,
        transcript: history,
        system: systemPrompt.text,
        systemStable: systemPrompt.stable,
        systemVolatile: systemPrompt.volatile,
        integrations,
        ...(hasBrowser ? { preloadBrowserTools: /(research|signal|lead|chief)/iu.test(bot.name) } : {}),
      });
      if (claim.cancelled) {
        retiredTurns.add(dispatch.turnId);
        await instance.adapter.interruptTurn(threadId, dispatch.turnId).catch(() => {});
      } else {
        liveTurnByThread.set(threadId, dispatch.turnId);
        automaticTitles?.turnStarted(threadId, dispatch.turnId);
        for (const cap of internalCapabilities.values()) {
          if (cap.generation === generation) cap.turnId = dispatch.turnId;
        }
      }
    } catch (err) {
      automaticTitles?.turnEnded(threadId, undefined, false);
      directTurnDispatchClaims.delete(threadId);
      directTurnBots.delete(threadId);
      runningTurnEngines.delete(threadId);
      revokeInternalCapabilityGeneration(threadId, generation);
      if (store.taskByThread(bot.id, threadId)) store.setTaskActivity(bot.id, threadId, "idle");
      store.setActivity(bot.id, "idle", threadId);
      const errMsg = err instanceof Error ? err.message : String(err);
      store.appendMessage(threadId, {
        role: "bot",
        kind: "activity",
        tool: failedTurnTool(errMsg),
      });
      activeRootWaiters.get(threadId)?.resolve({ ok: false, text: errMsg });
      activeRootWaiters.delete(threadId);
      finishCoordinatorRoot(threadId, { ok: false, text: errMsg });
      throw err;
    } finally {
      if (directTurnDispatchClaims.get(threadId) === claim) {
        directTurnDispatchClaims.delete(threadId);
      }
    }

    return userMessage;
  }

  async function acceptDirectSend(input: DirectSendInput): Promise<DirectSendReceipt> {
    const { botId, threadId, text, sendId, replyTo, sender } = input;
    return sendSequencer.run(sendId, `${threadId}:${text}`, async () => {
      const bot = store.projectBotForTask(botId, threadId) ?? store.bot(botId);
      if (!bot) throw new DirectSendRefused(404, { error: "no such bot" });

      if (sendId) {
        const cleanId = parseSendId(sendId);
        if (cleanId) {
          const matched = acceptedSendMatch(store.messagesFor(threadId), cleanId, text, replyTo?.id);
          if (matched.kind === "match") return { ok: true, threadId, message: matched.message };
          if (matched.kind === "conflict") throw new DirectSendRefused(409, { error: "sendId already used" });
        }
      }

      const busy = threadBusy(botId, threadId);
      const decision = admit("direct", { followUp: input.followUp }, {
        atCapacity: false,
        threadBusy: busy,
        groupTurn: Boolean(activeGroupTurnForBot(botId, threadId)),
        parksBehindCoordination: coordinator.activeDirect(threadId, true),
      });

      if (busy && input.followUp === "steer") {
        const running = runningTurnInstance(bot, threadId);
        if (running?.adapter.steer) {
          const outcome = await running.adapter.steer(threadId, text).catch(() => "refused" as const);
          if (outcome !== "refused") {
            const msg = store.appendMessage(threadId, {
              role: "user",
              kind: "text",
              text,
              replyToId: replyTo?.id,
              sendId,
              steered: true,
              sender,
            });
            return { ok: true, threadId, message: msg, steered: true };
          }
        }
      }

      if (decision.action === "queue") {
        const queued = queueSteeredMessage(botId, threadId, text, {
          replyToId: replyTo?.id,
          sendId,
          reason: decision.reason,
          prompt: text,
          sender,
          trigger: input.trigger,
          via: input.via,
          callId: input.callId,
        });
        return { ok: true, queued: true, queueId: queued.id, threadId, at: queued.queuedAt, reason: decision.reason };
      }

      const message = await startTurn(botId, text, { threadId, replyTo, sendId, sender });
      return { ok: true, threadId, message };
    });
  }

  async function answerRequest(
    threadId: string,
    instanceId: string,
    requestId: string,
    behavior: "allow" | "deny" | "answer",
    message?: string,
    _decidedFor?: { id: string; name: string },
    always?: boolean,
    rememberCommand?: boolean,
  ): Promise<RequestOutcome> {
    const running = runningTurnEngines.get(threadId) ?? registry.get(instanceId);
    if (!running) return "unavailable";
    const outcome = await running.adapter.respondToRequest(threadId, requestId, { behavior, message }).catch(() => "unavailable" as const);
    const key = `${threadId}:${requestId}`;
    const msgId = askMessageByRequest.get(key);
    if (msgId) {
      const existingMsg = store.messagesFor(threadId).find((m) => m.id === msgId);
      if (existingMsg?.card) {
        store.patchMessage(threadId, msgId, {
          card: {
            ...existingMsg.card,
            answered: behavior === "deny" ? "rejected" : "answered",
          },
        });
      }
      askMessageByRequest.delete(key);
    }
    if (behavior === "allow" && always && rememberCommand) {
      const pending = pendingCommandRules.get(key);
      if (pending?.candidate) {
        commandAllowlist.add(pending.botId, pending.candidate);
      }
    }
    pendingCommandRules.delete(key);
    return outcome;
  }

  async function respondToCard(input: {
    auth: RequestAuth;
    threadId: string;
    requestId: string;
    behavior: "allow" | "deny" | "answer";
    message?: string;
  }) {
    const { auth, threadId, requestId, behavior, message } = input;
    if (auth.kind === "session" && !sessions.isLive(auth.session.id)) {
      return { ok: false as const, status: 401, error: "Session has ended." };
    }
    if (!ownerOrAdmin(auth)) {
      return { ok: false as const, status: 403, error: "Only the owner or an admin can answer this request." };
    }
    const bot = store.botByThread(threadId);
    if (!bot) return { ok: false as const, status: 404, error: "Chat not found." };
    const outcome = await answerRequest(
      threadId,
      botForThread(bot.id, threadId)?.modelSelection.instanceId ?? "",
      requestId,
      behavior,
      message,
      { id: bot.id, name: bot.name },
    );
    if (outcome === "unavailable") {
      return { ok: false as const, status: 409, error: "The request is no longer open." };
    }
    return { ok: true as const };
  }

  let draining = false;
  function drainQueuedSends(): void {
    if (!followupsReady || draining) return;
    draining = true;
    try {
      drainSteeredMessages(
        store,
        (botId, threadId, prompt, userMessage, excludeIds) =>
          new Promise<void>((resolve) => {
            void startTurn(botId, prompt, { threadId, userMessage, excludeMessageIds: excludeIds })
              .then(() => resolve())
              .catch(() => resolve());
          }),
        (botId, threadId) => threadBusy(botId, threadId) || Boolean(activeGroupTurnForBot(botId, threadId)),
      );
    } finally {
      draining = false;
    }
  }

  function startGroupTurn(
    groupId: string,
    text: string,
    replyTo: Message | undefined,
    sendId: string | undefined,
    channelMode: "chat" | "goal",
    _queueId: undefined,
    options: { via?: "api"; sender?: ResolvedSender; threadId?: string; mentions?: string[] } = {},
  ): Message {
    const group = store.group(groupId);
    if (!group) throw new Error(`unknown channel: ${groupId}`);
    const threadId = options.threadId ?? group.threadId;
    const msg = store.appendMessage(threadId, {
      role: "user",
      kind: "text",
      text,
      replyToId: replyTo?.id,
      sendId,
      channelMode,
      sender: options.sender,
    });
    const targets = options.mentions?.length
      ? group.memberIds.filter((id) => options.mentions!.includes(id))
      : group.memberIds.slice(0, 1);
    const firstBotId = targets[0];
    if (firstBotId) {
      const bot = store.bot(firstBotId);
      if (bot) {
        groupSpeakers.set(threadId, { botId: bot.id, name: bot.name, color: bot.color });
        void startTurn(bot.id, text, { threadId, userMessage: msg }).catch(() => {
          groupSpeakers.delete(threadId);
        });
      }
    }
    return msg;
  }

  function attachEventFold(): void {
    bus.subscribe((event: RuntimeEvent) => {
      if (event.turnId && retiredTurns.has(event.turnId)) return;

      const ownerBot = store.botByThread(event.threadId);
      const speaker = groupSpeakers.get(event.threadId);
      const eventBotId = ownerBot?.id ?? speaker?.botId;

      if (!(event.type === "item.completed" && event.itemType === "assistant_image")) {
        const publicEvent =
          event.type === "request.opened"
            ? (redactSecrets({ ...event, command: undefined, commandLine: undefined, reads: undefined }, 0, eventBotId) as RuntimeEvent)
            : publicReplyEvent(event, speaker?.botId, eventBotId);
        broadcast({ kind: "runtime", event: publicEvent });
      }

      if (!ownerBot && !speaker) return;
      const bot = ownerBot ? botForThread(ownerBot.id, event.threadId) ?? ownerBot : undefined;
      const liveTurnId = event.turnId ?? liveTurnByThread.get(event.threadId);
      if (event.turnId) liveTurnByThread.set(event.threadId, event.turnId);

      const pushMsg = (m: Omit<Message, "id" | "at">) =>
        store.appendMessage(event.threadId, speaker && m.role === "bot" ? { ...m, from: speaker } : m);

      switch (event.type) {
        case "session.started":
          if (bot && event.sessionId && event.providerInstanceId) {
            store.setResumeCursor(bot.id, event.providerInstanceId, event.sessionId, event.threadId);
          }
          break;

        case "item.started":
          if (event.itemType === "tool") {
            const name = event.title ?? "tool";
            const msg = pushMsg({
              role: "bot",
              kind: "activity",
              tool: {
                name,
                summary: event.summary,
                input: event.input === undefined ? undefined : redactSecretsInText(JSON.stringify(event.input), eventBotId),
                itemId: event.itemId ?? event.eventId,
              },
              turnId: liveTurnId,
            });
            if (event.itemId) {
              toolTurnMessages.set(`${event.threadId}:${liveTurnId ?? ""}:${event.itemId}`, msg.id);
            }
          }
          break;

        case "item.completed":
          if (event.itemType === "assistant_text") {
            const cleanText = redactSecretsInText(event.text, eventBotId);
            if (cleanText.trim()) {
              pushMsg({
                role: "bot",
                kind: "text",
                text: cleanText,
                turnId: event.turnId,
                ...(event.itemId ? { itemId: event.itemId } : {}),
              });
              activeRootWaiters.get(event.threadId)?.texts.push(cleanText);
              if (ownerBot) automaticTitles?.assistantReply(event.threadId, liveTurnId, cleanText);
            }
          } else if (event.itemType === "assistant_image") {
            try {
              const raw = event.data.replace(/^data:image\/\w+;base64,/, "");
              const bytes = Buffer.from(raw, "base64");
              const saved = saveImage(bytes, "image/png");
              const fileName = basename(saved.path);
              pushMsg({
                role: "bot",
                kind: "text",
                text: "",
                attachments: [{ kind: "image", name: fileName, mime: saved.mime, path: saved.path }],
                turnId: event.turnId,
              });
            } catch {}
          } else if (event.itemType === "tool" && event.itemId) {
            const key = `${event.threadId}:${liveTurnId ?? ""}:${event.itemId}`;
            const messageId = toolTurnMessages.get(key);
            toolTurnMessages.delete(key);
            if (messageId) {
              const existing = store.messagesFor(event.threadId).find((m) => m.id === messageId)?.tool;
              store.patchMessage(event.threadId, messageId, {
                tool: {
                  ...existing,
                  name: existing?.name ?? "tool",
                  ok: event.ok,
                  output: event.output === undefined ? undefined : redactSecretsInText(String(event.output), eventBotId),
                },
              });
            }
          }
          break;

        case "request.opened": {
          const permission = event.requestType === "permission" && !event.questions?.length;
          const asker = bot ?? (speaker ? store.bot(speaker.botId) : undefined);
          if (event.requestId && askMessageByRequest.has(`${event.threadId}:${event.requestId}`)) break;

          const effectiveMode = asker ? approvalModeFor(asker) : "ask";
          const command =
            permission && asker && event.requestId && !event.requiresExplicitApproval && event.command
              ? commandAllowlistCandidate({ ...event.command, providerInstanceId: event.providerInstanceId ?? asker.modelSelection.instanceId })
              : null;
          const verdict =
            permission && asker && event.requestId
              ? autoVerdict(effectiveMode, event.tool, {
                  requiresExplicitApproval: event.requiresExplicitApproval,
                  commandAllowed: Boolean(command && commandAllowlist.matches(asker.id, command)),
                  summary: event.summary,
                  toolAllowed: Boolean(asker.alwaysAllow?.includes(event.tool)),
                })
              : null;

          if (verdict?.approve && asker && event.requestId) {
            const instance = runningTurnEngines.get(event.threadId) ?? registry.get(event.providerInstanceId ?? asker.modelSelection.instanceId);
            const requestId = event.requestId;
            void deliverFullAccessApproval(instance?.adapter, event.threadId, requestId, event.turnId, () => true).then((outcome) => {
              if (outcome === "allowed-once" || outcome === "unavailable") {
                if (outcome === "allowed-once") {
                  pushMsg({ role: "bot", kind: "activity", tool: { name: `${verdict.approve}: ${event.summary.slice(0, 120)}`, ok: true } });
                }
                return;
              }
              pushMsg({ role: "bot", kind: "activity", tool: undeliveredApprovalTool(outcome, verdict.source) });
              if (outcome === "rejected") {
                appendDecision(DATA_DIR, {
                  threadId: event.threadId,
                  requestId,
                  botId: asker.id,
                  botName: asker.name,
                  tool: event.tool,
                  summary: event.summary,
                  decision: "auto-denied",
                  source: verdict.source,
                });
              }
            });
            break;
          }

          const message = pushMsg({
            role: "bot",
            kind: "options",
            card: {
              title: permission ? "Approval needed" : "Your agent has a question",
              subtitle: event.summary,
              options: [],
              requestId: event.requestId,
              requestType: event.requestType,
              tool: event.tool,
              ...(event.questions?.length ? { askQuestions: event.questions } : {}),
              ...(command ? { commandAllowlist: command } : {}),
            },
          });
          if (event.requestId) {
            askMessageByRequest.set(`${event.threadId}:${event.requestId}`, message.id);
            if (command && asker) pendingCommandRules.set(`${event.threadId}:${event.requestId}`, { botId: asker.id, candidate: command });
          }
          appendDecision(DATA_DIR, {
            threadId: event.threadId,
            requestId: event.requestId,
            botId: asker?.id,
            botName: asker?.name,
            tool: event.tool,
            summary: event.summary,
            decision: "card-shown",
            source: "no-grant",
          });
          break;
        }

        case "turn.completed":
        case "session.exited":
        case "cap.exhausted":
        case "runtime.error": {
          if (event.type === "runtime.error" && event.terminal === false) break;
          runningTurnEngines.delete(event.threadId);
          directTurnDispatchClaims.delete(event.threadId);
          directTurnBots.delete(event.threadId);
          revokeInternalCapabilitiesForThread(event.threadId);
          if (speaker) groupSpeakers.delete(event.threadId);
          if (bot) {
            if (store.taskByThread(bot.id, event.threadId)) store.setTaskActivity(bot.id, event.threadId, "idle");
            store.setActivity(bot.id, "idle", event.threadId);
          }
          if (!stoppedTurns.has(event.threadId) && !erroredTurns.has(event.threadId)) {
            let reason: string | null = null;
            if (event.type === "turn.completed" && !event.ok && event.stopReason) reason = event.stopReason;
            else if (event.type === "cap.exhausted") reason = "Stopped after reaching the step limit for this turn.";
            else if (event.type === "runtime.error") reason = event.message?.trim() || "The AI engine stopped unexpectedly.";
            if (reason) {
              erroredTurns.add(event.threadId);
              pushMsg({ role: "bot", kind: "activity", tool: failedTurnTool(reason) });
            }
          }
          const turnOk = event.type === "turn.completed" ? event.ok : false;
          const fallbackErr = event.type === "runtime.error" ? event.message?.trim() || "" : "";
          const waiter = activeRootWaiters.get(event.threadId);
          let resultText = "";
          if (waiter) {
            activeRootWaiters.delete(event.threadId);
            resultText = waiter.texts.join("\n").trim() || fallbackErr;
            waiter.resolve({ ok: turnOk, text: resultText });
          } else {
            const lastBot = [...store.messagesFor(event.threadId)].reverse().find(
              (m) => m.role === "bot" && m.kind === "text" && typeof m.text === "string" && m.text.trim(),
            );
            resultText = lastBot?.text?.trim() || fallbackErr;
          }
          if (ownerBot) automaticTitles?.turnEnded(event.threadId, liveTurnId, turnOk);
          finishCoordinatorRoot(event.threadId, { ok: turnOk, text: resultText });
          liveTurnByThread.delete(event.threadId);
          queueMicrotask(drainQueuedSends);
          break;
        }
      }
    });
  }

  async function handleInternalRequest(input: {
    req: IncomingMessage;
    res: ServerResponse;
    url: URL;
    path: string;
    method: string;
    json: (res: ServerResponse, status: number, body: unknown) => void;
    readBody: (req: IncomingMessage, limit?: number) => Promise<any>;
  }): Promise<boolean> {
    const { req, res, url, path, method, json, readBody } = input;
    if (!path.startsWith("/api/internal/")) return false;

    const cap = authorizedInternalCapability(req.headers.authorization);
    if (!cap) {
      json(res, 401, { error: "unauthorized internal capability" });
      return true;
    }
    const senderBot = store.bot(cap.botId);
    if (!senderBot) {
      json(res, 401, { error: "unknown bot" });
      return true;
    }

    const assertActive = () => {
      if (cap.revoked) throw Object.assign(new Error("Turn ended"), { status: 401 });
    };
    const sendRpcError = (err: unknown) => {
      const typed = err as { status?: unknown } | null;
      const status = typeof typed?.status === "number" && typed.status >= 400 && typed.status < 600 ? typed.status : 500;
      json(res, status, { error: err instanceof Error ? err.message : String(err) });
    };

    if (path === EMAIL_INTERNAL_MCP_PATH && method === "POST") {
      if (cap.kind !== "email") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      try {
        const body = await readBody(req);
        const result = await emailHost.handle(
          body,
          { botId: senderBot.id, threadId: cap.threadId },
          assertActive,
        );
        json(res, 200, { result });
      } catch (err) {
        sendRpcError(err);
      }
      return true;
    }

    if (path === CRM_INTERNAL_MCP_PATH && method === "POST") {
      if (cap.kind !== "agents") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      try {
        const body = await readBody(req);
        const result = await crmRpc(body, { service: getCrmService(), assertActive });
        json(res, 200, { result });
      } catch (err) {
        sendRpcError(err);
      }
      return true;
    }

    if (path === ENGINES_INTERNAL_MCP_PATH && method === "POST") {
      if (cap.kind !== "engines") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      try {
        const body = await readBody(req);
        const result = await enginesRpc(body, { dataDir: DATA_DIR, assertActive });
        json(res, 200, { result });
      } catch (err) {
        sendRpcError(err);
      }
      return true;
    }

    if (path === SKILLS_INTERNAL_MCP_PATH && method === "POST") {
      if (cap.kind !== "skills") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      try {
        const body = await readBody(req);
        const result = await skillsRpc(body, { dataDir: DATA_DIR, assertActive });
        json(res, 200, { result });
      } catch (err) {
        sendRpcError(err);
      }
      return true;
    }

    if (path === "/api/internal/skills" && method === "GET") {
      if (cap.kind !== "skills" && cap.kind !== "agents") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      const query = url.searchParams.get("q") ?? url.searchParams.get("query") ?? "";
      const role = url.searchParams.get("role") ?? "";
      const layerId = url.searchParams.get("layerId") ?? "";
      const rawLimit = Number(url.searchParams.get("limit") ?? "10");
      json(res, 200, listSkillCatalog({ query, role, layerId, limit: Number.isFinite(rawLimit) ? rawLimit : 10 }));
      return true;
    }

    if (path === "/api/internal/browser/mcp" && method === "POST") {
      if (cap.kind !== "browser") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      const runtime = activeBrowserRuntime();
      if (!runtime) {
        json(res, 503, { error: "Built-in browser runtime is unavailable." });
        return true;
      }
      const cfg = deps.cfg();
      if (!builtInBrowserEnabled(cfg) || senderBot.browser === false) {
        json(res, 403, { error: "Built-in browser is disabled for this bot." });
        return true;
      }
      const status = browserEngineStatus();
      if (status.kind !== "ready") {
        json(res, 503, { error: `Built-in browser is not ready: ${status.reason}` });
        return true;
      }
      try {
        assertActive();
        const body = await readBody(req);
        const rpcMethod = body?.method;
        if (rpcMethod !== "tools/list" && rpcMethod !== "tools/call") {
          json(res, 400, { error: "Unsupported browser method." });
          return true;
        }
        const gate = await ensureEgressGate();
        const session = browserSessionId(senderBot.id, "", DATA_DIR);
        const spec = agentBrowserIntegration({
          binaryPath: status.binaryPath,
          session,
          encryptionKey: browserEngineEncryptionKey(DATA_DIR),
          persistent: true,
          headless: true,
          egressPort: gate.port,
          dataDir: DATA_DIR,
        });
        const result = await runtime.agentRpc(session, spec, rpcMethod, body?.params ?? {}, assertActive, {
          botId: senderBot.id,
          threadId: cap.threadId,
        });
        json(res, 200, { result });
      } catch (err) {
        sendRpcError(err);
      }
      return true;
    }

    if (path === "/api/internal/tool-timing" && method === "POST") {
      res.writeHead(204);
      res.end();
      return true;
    }

    if (path === "/api/internal/tool-result" && method === "POST") {
      if (cap.kind !== "agents") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      const body = await readBody(req).catch(() => null);
      if (!body || typeof body.text !== "string") {
        json(res, 400, { error: "text is required." });
        return true;
      }
      const saved = toolResults.save(
        { botId: senderBot.id, threadId: cap.threadId },
        body.text,
        body.truncated === true,
      );
      json(res, 200, saved);
      return true;
    }

    if (path === "/api/internal/tool-result" && method === "GET") {
      if (cap.kind !== "agents") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      const id = url.searchParams.get("id")?.trim() ?? "";
      const offsetRaw = url.searchParams.get("offset");
      const offset = offsetRaw === null || offsetRaw === "" ? 0 : Number(offsetRaw);
      if (!id || !Number.isSafeInteger(offset) || offset < 0) {
        json(res, 400, { error: "Invalid id or offset." });
        return true;
      }
      const found = toolResults.read({ botId: senderBot.id, threadId: cap.threadId }, id, offset);
      if (!found) {
        json(res, 404, { error: "Saved tool result not found or expired." });
        return true;
      }
      json(res, 200, found);
      return true;
    }

    if (path.startsWith("/api/internal/connectors/")) {
      if (cap.kind !== "connectors") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      if (cap.revoked) {
        json(res, 401, { error: "Turn ended" });
        return true;
      }
      const sub = path.slice("/api/internal/connectors/".length);
      const cfg = deps.cfg();
      if (sub === "tools" && method === "GET") {
        const tools = composio.configured(cfg) ? await composio.listConnectorTools(cfg).catch(() => ({})) : {};
        json(res, 200, { services: tools });
        return true;
      }
      if (sub === "status" && method === "GET") {
        const status = composio.configured(cfg) ? await composio.connectionStatus(cfg, [...composio.CURATED_SLUGS]).catch(() => ({})) : {};
        json(res, 200, { services: status });
        return true;
      }
    }

    const chiefRoutes = createInternalChiefTeamRoutes({
      bot: () => store.bot(cap.botId) ?? null,
      requireActive: () => {
        if (cap.revoked) throw Object.assign(new Error("Turn ended"), { status: 401 });
      },
      teams: () => [...store.sections],
      bots: () => store.bots,
      instances: async () =>
        registry.instances().filter((i) => !isHiddenDisabledDriver(i.driverKind)).map((i) => ({
          instanceId: i.instanceId,
          driverKind: i.driverKind,
          displayName: i.displayName ?? i.driverKind,
          snapshot: registry.lastSnapshot(i.instanceId) ?? { state: "unknown" },
          models: i.models,
          capabilities: i.adapter.capabilities,
        })),
    });

    const modelRoutes = createInternalModelRoutes({
      requireActive: () => {
        if (cap.revoked) throw Object.assign(new Error("Turn ended"), { status: 401 });
      },
      menu: (search) => {
        const liveBot = store.bot(cap.botId);
        if (!liveBot) return null;
        const engines = registry.instances()
          .filter((i) => i.enabled !== false && !isHiddenDisabledDriver(i.driverKind))
          .map((i) => ({
            instanceId: i.instanceId,
            driverKind: i.driverKind,
            displayName: i.displayName,
            models: i.models,
            adapter: i.adapter,
          }));
        return modelMenu({
          engines,
          current: liveBot.modelSelection,
          pinned: [],
          refusal: () => null,
          down: (engine) => {
            const snap = registry.lastSnapshot(engine.instanceId);
            if (snap && snap.state === "unavailable") {
              return { why: snap.reason ?? "Not available right now.", connect: "Open Settings → AI to configure or start this provider." };
            }
            return null;
          },
          signedOut: (engine) => {
            const snap = registry.lastSnapshot(engine.instanceId);
            if (snap && snap.state === "available" && snap.authenticated === false) {
              return { why: snap.reason ?? "Not signed in.", connect: "Open Settings → AI to sign in or add an API key." };
            }
            return null;
          },
          search,
        });
      },
    });

    if (cap.kind === "agents") {
      if (cap.revoked) {
        json(res, 401, { error: "Turn ended" });
        return true;
      }
      const internalHandlers: RouteHandler[] = [chiefRoutes, modelRoutes];
      if (await dispatchRoutes(internalHandlers, { req, res, url, path, method, auth: { kind: "loopback", scopes: [] }, json, readBody })) {
        return true;
      }
    }

    if (path === "/api/internal/agents" && method === "GET") {
      if (cap.kind !== "agents") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      if (cap.revoked) {
        json(res, 401, { error: "Turn ended" });
        return true;
      }
      const excludeSelf = url.searchParams.get("self")?.trim() || "";
      const peers = store.bots
        .filter((b) => !b.hidden && (!excludeSelf || b.id !== excludeSelf))
        .map((b) => ({
          id: b.id,
          name: b.name,
          title: b.title ?? "",
          description: b.description ?? "",
          section: b.section ?? "",
          chiefOfStaff: Boolean(b.chiefOfStaff),
          model: b.modelSelection.model,
          modelAssigned: resolveAssignedInstance(b.modelSelection) !== null,
          busy: b.busy,
        }));
      json(res, 200, { self: senderBot.id, bots: peers });
      return true;
    }

    if (path === "/api/internal/coordinate-bots" && method === "POST") {
      if (cap.kind !== "agents") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      if (cap.revoked) {
        json(res, 401, { error: "Turn ended" });
        return true;
      }
      let body: any;
      try {
        body = await readBody(req);
      } catch (err) {
        sendRpcError(err);
        return true;
      }
      const taskText = typeof body?.message === "string"
        ? body.message.trim()
        : typeof body?.task === "string"
          ? body.task.trim()
          : typeof body?.brief === "string"
            ? body.brief.trim()
            : "";
      if (taskText.length > 50_000) {
        json(res, 400, { error: "Message exceeds maximum length (50,000 characters)." });
        return true;
      }
      const answersId = typeof body?.answers === "string" ? body.answers.trim() : "";
      if (answersId) {
        if (!taskText) {
          json(res, 400, { error: "Enter a reply message to answer this question." });
          return true;
        }
        const waiting = coordinator.status(answersId);
        const ownsWaiting = waiting && (
          waiting.assignment.requester.botId === senderBot.id ||
          waiting.assignment.requester.threadId === cap.threadId
        );
        if (!ownsWaiting) {
          json(res, 404, { error: `Assignment not waiting for an answer: ${answersId}` });
          return true;
        }
        const ok = coordinator.answerNode(answersId, taskText, { kind: "bot", botId: senderBot.id });
        if (!ok) {
          json(res, 404, { error: `Assignment not waiting for an answer: ${answersId}` });
          return true;
        }
        json(res, 200, { ok: true, id: answersId, ids: [answersId], status: "answered", message: "Answer delivered." });
        return true;
      }
      const rawIds: string[] = Array.isArray(body?.botIds)
        ? body.botIds.filter((v: unknown): v is string => typeof v === "string" && v.trim().length > 0).map((v: string) => v.trim())
        : Array.isArray(body?.bot_ids)
          ? body.bot_ids.filter((v: unknown): v is string => typeof v === "string" && v.trim().length > 0).map((v: string) => v.trim())
          : [];
      if (!rawIds.length) {
        const single = typeof body?.botId === "string" ? body.botId.trim() : typeof body?.targetBotId === "string" ? body.targetBotId.trim() : "";
        if (single) rawIds.push(single);
      }
      const uniqueIds = [...new Set(rawIds)];
      if (!uniqueIds.length) {
        json(res, 400, { error: "Specify at least one teammate in botIds." });
        return true;
      }
      if (uniqueIds.length > 20) {
        json(res, 400, { error: "At most 20 teammates can be assigned at once." });
        return true;
      }
      if (!taskText) {
        json(res, 400, { error: "Specify a message for the teammate." });
        return true;
      }
      const targets: BotRecord[] = [];
      for (const ref of uniqueIds) {
        const found = store.bot(ref) ?? store.bots.find((b) => !b.hidden && b.name.toLowerCase() === ref.toLowerCase());
        if (!found || found.hidden) {
          json(res, 404, { error: `Unknown teammate: ${ref}` });
          return true;
        }
        if (found.id === senderBot.id) {
          json(res, 400, { error: "Cannot assign a task to yourself." });
          return true;
        }
        if (resolveAssignedInstance(found.modelSelection) === null) {
          json(res, 409, {
            error: `Cannot assign work to ${found.name} because it has no active AI model assigned. Ask the user to assign a model to ${found.name} or handle the step directly.`,
            code: "no_ai",
            botId: found.id,
          });
          return true;
        }
        targets.push(found);
      }
      const threadOpt = typeof body?.thread === "string" ? body.thread.trim() : "";
      const explicitThreadId = typeof body?.threadId === "string" && body.threadId.trim() ? body.threadId.trim() : "";
      if (threadOpt !== "new" && threadOpt !== "standing") {
        for (const target of targets) {
          const wanted = threadOpt || explicitThreadId;
          if (wanted && wanted !== target.threadId && !store.taskByThread(target.id, wanted)) {
            json(res, 404, { error: `Unknown thread for teammate ${target.name}: ${wanted}` });
            return true;
          }
        }
      }
      const consult = body?.consult === true;
      const reply = body?.reply === "none" ? "none" : "resume";
      const rework = body?.rework === true;
      const doneWhen = typeof body?.doneWhen === "string"
        ? body.doneWhen.trim() || undefined
        : typeof body?.done_when === "string"
          ? body.done_when.trim() || undefined
          : undefined;
      const title = typeof body?.title === "string" ? body.title.trim() || undefined : undefined;
      const parentId = activeCoordinatorNodeByThread.get(cap.threadId) ?? coordinator.runningIn(cap.threadId)[0]?.id;
      const fanOut = targets.length > 1 ? randomUUID() : undefined;
      const receipts: Array<{ id: string; botId: string; name: string; threadId: string; status: string; duplicate: boolean }> = [];
      try {
        for (const target of targets) {
          let targetThreadId = explicitThreadId || target.threadId;
          let threadMode: "standing" | "new" | undefined;
          if (threadOpt === "new") {
            const created = store.createTask(target.id, title ?? (taskText.slice(0, 60) || "Task"), false);
            if (created) {
              targetThreadId = created.threadId;
              threadMode = "new";
            }
          } else if (threadOpt === "standing") {
            threadMode = "standing";
          } else if (threadOpt) {
            targetThreadId = threadOpt;
          }
          const enqueued = coordinator.enqueue(
            { botId: senderBot.id, threadId: cap.threadId },
            cap.generation,
            parentId,
            { botId: target.id, threadId: targetThreadId },
            taskText,
            {
              mode: consult ? "consult" : "work",
              reply,
              rework,
              ...(threadMode ? { thread: threadMode } : {}),
              ...(fanOut ? { fanOut } : {}),
              ...(doneWhen ? { doneWhen } : {}),
            },
          );
          receipts.push({
            id: enqueued.node.id,
            botId: target.id,
            name: target.name,
            threadId: targetThreadId,
            status: enqueued.node.status,
            duplicate: enqueued.duplicate,
          });
        }
      } catch (err) {
        json(res, 400, { error: err instanceof Error ? err.message : String(err) });
        return true;
      }
      const first = receipts[0]!;
      json(res, 200, {
        ok: true,
        id: first.id,
        ids: receipts.map((r) => r.id),
        botId: first.botId,
        threadId: first.threadId,
        status: first.status,
        receipts,
        message: receipts.length === 1
          ? `Assigned to ${first.name}.`
          : `Assigned to ${receipts.map((r) => r.name).join(", ")}.`,
      });
      return true;
    }

    if (path === "/api/internal/assignment-status" && method === "GET") {
      if (cap.kind !== "agents") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      if (cap.revoked) {
        json(res, 401, { error: "Turn ended" });
        return true;
      }
      const id = url.searchParams.get("id");
      if (id) {
        const found = coordinator.status(id);
        const visible = found && (
          found.assignment.requester.botId === senderBot.id ||
          found.assignment.requester.threadId === cap.threadId ||
          found.assignment.assignee.botId === senderBot.id ||
          found.assignment.assignee.destination.threadId === cap.threadId
        );
        if (!visible) {
          json(res, 404, { error: "not found" });
        } else {
          json(res, 200, found);
        }
      } else {
        json(res, 200, { outstanding: coordinator.outstandingFor(cap.threadId) });
      }
      return true;
    }

    if (path === "/api/internal/hook" && method === "POST") {
      if (cap.kind !== "agents") {
        json(res, 403, { error: "forbidden capability kind" });
        return true;
      }
      if (cap.revoked) {
        json(res, 401, { error: "Turn ended" });
        return true;
      }
      json(res, 200, { ok: true });
      return true;
    }

    json(res, 404, { error: `no internal route: ${method} ${path}` });
    return true;
  }

  return {
    sendSequencer,
    coordinator,
    emailHost,
    directTurnDispatchClaims,
    directTurnBots,
    groupSpeakers,
    groupTurnOperations,
    liveTurn: (threadId: string) => liveTurnByThread.get(threadId),
    threadBusy,
    botForThread,
    runningTurnInstance,
    activeGroupTurnForBot,
    groupThreadIsWorking,
    groupIsWorking,
    groupTurnsForBot,
    cancelGroupTurnOperations,
    hasActiveCapability,
    revokeInternalCapabilitiesForThread,
    closeOpenApprovals,
    interruptDirectThread,
    interruptAllDirectThreads,
    startTurn,
    acceptDirectSend,
    answerRequest,
    respondToCard,
    drainQueuedSends,
    startGroupTurn,
    attachEventFold,
    handleInternalRequest,
    setFollowupsReady(ready: boolean) {
      followupsReady = ready;
      if (ready) {
        drainQueuedSends();
        coordinator.tick();
      }
    },
    shutdown() {
      for (const tid of Array.from(runningTurnEngines.keys())) {
        const bot = store.botByThread(tid);
        if (bot) void interruptDirectThread(bot.id, tid);
      }
      if (egressGate) {
        const gate = egressGate;
        egressGate = null;
        egressGatePromise = null;
        void gate.close().catch(() => {});
      } else if (egressGatePromise) {
        const pending = egressGatePromise;
        egressGatePromise = null;
        void pending.then((gate) => gate.close()).catch(() => {});
      }
      coordinator.close();
    },
  };
}
