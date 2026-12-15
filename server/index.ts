// ORIN Local Automation & Agent Harness Server
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { APPROVAL_MODES, approvalModeFor, modelSwitchNeedsAsk } from "../shared/approval-mode.ts";
import type { WireBot, WireGroup, WireTask } from "../shared/wire.ts";
import { ATTACHMENTS_DIR } from "./attachments.ts";
import { VisibleSet } from "./bot-visibility.ts";
import { createCacheKeepWarm } from "./cache-keepwarm.ts";
import { CommandAllowlistStore } from "./command-allowlist.ts";
import * as composio from "./composio.ts";
import {
  DATA_DIR,
  ensureDirs,
  engineLaunches,
  instanceConfigs,
  loadConfig,
  saveConfig,
  type AppConfig,
} from "./config.ts";
import type { ModelSelection } from "./contracts.ts";
import { startInboundSyncLoop, stopInboundSyncLoop } from "./crm/inbound-loop.ts";
import { getCrmService } from "./crm/service.ts";
import { acquireDataDirLeaseForProcess } from "./data-dir-lease.ts";
import { BUILT_IN_DRIVERS } from "./drivers/builtIn.ts";
import { createEmailService } from "./email/service.ts";
import { editionStatus, licenseState, loadEnterpriseLayer } from "./enterprise.ts";
import { findCliCandidates } from "./env-path.ts";
import { reportableServerVersion } from "./environment.ts";
import { createGracefulShutdown } from "./graceful-shutdown.ts";
import { hardwareId, orinHome } from "./hardware-id.ts";
import { createApprovalModeSupport } from "./harness-capabilities.ts";
import { EventBus } from "./harness/bus.ts";
import { json, readBody } from "./harness/http.ts";
import { ProviderRegistry } from "./harness/registry.ts";
import { messagePages } from "./host/message-pages.ts";
import { createAutomaticThreadTitles } from "./host/thread-titles.ts";
import { readIcpProfile } from "./icp-context.ts";
import { getLayers } from "./layers/index.ts";
import { publishListenUrl } from "./listen-url.ts";
import { McpOAuthManager } from "./mcp-oauth.ts";
import { mcpServerNameError, parseStoredMcpServer } from "./mcp-registry.ts";
import { createMemoryUpkeep } from "./memory-upkeep.ts";
import { ensureOrinStarterAgents } from "./orin-starter-agents.ts";
import { createOrinTurnEngine, DirectSendRefused } from "./orin-turn-engine.ts";
import { PhoneSecretSubmissionRegistry } from "./phone-secret.ts";
import { createPresetStore } from "./presets.ts";
import { ProviderAuthSessions } from "./provider-auth-sessions.ts";
import { resolveRequestAuth, type RequestAuth } from "./request-auth.ts";
import { RoomContextTracker } from "./room-context.ts";
import { createBotCreateRoutes } from "./routes/bots-create.ts";
import { createBotLifecycleRoutes } from "./routes/bot-lifecycle.ts";
import { createBotMemoryRoutes } from "./routes/bot-memory.ts";
import { createBotMessageRoutes } from "./routes/bot-messages.ts";
import { createBotOrderRoutes } from "./routes/bot-order.ts";
import { createBotPatchRoutes } from "./routes/bot-patch.ts";
import { createBotPresetRoutes } from "./routes/bot-presets.ts";
import { createBotSettingsRoutes } from "./routes/bot-settings.ts";
import { createBotSkillsRoutes } from "./routes/bot-skills.ts";
import { createChannelRoutes } from "./routes/channels.ts";
import { createComposioUserRoutes } from "./routes/composio-users.ts";
import { createConfigReloadRoutes } from "./routes/config-reload.ts";
import { createConfigRoutes } from "./routes/config.ts";
import { createConnectorListingRoutes } from "./routes/connectors-listing.ts";
import { createConnectorRoutes } from "./routes/connectors.ts";
import { crmRoutes, startCrmOutboxLoop, stopCrmOutboxLoop } from "./routes/crm.ts";
import { createEmailRoutes } from "./routes/email.ts";
import { createEventFeed, type EventWriter } from "./routes/event-feed.ts";
import { createGroupOrderRoutes } from "./routes/group-order.ts";
import { createGroupRoutes } from "./routes/groups.ts";
import { icpRoutes } from "./routes/icp.ts";
import { createInstanceRoutes } from "./routes/instances.ts";
import { createLayerRoutes } from "./routes/layers.ts";
import { engineProvisioningAllowed, engineProvisioningRoutes, licenseRoutes } from "./routes/license.ts";
import { createMcpServerRoutes } from "./routes/mcp-servers.ts";
import { createNotificationRoutes, notificationListedFor } from "./routes/notifications.ts";
import { onboardingRoutes } from "./routes/onboarding.ts";
import { ownMcpHttpRoutes } from "./routes/own-mcp-http.ts";
import { createRoutineRoutes } from "./routes/routines.ts";
import { createSetupImportRoutes } from "./routes/setup-import.ts";
import { createStatusRoutes } from "./routes/status.ts";
import { dispatchRoutes, type RouteHandler } from "./routes/table.ts";
import { createTaskRoutes } from "./routes/tasks.ts";
import { createThreadModelRoutes } from "./routes/thread-models.ts";
import { createThreadRoutes } from "./routes/threads.ts";
import { createTodayRoutes } from "./routes/today.ts";
import { createUpgrades } from "./routes/upgrades.ts";
import { createUsageRoutes } from "./routes/usage.ts";
import { createWebhookRoutes } from "./routes/webhooks.ts";
import { RoutineManager } from "./routines.ts";
import { SessionRegistry } from "./sessions.ts";
import { createSkillReview } from "./skill-review.ts";
import { listSkills, readSkillFile, setSkillEnabled } from "./skills.ts";
import { serveStaticUi } from "./static-files.ts";
import { Store, type BotRecord, type GroupRecord, type TaskRecord } from "./store.ts";
import { generateThreadTitle } from "./thread-title-generate.ts";
import { ThreadStarters } from "./thread-starters.ts";
import { createTraceRecorder } from "./usage-trace/recorder.ts";
import { WebhookManager } from "./webhooks.ts";
import { workspaceDir } from "./workspace.ts";

const DEFAULT_PORT = 9799;
const PORT = Number(process.env.ORIN_PORT || process.env.PORT || DEFAULT_PORT);
const DESKTOP_MANAGED = process.env.ORIN_DESKTOP_MANAGED === "1";
const STATIC_DIR = process.env.ORIN_STATIC_DIR ? resolve(process.env.ORIN_STATIC_DIR) : null;
const SESSION_COOKIE = "orin_session";

ensureDirs();
acquireDataDirLeaseForProcess(DATA_DIR);

const resolvedHardwareId = await hardwareId(orinHome());
const ENVIRONMENT_ID = process.env.ORIN_ENV_ID || `orin-${resolvedHardwareId.slice(0, 12)}`;

let cfg: AppConfig = loadConfig();
const registry = new ProviderRegistry(BUILT_IN_DRIVERS, {
  statusFile: join(DATA_DIR, "engine-status.json"),
  log: (line) => console.log(`[registry] ${line}`),
});
const bus = new EventBus();
const sessions = new SessionRegistry({ file: join(DATA_DIR, "sessions.json") });
const commandAllowlist = new CommandAllowlistStore(DATA_DIR);
const mcpOAuth = new McpOAuthManager({ file: join(DATA_DIR, "mcp-oauth.json") });
const providerAuthSessions = new ProviderAuthSessions();
const webhooks = new WebhookManager({
  file: join(DATA_DIR, "webhooks.json"),
  botState: (botId) => (store.bot(botId) ? (store.bot(botId)!.busy ? "busy" : "ready") : "missing"),
  enqueue: () => ({ id: `wh-${Date.now()}` }),
});
const threadStarters = new ThreadStarters(DATA_DIR);
const upgrades = createUpgrades();
const sseClients = new Set<EventWriter>();

function broadcast(payload: Record<string, unknown>, _options?: { adminOnly?: boolean }): void {
  const frame = JSON.stringify(payload);
  const kind = typeof payload.kind === "string" ? payload.kind : "event";
  for (const client of [...sseClients]) {
    if (!client.send(kind, frame)) sseClients.delete(client);
  }
}

const defaultSelection = (): ModelSelection => {
  const first = registry.instances().find((i) => i.enabled !== false && i.models?.default) ?? registry.instances()[0];
  return first
    ? { instanceId: first.instanceId, model: first.models.default }
    : { instanceId: "claude", model: "claude-sonnet-4-5" };
};

const store = new Store(
  defaultSelection,
  (sel) => sel,
  (id) => registry.get(id)?.driverKind,
  () => cfg.language ?? "en",
  () => cfg.profile?.name,
);

const pages = messagePages(store);
const emailService = createEmailService({ dataDir: DATA_DIR, publicOnly: false });
getCrmService();
const layers = getLayers();
const automaticTitles = createAutomaticThreadTitles();
const roomMemberContexts = new RoomContextTracker();
const phoneSecretSubmissions = new PhoneSecretSubmissionRegistry();
const traceRecorder = createTraceRecorder({ dataDir: DATA_DIR });

let mcpConfigBusyFlag = false;
const mcpConfigBusy = {
  get: () => mcpConfigBusyFlag,
  set: (v: boolean) => { mcpConfigBusyFlag = v; },
};
let providerConfigBusyFlag = false;
const providerConfigBusy = {
  get: () => providerConfigBusyFlag,
  set: (v: boolean) => { providerConfigBusyFlag = v; },
};
const providerInstancesChanging = new Set<string>();
let browserInstallPromise: Promise<void> | null = null;
let browserInstallErr: string | null = null;
const browserEngineInstall = {
  get: () => browserInstallPromise,
  set: (p: Promise<void> | null) => { browserInstallPromise = p; },
};
const browserEngineInstallError = {
  set: (err: string | null) => { browserInstallErr = err; },
};

const supportsApprovalMode = createApprovalModeSupport({
  cliTarget: (instanceId) => registry.cliTarget(instanceId),
});

const turnEngine = createOrinTurnEngine({
  port: () => PORT,
  cfg: () => cfg,
  store,
  registry,
  bus,
  sessions,
  commandAllowlist,
  emailService,
  routines: () => routines,
  broadcast,
  configStatus,
  persistMcpServers(next) {
    saveConfig({ mcpServers: next as AppConfig["mcpServers"] });
    cfg = loadConfig();
    broadcast({ kind: "config", ...configStatus() });
  },
  mcpConfigBusy,
});

const routines = new RoutineManager({
  file: join(DATA_DIR, "routines.json"),
  botState: (botId) => (store.bot(botId) ? (store.bot(botId)!.busy ? "busy" : "ready") : "missing"),
  createTask: (botId, title) => {
    const t = store.createTask(botId, title, false);
    return t ? { threadId: t.threadId } : null;
  },
  startTurn: async (botId, threadId, prompt) => {
    await turnEngine.startTurn(botId, prompt, { threadId, unattended: true });
  },
});

const wireTask = (task: TaskRecord, botModel: ModelSelection): WireTask => ({
  ...task,
  modelSelection: task.modelSelection ?? botModel,
});

const wireBot = (bot: BotRecord): WireBot => ({
  ...(bot as unknown as WireBot),
  approvalMode: approvalModeFor(bot),
  avatarUrl: bot.avatarUrl ?? null,
  ...(bot.tasks ? { tasks: bot.tasks.map((t) => wireTask(t, bot.modelSelection)) } : {}),
});

const publicGroupState = (group: GroupRecord): WireGroup => ({
  ...(group as unknown as WireGroup),
  working: turnEngine.groupIsWorking(group),
});

function checkedModelSelection(raw: unknown): { ok: true; selection: ModelSelection } | { ok: false; status: number; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, status: 400, error: "modelSelection must be an object" };
  }
  const obj = raw as { instanceId?: unknown; model?: unknown; effort?: unknown };
  if (typeof obj.instanceId !== "string" || !obj.instanceId) {
    return { ok: false, status: 400, error: "instanceId is required" };
  }
  return {
    ok: true,
    selection: {
      instanceId: obj.instanceId,
      model: typeof obj.model === "string" ? obj.model : "",
      ...(typeof obj.effort === "string" ? { effort: obj.effort as ModelSelection["effort"] } : {}),
    },
  };
}

function configStatus(): Record<string, unknown> {
  return {
    app: "orin",
    version: reportableServerVersion(),
    language: cfg.language ?? "en",
    computerName: cfg.computerName,
    profile: cfg.profile ?? {},
    everyBotRules: cfg.everyBotRules ?? "",
    features: cfg.features ?? {},
    onboarding: cfg.onboarding ?? {},
    mcpServers: cfg.mcpServers ?? {},
    license: licenseState(),
    hardwareId: resolvedHardwareId,
    edition: editionStatus(),
    browserEngineInstallError: browserInstallErr,
    browserEngineInstalling: Boolean(browserInstallPromise),
    environmentId: ENVIRONMENT_ID,
    desktopManaged: DESKTOP_MANAGED,
  };
}

const storedAvatarExists = (avatarUrl: string): boolean => {
  if (!avatarUrl) return false;
  if (avatarUrl.startsWith("/")) return existsSync(join(ATTACHMENTS_DIR, avatarUrl.slice(1)));
  return existsSync(join(ATTACHMENTS_DIR, avatarUrl));
};

const LOOPBACK_TRUST = "owner" as const;
const LOCAL_BROWSERS = true;

const allVisible = () => new VisibleSet(store.bots, store.groups, { kind: "all" });

const browserLive = { closeAll: () => {}, closeForSession: () => {}, closeForBot: () => {} } as never;
const browserRuntime = { heldBy: () => null } as never;
const memoryUpkeep = createMemoryUpkeep({
  bots: () => store.bots,
  bot: (id) => store.bot(id) ?? undefined,
  engine: () => null,
  busy: () => false,
  addToAboutMe: () => 0,
  sourceLabel: () => "",
  mayCapture: () => false,
  restoreTurn: () => null,
  conversations: () => [],
  quietMs: () => 120_000,
  tidyHour: () => 3,
  log: () => {},
});
const cacheKeepWarm = createCacheKeepWarm({
  now: () => Date.now(),
  after: (ms, fn) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return { cancel: () => clearTimeout(t) };
  },
  windowMs: () => null,
  ineligible: () => "disabled",
  busy: () => false,
  overBudget: () => false,
  ping: async () => ({ ok: false, reason: "disabled" }),
  hold: () => {},
  book: () => {},
  changed: () => {},
});

const notificationListed = notificationListedFor();
const desktopMutationToken = () => process.env.ORIN_DESKTOP_MUTATION_TOKEN || undefined;

const ROUTES: RouteHandler[] = [
  ownMcpHttpRoutes,
  engineProvisioningRoutes,
  licenseRoutes,
  createLayerRoutes({ registry: layers.registry, lifecycle: layers.lifecycle }),
  crmRoutes,
  icpRoutes,
  onboardingRoutes,
  createEmailRoutes({ service: emailService }),
  createSetupImportRoutes({
    local: true,
    cfg,
    mcpConfigBusy,
    mcpPolicyRefusal: (name, server) => mcpServerNameError(name) ?? (parseStoredMcpServer(name, server).ok ? undefined : "invalid MCP config"),
    persistMcpServers(next) {
      saveConfig({ mcpServers: next as AppConfig["mcpServers"] });
      cfg = loadConfig();
    },
  }),
  createStatusRoutes({
    store,
    cfg,
    staticDir: STATIC_DIR,
    sharedWorkspaceFullAccessEnabled: () => false,
    adminActivityRecording: () => true,
    configStatus,
    broadcast,
    browserEngineInstall,
    browserEngineInstallError,
  }),
  createConfigReloadRoutes({
    file: join(DATA_DIR, "config.json"),
    cfg,
    load: () => loadConfig(),
    engines: (config) => engineLaunches(instanceConfigs(config)),
    allowed: (auth) => auth.kind === "loopback",
    changed: () => {
      cfg = loadConfig();
      broadcast({ kind: "config", ...configStatus() });
    },
  }),
  createConfigRoutes({
    store,
    cfg,
    registry,
    sessions,
    browserCleanup: {
      hasPendingProfile: () => false,
      prepare: () => ({ requestId: "", kind: "bot", id: "", phase: "prepared" }),
      abort: () => ({ requestId: "", kind: "bot", id: "", phase: "prepared" }),
      commit: async () => true,
      ensure: () => false,
    } as never,
    browserLive,
    browserRuntime,
    usedBrowserSessions: new Map(),
    closeBrowser: async () => true,
    browserEngineSwitched: () => {},
    decider: {
      testKey: async () => ({
        ok: true,
        provider: "anthropic",
        answers: "yes",
        latencyMs: 0,
      }) as never,
    },
    hostedModels: false,
    cloudHome: false,
    composioProjectShared: () => false,
    lendingEnabled: () => false,
    providerConfigs: () => instanceConfigs(cfg),
    vpsIdleMs: () => 0,
    vpsIdles: [],
    localVmIdleMs: () => 0,
    localVmIdles: [],
    localVmActiveThreads: new Set(),
    localVmLifecycleBusy: new Set(),
    localVmImageBusy: { get: () => false },
    localVmModeChangeBusy: { set: () => {} },
    localVmModeChanging: () => () => {},
    providerConfigBusy,
    computerProviderConfigTransitions: new Set(),
    providerOperationConflict: () => null,
    perBotLocalVmCountForModeChange: async () => null,
    checkedModelSelection,
    policyModelRefusal: () => undefined,
    browserSessionSpec: (binaryPath, session) => ({ command: binaryPath, env: { AGENT_BROWSER_SESSION: session } }),
    configStatus,
    configForAccess: (status) => status,
    resyncOpenCodeProviderKeys: () => {},
    revokeEngineCapabilities: () => {},
    reloadProviders: async () => {
      cfg = loadConfig();
      await registry.load(instanceConfigs(cfg));
      bus.attach(registry.instances());
    },
    broadcast,
    drainQueuedSends: turnEngine.drainQueuedSends,
  }),
  createInstanceRoutes({
    store,
    cfg,
    registry,
    sessions,
    providerAuthSessions,
    hostedModels: false,
    providerConfigBusy,
    providerInstancesChanging,
    describeInstances: async () => registry.describe(),
    persistProviderInstance: async () => {
      cfg = loadConfig();
      await registry.load(instanceConfigs(cfg));
      bus.attach(registry.instances());
    },
    configStatus,
    broadcast,
    testCliBinary: async (cli) => ({ candidates: findCliCandidates(cli) }),
    cliProbeEnvironment: () => process.env,
    threadBusy: turnEngine.threadBusy,
    botForThread: turnEngine.botForThread,
    activeGroupTurnForBot: turnEngine.activeGroupTurnForBot,
  }),
  createConnectorListingRoutes({ cfg: () => cfg, composio, managedHost: DESKTOP_MANAGED }),
  createComposioUserRoutes({
    cfg: () => cfg,
    shared: () => false,
    mode: composio.connectionMode,
    state: async () => ({
      choose: "none",
      current: { userId: "default", apps: [], accounts: 0, overCap: [], foreign: false },
      others: [],
      truncated: false,
      unattributed: 0,
    } as never),
    switchUser: async () => ({
      choose: "none",
      current: { userId: "default", apps: [], accounts: 0, overCap: [], foreign: false },
      others: [],
      truncated: false,
      unattributed: 0,
    } as never),
    rediscover: async () => ({
      choose: "none",
      current: { userId: "default", apps: [], accounts: 0, overCap: [], foreign: false },
      others: [],
      truncated: false,
      unattributed: 0,
    } as never),
    switched: () => {},
  }),
  createConnectorRoutes({
    cfg: () => cfg,
    composio,
    nativeTools: () => ({ ...turnEngine.emailHost.toolListing() }),
    connectCardSettle: { services: () => {}, card: () => {} },
    settingsApps: {
      status: async (_auth, status) => ({ services: status }),
      authorize: async (_auth, slug, alias) => {
        const res = await composio.authorizeService(cfg, slug, alias);
        return { status: 200, body: res };
      },
      remove: async (_auth, slug) => {
        await composio.removeService(cfg, slug);
        return { status: 200, body: { ok: true } };
      },
    },
    appRefusal: () => null,
    routineHoldsConnections: () => {},
    connectionHealth: { added: () => {}, removed: () => {} },
    connectorMessage: (_botId, threadId, messageId) =>
      store.messagesFor(threadId).find((m) => m.id === messageId) ?? null,
    githubSignInCards: { route: async () => ({ status: 404, body: { error: "not available" } }) },
    mcpSignInCards: { route: async () => ({ status: 404, body: { error: "not available" } }) },
    patchMessage: (threadId, messageId, patch) => { store.patchMessage(threadId, messageId, patch); },
    maybeResumeConnectors: () => false,
    releaseCardNode: () => {},
  }),
  createMcpServerRoutes({
    cfg: { mcpServers: cfg.mcpServers },
    sessions,
    mcpOAuth,
    teamConnections: { personMcp: () => [], people: { connection: () => null } },
    cloudHome: null,
    fallbackPublicUrl: null,
    savedCustomDomain: () => null,
    config: {
      add: async () => ({ ok: true, status: 200, body: {} }),
      update: async () => ({ ok: true, status: 200, body: {} }),
      remove: async () => ({ ok: true, status: 200, body: {} }),
      enable: async () => ({ ok: true, status: 200, body: {} }),
      disable: async () => ({ ok: true, status: 200, body: {} }),
      test: async () => ({ ok: true, status: 200, body: {} }),
    } as never,
    bot: (id: string) => store.bot(id) ?? null,
    mcpServerResponse: () => ({ servers: Object.keys(cfg.mcpServers ?? {}).map((name) => ({ name, enabled: true })) }),
  } as never),
  createBotCreateRoutes({
    store,
    cfg,
    presetStore: createPresetStore(DATA_DIR),
    orgInstallStatuses: () => new Map(),
    hostedWorkspace: false,
    hostedFullAccessRefusal: "",
    desktopManaged: DESKTOP_MANAGED,
    newBotComputer: () => "local",
    maxWorkspaceBots: 200,
    paused: () => false,
    cloudOwnerKey: null,
    hostedModels: null,
    cloudRoutineAuthors: null,
    routines: () => routines,
    storedAvatarExists,
    defaultSelection: async () => defaultSelection(),
    checkedModelSelection,
    cloudOwnerSession: () => false,
    wireBot,
  }),
  createBotPatchRoutes({
    store,
    cfg,
    registry,
    sessions,
    browserRuntime,
    browserLive,
    memoryUpkeep,
    cacheKeepWarm,
    hostedModels: null,
    supportsApprovalMode,
    routines: () => routines,
    activeVpsThreads: new Set(),
    hostedWorkspace: false,
    hostedFullAccessRefusal: "",
    desktopManaged: DESKTOP_MANAGED,
    broadcast,
    wireBot,
    publicGroupState,
    audienceChanged: () => {},
    storedAvatarExists,
    requestedTaskBot: (botId) => store.bot(botId)!,
    threadBusy: turnEngine.threadBusy,
    activeGroupTurnForBot: turnEngine.activeGroupTurnForBot,
    groupTurnsForBot: turnEngine.groupTurnsForBot,
    checkedModelSelection,
    engineSwitchNeedsAsk: modelSwitchNeedsAsk as never,
    currentBrowserSession: (botId) => `orin-${botId}`,
    interruptAllDirectThreads: turnEngine.interruptAllDirectThreads,
    cancelGroupTurnOperations: turnEngine.cancelGroupTurnOperations,
    revokeInternalCapabilitiesForThread: turnEngine.revokeInternalCapabilitiesForThread,
    runningTurnInstance: turnEngine.runningTurnInstance,
    closeOpenApprovals: turnEngine.closeOpenApprovals,
    forgetTemporaryBrowser: async () => {},
    levelOf: () => "edit",
    team: false,
    mainThreadTasks: (botId) => store.tasks(botId),
  }),
  createBotLifecycleRoutes({
    store,
    routines: () => routines,
    interruptAllDirectThreads: turnEngine.interruptAllDirectThreads,
    cancelDirectTurnDispatch: (_botId, threadId) => {
      if (threadId) turnEngine.directTurnDispatchClaims.delete(threadId);
    },
    revokeInternalCapabilitiesForThread: turnEngine.revokeInternalCapabilitiesForThread,
    groupTurnsForBot: turnEngine.groupTurnsForBot,
    cancelGroupTurnOperations: turnEngine.cancelGroupTurnOperations,
    runningTurnInstance: turnEngine.runningTurnInstance,
    closeOpenApprovals: turnEngine.closeOpenApprovals,
    deleteBotWithLifecycle: async (botId) => {
      await turnEngine.interruptAllDirectThreads(botId);
      store.deleteBot(botId);
      broadcast({ kind: "bot.deleted", botId });
      return { status: 200, body: { ok: true } };
    },
    deleteRefusal: () => null,
  }),
  createBotSettingsRoutes({
    store,
    cfg,
    registry,
    commandAllowlist,
    commandAllowlistDrivers: new Set(BUILT_IN_DRIVERS.map((d) => d.driverKind)),
    cloudHome: false,
    cloudOwnerProfileFields: ["name", "title", "description", "soul", "notifications"],
    hostedModels: null,
    supportsApprovalMode,
    directTurnBots: turnEngine.directTurnBots,
    broadcast,
    notificationListed,
    wireBot,
    cloudOwnerSession: () => false,
    storedAvatarExists,
    requestedTaskBot: (botId: string) => store.bot(botId)!,
    threadBusy: turnEngine.threadBusy,
    activeGroupTurnForBot: turnEngine.activeGroupTurnForBot,
    checkedModelSelection,
    engineSwitchNeedsAsk: modelSwitchNeedsAsk as never,
    readCursor: (_threadId: string) => ({ lastReadMessageId: undefined }),
    canManageCommandAllowlist: () => true,
    commandAllowlistResponse: (bot: BotRecord) => ({ commands: commandAllowlist.list(bot.id) }),
    cardAnswerRefusal: () => null,
    threadRead: () => {},
  } as never),
  createBotMessageRoutes({
    store,
    registry,
    routines: () => routines,
    handoffs: { current: () => null, steered: () => {} } as never,
    liveTurn: () => undefined,
    phoneSecretSubmissions,
    directTurnDispatchClaims: turnEngine.directTurnDispatchClaims,
    groupSpeakers: turnEngine.groupSpeakers,
    desktopManaged: DESKTOP_MANAGED,
    cloudHome: false,
    DirectSendRefused,
    acceptDirectSend: turnEngine.acceptDirectSend,
    directSendRefusal: (botId: string, threadId: string) => {
      if (!store.bot(botId)) return { status: 404, body: { error: "no such bot" } };
      if (!store.taskByThread(botId, threadId) && store.bot(botId)?.threadId !== threadId) {
        return { status: 409, body: { error: "thread no longer exists" } };
      }
      return null;
    },
    startTurn: turnEngine.startTurn,
    usageTriggerFor: () => ({ kind: "owner" }),
    messageSender: () => undefined,
    cloudGuestSendRefusal: () => null,
    cloudThreadRefusal: () => null,
    cardAnswerRefusal: () => null,
    commandRememberRefusal: () => null,
    requestBehavior: (v: unknown) => (v === "allow" || v === "deny" || v === "answer" ? v : null),
    requestedTaskBot: (botId: string) => store.bot(botId)!,
    botForThread: turnEngine.botForThread,
    threadBusy: turnEngine.threadBusy,
    botAtThreadCapacity: () => false,
    parksBehindCoordination: (_botId: string, threadId: string) => turnEngine.coordinator.activeDirect(threadId, true),
    activeGroupTurnForBot: turnEngine.activeGroupTurnForBot,
    runningTurnInstance: turnEngine.runningTurnInstance,
    engineSteersImages: () => false,
    resolveReplyTarget: (threadId: string, value: unknown) =>
      typeof value === "string" ? store.messagesFor(threadId).find((m) => m.id === value) : undefined,
    turnSelection: (botId: string, threadId: string) => turnEngine.botForThread(botId, threadId)?.modelSelection,
    policyModelRefusal: () => undefined,
    clearUnattended: () => {},
    drainQueuedSends: turnEngine.drainQueuedSends,
    answeringCardAs: async (_auth: unknown, _threadId: unknown, _reqId: unknown, work: () => Promise<void>) => { await work(); },
    resolveAndSendTrust: () => false,
    resolveAndSendTeamSetup: async () => false,
    resolveAndSendMcp: async () => false,
    resolveAndSendRoutine: () => false,
    resolveAndSendProfile: () => false,
    resolveAndSendModel: () => false,
    resolveSkillRequest: () => ({ claimed: false }),
    sendSkillResolution: () => false,
    answerRequest: turnEngine.answerRequest,
    deliverLateQuestionAnswer: async () => ({ queued: false }),
    stopThreadForPerson: async (botId: string, threadId: string) => { await turnEngine.interruptDirectThread(botId, threadId); },
    cancelDirectTurnDispatch: (_botId: string, threadId?: string) => {
      if (threadId) turnEngine.directTurnDispatchClaims.delete(threadId);
    },
    revokeInternalCapabilitiesForThread: turnEngine.revokeInternalCapabilitiesForThread,
    cancelGroupTurnOperations: turnEngine.cancelGroupTurnOperations,
    closeOpenApprovals: turnEngine.closeOpenApprovals,
    harnessCardOutcome: async () => undefined,
    pressRecords: () => null,
    serverPress: () => null,
    relayedReaction: () => {},
    answeredIn: (threadId: string) => threadId,
    fromPhone: () => false,
    notePhoneSend: () => {},
    goals: { start: async () => ({ ok: false as const, status: 404, error: "not enabled" }) },
  } as never),
  createBotSkillsRoutes({
    store,
    cfg,
    listBotSkills: (bot) => listSkills(bot.id),
    readBotSkillFile: (bot, name) => readSkillFile(bot.id, name),
    toggleWorkspaceSkill: (bot, name, enabled) => {
      const res = setSkillEnabled(bot.id, name, enabled);
      return "error" in res ? null : res;
    },
    stagedSkillListing: (s) => s,
    team: false,
  }),
  createBotOrderRoutes({ store, visibleFor: allVisible }),
  createBotPresetRoutes({ presets: createPresetStore(DATA_DIR), orgStatuses: () => new Map() }),
  createBotMemoryRoutes({
    bot: (id: string) => store.bot(id),
    taskByThread: (botId: string, threadId: string) => store.taskByThread(botId, threadId),
    upkeep: memoryUpkeep,
    aboutMe: () => cfg.profile?.aboutMe ?? "",
    saveAboutMe: (text: string) => {
      saveConfig({ profile: { ...cfg.profile, aboutMe: text } });
      cfg = loadConfig();
    },
  } as never),
  createThreadRoutes({
    store,
    coordinator: turnEngine.coordinator,
    groupThreadIsWorking: turnEngine.groupThreadIsWorking,
    userName: () => cfg.profile?.name ?? "User",
    sessions,
    groupUsageReader: { refresh: async () => {} },
    hostedWorkspace: false,
    sessionCookie: SESSION_COOKIE,
    loopback: { trust: LOOPBACK_TRUST, localBrowsers: LOCAL_BROWSERS },
    lendingEnabled: () => false,
    workspaceAccess: () => null,
    desktopMutationToken,
    companionMutationToken: () => undefined,
    cliOwnerToken: () => undefined,
    defaultPage: 50,
    pageSize: (raw) => {
      if (raw === null) return 50;
      const n = Number(raw);
      return Number.isInteger(n) && n > 0 && n <= 200 ? n : null;
    },
    messagePage: pages.messagePage,
    messagePageBefore: pages.messagePageBefore,
    messageWindow: pages.messageWindow,
    publicBotQueuedMessages: () => ({}),
    publicGroupState,
    wireBot,
    botComputerControlSnapshot: () => ({ held: false, helpReason: null, heldSinceMs: null }),
    messageFileRootsForThread: (senderId) => [workspaceDir(senderId), ATTACHMENTS_DIR],
    viewerFor: () => ({ kind: "all", email: cfg.profile?.email }),
    visibleTo: allVisible,
    uploads: { note: () => {}, owns: () => true },
    attachmentInUse: () => false,
  }),
  createTaskRoutes({
    store,
    sideConversations: { get: () => null, drop: () => false } as never,
    cloudHome: false,
    desktopManaged: DESKTOP_MANAGED,
    hostedWorkspace: false,
    hostedFullAccessRefusal: "",
    hostedModels: null,
    routines: () => routines,
    coordinator: turnEngine.coordinator,
    handoffs: { forget: () => {} } as never,
    skillReview: createSkillReview({
      enabled: () => false,
      threshold: () => 10,
      bot: () => undefined,
      engine: () => null,
      busy: () => false,
      transcript: () => null,
      skills: () => [],
      currentSha: () => null,
      apply: () => ({ ok: false, error: "off" }),
      statePath: join(DATA_DIR, "skill-review.json"),
    }),
    threadStarters,
    phoneSecretSubmissions,
    titleRegenerations: new Set(),
    automaticTitles,
    directTurnGenerationByThread: new Map(),
    actorKey: (auth: RequestAuth & { kind: "session" }) => auth.session.id,
    cloudOwnerSession: () => false,
    cloudThreadRefusal: () => null,
    sharedWorkspaceFullAccessEnabled: () => false,
    supportsApprovalMode: (_sel: unknown, mode: (typeof APPROVAL_MODES)[number]) => APPROVAL_MODES.includes(mode),
    threadBusy: turnEngine.threadBusy,
    broadcast,
    notificationListed,
    publicBot: wireBot,
    wireBot,
    wireTask,
    pageSize: () => 50,
    messagePage: pages.messagePage,
    checkedModelSelection,
    checkedTaskModelSwitch: () => ({ ok: true }),
    threadTitleGate: (bot: BotRecord) => {
      const inst = registry.get(bot.modelSelection.instanceId);
      return inst ? { ok: true, instance: inst } : { ok: false, refusal: "no engine" };
    },
    generateThreadTitle,
    settleDirectFollowup: () => {},
    clearTurnDigestState: () => {},
    revokeInternalCapabilitiesForThread: turnEngine.revokeInternalCapabilitiesForThread,
    stagedSkillCleanupsForThread: () => [],
    rejectDeletedThreadSkillStages: () => {},
    newThreadStart: (bot: BotRecord) => ({
      modelSelection: bot.modelSelection,
      approvalMode: { from: approvalModeFor(bot) },
    }),
  } as never),
  createThreadModelRoutes({
    bot: (id) => store.bot(id),
    busy: turnEngine.threadBusy,
    follow: () => [],
    mayChangeModel: () => true,
    reply: (id) => wireBot(store.bot(id)!),
  }),
  createGroupRoutes({
    store,
    cloudHome: false,
    visibleFor: allVisible,
    actorKey: (auth) => auth.session.id,
    threadStarters,
    createChannel: (body) => {
      const b = (body ?? {}) as { name?: string; memberIds?: string[] };
      return store.createGroup(String(b.name || "Team Channel"), Array.isArray(b.memberIds) ? b.memberIds : []);
    },
    publicGroupState,
  }),
  createGroupOrderRoutes({ store, visibleFor: allVisible } as never),
  createChannelRoutes({
    store,
    cfg,
    userName: () => cfg.profile?.name ?? "User",
    desktopManaged: DESKTOP_MANAGED,
    routines: () => routines,
    broadcast,
    notificationListed,
    actorKey: (auth: RequestAuth & { kind: "session" }) => auth.session.id,
    threadStarters,
    phoneSecretSubmissions,
    sendSequencer: turnEngine.sendSequencer,
    roomMemberContexts,
    skillReview: { dropThread: () => {} },
    groupSpeakers: turnEngine.groupSpeakers,
    groupTurnOperations: turnEngine.groupTurnOperations,
    lastReply: new Map(),
    cloudThreadRefusal: () => null,
    messageSender: () => undefined,
    usageTriggerFor: () => ({ kind: "owner" }),
    publicGroupState,
    groupWithThread: publicGroupState,
    updateChannel: (id: string, patch: unknown) => store.patchGroup(id, patch as Partial<GroupRecord>)!,
    groupIsWorking: turnEngine.groupIsWorking,
    groupThreadIsWorking: turnEngine.groupThreadIsWorking,
    readCursor: () => ({}),
    pageSize: () => 50,
    messagePage: pages.messagePage,
    resolveReplyTarget: (threadId: string, val: unknown) =>
      typeof val === "string" ? store.messagesFor(threadId).find((m) => m.id === val) : undefined,
    runningTurnInstance: turnEngine.runningTurnInstance,
    engineSteersImages: () => false,
    startGroupTurn: turnEngine.startGroupTurn,
    applyRoomHoldsFromMessage: () => {},
    cancelGroupTurnOperations: turnEngine.cancelGroupTurnOperations,
    speakerOnHandedWork: () => false,
    drainQueuedChannelSends: () => {},
    clearTurnDigestState: () => {},
    closeOpenApprovals: turnEngine.closeOpenApprovals,
    revokeInternalCapabilitiesForThread: turnEngine.revokeInternalCapabilitiesForThread,
    stagedSkillCleanupsForThread: () => [],
    rejectDeletedThreadSkillStages: () => {},
  } as never),
  createRoutineRoutes({
    routines: () => routines,
    visibleFor: allVisible,
    hiddenRoutineTarget: () => null,
    teamRoutines: { bodyRefusal: () => null, justMe: () => undefined },
    standIns: () => store.standIns,
    ownHomeOwner: () => true,
    routineLending: () => false,
    routineModelChecks: {
      refusal: () => null,
    } as never,
    withRoutineWriter: (_w, fn) => fn(),
    actorKey: (auth) => auth.session.id,
    cloudHome: false,
    cloudTeam: false,
    cloudOwnerKey: null,
    cloudOutsideKey: "",
    cloudNobodyKey: "",
    cloudOwnerSession: () => false,
    cloudOwnerPerson: () => false,
    ownerOrAdmin: () => true,
    cloudRoutineAuthors: null,
    phonesRoutineAuthors: null,
    phonesRoutineEdited: () => {},
    moveFrozen: () => false,
    recordOwnerStartedRun: () => {},
  }),
  createNotificationRoutes(undefined, notificationListed),
  createTodayRoutes({
    sources: () => ({
      bots: store.bots,
      groups: store.groups,
      routines,
      parked: turnEngine.coordinator.active(),
      webhooks,
      engines: registry.instances().map((instance) => ({
        instanceId: instance.instanceId,
        snapshot: registry.lastSnapshot(instance.instanceId),
      })),
    }),
    visibleFor: allVisible,
  }),
  createUsageRoutes({
    dataDir: DATA_DIR,
    prices: () => null,
    budget: () => null,
    caps: () => null,
    onPlan: () => false,
    currency: () => "USD",
    recorder: traceRecorder,
    messages: (threadId) => store.messagesFor(threadId),
    liveBot: (id) => {
      const b = store.bot(id);
      if (!b) return null;
      return {
        botId: b.id,
        botName: b.name,
        model: b.modelSelection.model,
        driverKind: registry.get(b.modelSelection.instanceId)?.driverKind ?? "unknown",
      };
    },
    canSee: () => () => true,
    rowFor: () => (row) => row,
  }),
  createWebhookRoutes({
    webhooks,
    ingress: () => ({ available: false, baseUrl: "" }),
    visible: allVisible,
  }),
];

const eventFeed = createEventFeed(upgrades, 25_000, (id) => sessions.isLive(id));

const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
  let url: URL;
  try {
    url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  } catch {
    return json(res, 400, { error: "invalid request URL" });
  }
  const path = url.pathname;
  const method = req.method ?? "GET";

  try {
    if (path.startsWith("/api/internal/")) {
      await turnEngine.handleInternalRequest({ req, res, url, path, method, json, readBody });
      return;
    }

    if (method === "GET" && path === "/.well-known/orin/environment") {
      json(res, 200, {
        service: "orin",
        app: "orin",
        environmentId: ENVIRONMENT_ID,
        desktopManaged: DESKTOP_MANAGED,
      });
      return;
    }

    if ((method === "GET" || method === "HEAD") && !path.startsWith("/api/")) {
      if (serveStaticUi(STATIC_DIR, req, res, path)) return;
    }

    const { auth } = resolveRequestAuth(req, {
      sessions,
      cookieName: SESSION_COOKIE,
      streamPath: "/api/events",
      url,
      loopbackMutationToken: desktopMutationToken(),
      loopbackTrust: LOOPBACK_TRUST,
      trustLocalBrowser: LOCAL_BROWSERS,
    });

    if (!auth) {
      return json(res, 401, { error: "unauthorized" });
    }

    if (path === "/api/events") {
      eventFeed(
        req,
        res,
        auth,
        (writer) => {
          sseClients.add(writer);
          writer.send("hello", JSON.stringify({ kind: "hello", app: "orin", environmentId: ENVIRONMENT_ID }));
        },
        () => {},
      );
      return;
    }

    if (method === "GET" && path === "/api/auth/session") {
      return json(res, 200, {
        kind: "loopback",
        scopes: auth.scopes,
        environmentId: ENVIRONMENT_ID,
        desktopManaged: DESKTOP_MANAGED,
      });
    }

    if (await dispatchRoutes(ROUTES, { req, res, url, path, method, auth, json, readBody })) {
      return;
    }

    return json(res, 404, { error: `no route: ${method} ${path}` });
  } catch (err) {
    const status = typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : 500;
    const message = err instanceof Error ? err.message : String(err);
    return json(res, status, { error: message });
  }
};

const edition = await loadEnterpriseLayer({ dataDir: DATA_DIR, orinHome: orinHome() });
console.log(`[orin] edition=${edition.edition} env=${ENVIRONMENT_ID}`);

await registry.load(instanceConfigs(cfg));
bus.attach(registry.instances());
turnEngine.attachEventFold();

ensureOrinStarterAgents(store, { icp: readIcpProfile() });

const server = createServer(handleRequest);
upgrades.attach(server, handleRequest);

server.listen(PORT, "127.0.0.1", () => {
  console.log(`orin server on http://127.0.0.1:${PORT}`);
  publishListenUrl(server, DATA_DIR);
  turnEngine.setFollowupsReady(true);
  startCrmOutboxLoop();
  startInboundSyncLoop();
  routines.start();
  if (engineProvisioningAllowed()) {
    void layers.lifecycle.start().catch((err: unknown) => {
      console.warn("layers: start failed", err instanceof Error ? err.message : String(err));
    });
  }
});

const shutdown = createGracefulShutdown({
  cleanup: [
    () => stopCrmOutboxLoop(),
    () => stopInboundSyncLoop(),
    () => routines.stop(),
    () => turnEngine.shutdown(),
    () => bus.flushWithin(2_000),
    () => new Promise<void>((resolve) => { server.close(() => resolve()); }),
  ],
  exit: (code) => process.exit(code),
});

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
