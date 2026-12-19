// ORIN Local Automation & Agent Harness Server
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { isHiddenDisabledDriver } from "../shared/ai-provider-presets.ts";
import { APPROVAL_MODES, approvalModeFor, modelSwitchNeedsAsk } from "../shared/approval-mode.ts";
import { isEffortLevel, type WireBot, type WireGroup, type WireTask } from "../shared/wire.ts";
import { ATTACHMENTS_DIR } from "./attachments.ts";
import { ADDED_ENDPOINT_PREFIX } from "./openai-compat-endpoints.ts";
import { VisibleSet } from "./bot-visibility.ts";
import { closeBrowserSession, setBrowserViewport } from "./browser-engine.ts";
import { BrowserRuntime } from "./browser-runtime.ts";
import { createCacheKeepWarm } from "./cache-keepwarm.ts";
import { cliProbeEnvironment } from "./cli-probe.ts";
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
import { isModelVariant, type ModelSelection } from "./contracts.ts";
import { startInboundSyncLoop, stopInboundSyncLoop } from "./crm/inbound-loop.ts";
import { getCrmService } from "./crm/service.ts";
import { acquireDataDirLeaseForProcess, releaseOnceAtExit } from "./data-dir-lease.ts";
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
import { createMcpConfig } from "./host/mcp-config.ts";
import { messagePages } from "./host/message-pages.ts";
import { createAutomaticThreadTitles } from "./host/thread-titles.ts";
import { getLayers } from "./layers/index.ts";
import { publishListenUrl } from "./listen-url.ts";
import { McpOAuthManager } from "./mcp-oauth.ts";
import { listMcpServers } from "./mcp-registry.ts";
import { createMemoryUpkeep } from "./memory-upkeep.ts";
import { ensureOrinStarterAgents } from "./orin-starter-agents.ts";
import { createOrinTurnEngine, DirectSendRefused } from "./orin-turn-engine.ts";
import { PhoneSecretSubmissionRegistry } from "./phone-secret.ts";
import { createPresetStore } from "./presets.ts";
import { ProviderAuthSessions } from "./provider-auth-sessions.ts";
import { redactSecrets } from "./redact.ts";
import { ownerOrAdmin, resolveRequestAuth, type RequestAuth } from "./request-auth.ts";
import { createBotCreateRoutes } from "./routes/bots-create.ts";
import { createBotLifecycleRoutes } from "./routes/bot-lifecycle.ts";
import { createBotMemoryRoutes } from "./routes/bot-memory.ts";
import { createBotMessageRoutes } from "./routes/bot-messages.ts";
import { createBotOrderRoutes } from "./routes/bot-order.ts";
import { createBotPatchRoutes } from "./routes/bot-patch.ts";
import { createBotPresetRoutes } from "./routes/bot-presets.ts";
import { createBotSettingsRoutes } from "./routes/bot-settings.ts";
import { createBotSkillsRoutes } from "./routes/bot-skills.ts";
import { createComposioUserRoutes } from "./routes/composio-users.ts";
import { createConfigReloadRoutes } from "./routes/config-reload.ts";
import { createConfigRoutes } from "./routes/config.ts";
import { createConnectorListingRoutes } from "./routes/connectors-listing.ts";
import { createConnectorRoutes } from "./routes/connectors.ts";
import { crmRoutes, startCrmOutboxLoop, stopCrmOutboxLoop } from "./routes/crm.ts";
import { createEmailRoutes } from "./routes/email.ts";
import { createEventFeed, type EventWriter } from "./routes/event-feed.ts";
import { icpRoutes } from "./routes/icp.ts";
import { createInstanceRoutes } from "./routes/instances.ts";
import { createLayerRoutes } from "./routes/layers.ts";
import { engineProvisioningAllowed, engineProvisioningRoutes, licenseRoutes } from "./routes/license.ts";
import { createMcpServerRoutes } from "./routes/mcp-servers.ts";
import { createNotificationRoutes } from "./routes/notifications.ts";
import { onboardingRoutes } from "./routes/onboarding.ts";
import { createOrinDesktopCompatRoutes } from "./routes/orin-desktop-compat.ts";
import { OWN_MCP_HTTP_PATH } from "./routes/own-mcp-http-path.ts";
import { createOwnMcpHttpRoutes } from "./routes/own-mcp-http.ts";
import { createSetupRequestRoutes } from "./routes/setup-request.ts";
import { createStatusRoutes } from "./routes/status.ts";
import { dispatchRoutes, type RouteHandler } from "./routes/table.ts";
import { createTaskRoutes } from "./routes/tasks.ts";
import { createThreadModelRoutes } from "./routes/thread-models.ts";
import { createThreadRoutes } from "./routes/threads.ts";
import { createUpgrades } from "./routes/upgrades.ts";
import { SessionRegistry } from "./sessions.ts";
import { createSkillReview } from "./skill-review.ts";
import { listSkills, readSkillFile, setSkillEnabled } from "./skills.ts";
import { serveStaticUi } from "./static-files.ts";
import { Store, type BotRecord, type GroupRecord, type TaskRecord } from "./store.ts";
import { generateThreadTitle } from "./thread-title-generate.ts";
import { ThreadStarters } from "./thread-starters.ts";
import { workspaceDir } from "./workspace.ts";

const DEFAULT_PORT = 9899;
const EXPLICIT_PORT = Boolean(process.env.ORIN_PORT?.trim() || process.env.PORT?.trim());
const INITIAL_PORT = Number(process.env.ORIN_PORT || process.env.PORT || DEFAULT_PORT);
let PORT = Number.isInteger(INITIAL_PORT) && INITIAL_PORT > 0 && INITIAL_PORT < 65536 ? INITIAL_PORT : DEFAULT_PORT;
let portFallbackAttempts = 0;
const MAX_PORT_FALLBACK = 25;
const DESKTOP_MANAGED = process.env.ORIN_DESKTOP_MANAGED === "1";
const STATIC_DIR = process.env.ORIN_STATIC_DIR ? resolve(process.env.ORIN_STATIC_DIR) : null;
const SESSION_COOKIE = "orin_session";

ensureDirs();
const releaseDataDirLease = releaseOnceAtExit(acquireDataDirLeaseForProcess(DATA_DIR));
process.on("exit", releaseDataDirLease);

const resolvedHardwareId = await hardwareId(orinHome());
const ENVIRONMENT_ID = process.env.ORIN_ENV_ID || `orin-${resolvedHardwareId.slice(0, 12)}`;

const cfg: AppConfig = loadConfig();
function reloadCfg(): void {
  const next = loadConfig();
  for (const key of Object.keys(cfg)) {
    if (!(key in next)) delete (cfg as unknown as Record<string, unknown>)[key];
  }
  Object.assign(cfg, next);
}
const registry = new ProviderRegistry(BUILT_IN_DRIVERS, {
  statusFile: join(DATA_DIR, "engine-status.json"),
  log: (line) => console.log(`[registry] ${line}`),
});
const bus = new EventBus();
const sessions = new SessionRegistry({ file: join(DATA_DIR, "sessions.json") });
const commandAllowlist = new CommandAllowlistStore(DATA_DIR);
const mcpOAuth = new McpOAuthManager({ file: join(DATA_DIR, "mcp-oauth.json") });
const providerAuthSessions = new ProviderAuthSessions();
const threadStarters = new ThreadStarters(DATA_DIR);
const upgrades = createUpgrades();
interface SseClient {
  writer: EventWriter;
  isAdmin: boolean;
}
const sseClients = new Set<SseClient>();

const STREAM_ID = randomUUID().slice(0, 12);
const STREAM_HISTORY_LIMIT = 2_000;
interface BufferedFrame {
  seq: number;
  id: string;
  kind: string;
  frame: string;
  adminOnly: boolean;
}
let streamSeq = 0;
const streamHistory: BufferedFrame[] = [];
const EPHEMERAL_FRAME_KINDS = new Set(["screen", "ping", "hello"]);
const streamCursor = (): string => `${STREAM_ID}:${streamSeq}`;

function isEphemeralPayload(kind: string, payload: Record<string, unknown>): boolean {
  if (EPHEMERAL_FRAME_KINDS.has(kind)) return true;
  if (kind === "runtime") {
    const ev = payload.event as { type?: unknown } | undefined;
    if (ev?.type === "item.output" || ev?.type === "turn.progress") return true;
  }
  return false;
}

function broadcast(payload: Record<string, unknown>, options?: { adminOnly?: boolean }): void {
  const kind = typeof payload.kind === "string" ? payload.kind : "event";
  const safePayload = kind === "screen" ? payload : (redactSecrets(payload) as Record<string, unknown>);
  const frame = JSON.stringify(safePayload);
  const adminOnly = options?.adminOnly === true;
  let id: string | undefined;
  if (!isEphemeralPayload(kind, payload)) {
    streamSeq += 1;
    id = `${STREAM_ID}:${streamSeq}`;
    streamHistory.push({ seq: streamSeq, id, kind, frame, adminOnly });
    if (streamHistory.length > STREAM_HISTORY_LIMIT) {
      streamHistory.splice(0, streamHistory.length - STREAM_HISTORY_LIMIT);
    }
  }
  for (const client of Array.from(sseClients)) {
    if (adminOnly && !client.isAdmin) continue;
    if (!client.writer.send(kind, frame, id)) sseClients.delete(client);
  }
}

const defaultSelection = (): ModelSelection => {
  const saved = cfg.defaultModelSelection;
  if (saved?.instanceId && saved.model) {
    const inst = registry.get(saved.instanceId);
    if (inst && inst.enabled !== false && !isHiddenDisabledDriver(inst.driverKind)) {
      return saved;
    }
  }
  const eligible = registry.instances().filter(
    (i) => i.enabled !== false && !isHiddenDisabledDriver(i.driverKind) && Boolean(i.models?.default),
  );
  const isReady = (i: (typeof eligible)[number]) => {
    const snap = registry.lastSnapshot(i.instanceId);
    return snap?.state === "available" && snap.authenticated !== false;
  };
  const isAddedCompat = (i: (typeof eligible)[number]) =>
    i.driverKind === "openai-compat" && i.instanceId.startsWith(ADDED_ENDPOINT_PREFIX);
  // Never pre-select unconfigured built-in openaiCompat whose DEFAULT_MODELS has no key
  const chosen =
    eligible.find((i) => isAddedCompat(i) && isReady(i)) ??
    eligible.find((i) => i.driverKind === "openai-compat" && isReady(i)) ??
    eligible.find((i) => isReady(i)) ??
    eligible.find((i) => isAddedCompat(i));
  return chosen
    ? { instanceId: chosen.instanceId, model: chosen.models.default }
    : { instanceId: "", model: "" };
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
const phoneSecretSubmissions = new PhoneSecretSubmissionRegistry();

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

let resolveProvidersReady!: () => void;
const providersReady = new Promise<void>((resolve) => { resolveProvidersReady = resolve; });
const waitForProviders = () => providersReady;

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
    reloadCfg();
    broadcast({ kind: "config", ...configStatus() });
  },
  mcpConfigBusy,
  browserRuntime: () => browserRuntime,
  automaticTitles,
  waitForProviders,
});

const routines: any = {
  start() {},
  stop() {},
  list: () => [],
  listRoutines: () => [],
  listForBot: () => [],
  forBot: () => [],
  get: () => undefined,
  isActiveThread: () => false,
  activeBotRunForBot: () => null,
  activeRunForBot: () => null,
  cancelRun: async () => false,
  finishGoalRun: () => undefined,
  disableForGroup: () => {},
  create: () => { throw new Error("Scheduled routines are not enabled in this version of ORIN."); },
  update: () => undefined,
  remove: () => false,
  delete: () => false,
  run: () => undefined,
};
const ownMcpHttpRoutes = createOwnMcpHttpRoutes({
  validateToken: (token, kind) => turnEngine.hasActiveCapability(token, kind),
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

store.onChange((change) => {
  switch (change.type) {
    case "sections":
      broadcast({ kind: "sections", sections: store.sections });
      break;
    case "message":
      broadcast({ kind: "message", threadId: change.threadId, message: change.message });
      break;
    case "message.patch":
      broadcast({ kind: "message.patch", threadId: change.threadId, message: change.message });
      break;
    case "thread":
      broadcast({ kind: "thread", threadId: change.threadId, activeLeafId: change.activeLeafId });
      break;
    case "thread.deleted":
      if (change.botId) broadcast({ kind: "thread.deleted", botId: change.botId, threadIds: [change.threadId] });
      break;
    case "bot": {
      const bot = store.bot(change.botId);
      if (bot) broadcast({ kind: "bot", bot: wireBot(bot) });
      break;
    }
    case "bot.deleted":
      broadcast({ kind: "bot.deleted", botId: change.botId });
      break;
    case "bots.order":
      broadcast({ kind: "bots.order", botIds: store.bots.map((b) => b.id) });
      break;
    case "groups.order":
      broadcast({ kind: "groups.order", groupIds: store.groups.map((g) => g.id) });
      break;
    case "group": {
      const group = store.group(change.groupId);
      if (group) broadcast({ kind: "group", group: publicGroupState(group) });
      break;
    }
    case "group.deleted":
      broadcast({ kind: "group.deleted", groupId: change.groupId });
      break;
  }
});

function checkedModelSelection(raw: unknown): { ok: true; selection: ModelSelection } | { ok: false; status: number; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, status: 400, error: "modelSelection must be an object" };
  }
  const obj = raw as { instanceId?: unknown; model?: unknown; effort?: unknown; variant?: unknown };
  if (typeof obj.instanceId !== "string" || !obj.instanceId) {
    return { ok: false, status: 400, error: "instanceId is required" };
  }
  const effort = typeof obj.effort === "string" && obj.effort.trim() ? obj.effort.trim() : undefined;
  if (effort !== undefined && !isEffortLevel(effort)) {
    return { ok: false, status: 400, error: "effort must be a supported effort level" };
  }
  const variant = typeof obj.variant === "string" && obj.variant.trim() ? obj.variant.trim() : undefined;
  if (variant !== undefined && !isModelVariant(variant)) {
    return { ok: false, status: 400, error: "variant is invalid" };
  }
  return {
    ok: true,
    selection: {
      instanceId: obj.instanceId,
      model: typeof obj.model === "string" ? obj.model : "",
      ...(effort !== undefined ? { effort } : {}),
      ...(variant !== undefined ? { variant } : {}),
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
    mcpServers: redactSecrets(cfg.mcpServers ?? {}) as Record<string, unknown>,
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
const browserRuntime = new BrowserRuntime({
  closeBrowser: async (_session, spec) => closeBrowserSession(spec.command, spec.env),
  applyViewport: async (spec, size) => {
    await setBrowserViewport(spec.command, spec.env, size);
  },
});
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

const notificationListed = () => false;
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
      reloadCfg();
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
      reloadCfg();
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
    describeInstances: async () => {
      await waitForProviders();
      return (await registry.describe()).filter((i) => !isHiddenDisabledDriver(i.driverKind));
    },
    persistProviderInstance: async (_instanceId, instances) => {
      saveConfig({ instances }, { replaceInstances: true });
      reloadCfg();
      await registry.load(instanceConfigs(cfg));
      bus.attach(registry.instances());
      broadcast({ kind: "config", ...configStatus() });
    },
    configStatus,
    broadcast,
    testCliBinary: async (cli) => ({ candidates: findCliCandidates(cli) }),
    cliProbeEnvironment,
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
      // Return null on single-user desktop so connectors.ts delegates to ORIN Cloud Broker when local Composio is unset.
      authorize: async () => null,
      remove: async () => null,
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
  (() => {
    const mcpServerResponse = () => ({ servers: listMcpServers(cfg.mcpServers) });
    const teamConnections = { personMcp: () => [] as string[], people: { connection: () => null } };
    const mcpConfig = createMcpConfig({
      cfg,
      sessions,
      mcpOAuth,
      teamConnections,
      cloudHome: null,
      fallbackPublicUrl: null,
      mcpConfigBusy,
      mcpServerResponse,
      mcpPolicyRefusal: () => undefined,
      persistMcpServers(next) {
        saveConfig({ mcpServers: next as AppConfig["mcpServers"] });
        reloadCfg();
      },
      savedCustomDomain: () => null,
      changed() {
        broadcast({ kind: "config", ...configStatus() });
      },
    });
    return createMcpServerRoutes({
      cfg,
      sessions,
      mcpOAuth,
      teamConnections,
      cloudHome: null,
      fallbackPublicUrl: null,
      savedCustomDomain: () => null,
      config: mcpConfig,
      bot: (id: string) => store.bot(id) ?? null,
      mcpServerResponse,
    });
  })(),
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
    waitForProviders,
    defaultSelection: async () => { await waitForProviders(); return defaultSelection(); },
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
    liveTurn: turnEngine.liveTurn,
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
      reloadCfg();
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
    streamCursor,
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
    actorKey: (auth: RequestAuth) => (auth.kind === "session" ? auth.session.id : "owner"),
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
      if (!inst) return { ok: false, refusal: "no engine" };
      if (typeof inst.generateText !== "function") return { ok: false, refusal: "This model doesn't support automatic title generation." };
      return { ok: true, instance: inst };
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
  createNotificationRoutes(),
  createSetupRequestRoutes({
    store,
    startTurn: turnEngine.startTurn,
    threadBusy: turnEngine.threadBusy,
    language: () => cfg.language ?? "en",
  }),
  createOrinDesktopCompatRoutes({ store, cfg, defaultSelection }),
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
    if (path.startsWith(OWN_MCP_HTTP_PATH)) {
      await ownMcpHttpRoutes({ req, res, url, path, method, auth: { kind: "loopback", scopes: [] }, json, readBody });
      return;
    }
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
      const headerSince = Array.isArray(req.headers["last-event-id"])
        ? req.headers["last-event-id"][0]
        : req.headers["last-event-id"];
      const since = (url.searchParams.get("since") ?? headerSince ?? "").trim();
      const isAdmin = ownerOrAdmin(auth);
      let activeClient: SseClient | null = null;
      eventFeed(
        req,
        res,
        auth,
        (writer) => {
          activeClient = { writer, isAdmin };
          sseClients.add(activeClient);
          const cursor = streamCursor();
          let replay: BufferedFrame[] | null = null;
          if (since.startsWith(`${STREAM_ID}:`)) {
            const parsed = Number(since.slice(STREAM_ID.length + 1));
            const oldestSeq = streamHistory.length > 0 ? streamHistory[0]!.seq : streamSeq + 1;
            if (Number.isInteger(parsed) && parsed >= oldestSeq - 1 && parsed <= streamSeq) {
              replay = parsed === streamSeq ? [] : streamHistory.filter((entry) => entry.seq > parsed);
            }
          }
          const resumed = replay !== null;
          const hello = JSON.stringify({ kind: "hello", cursor, resumed, app: "orin", environmentId: ENVIRONMENT_ID });
          if (!writer.send("hello", hello)) {
            sseClients.delete(activeClient);
            activeClient = null;
            return;
          }
          if (replay) {
            for (const entry of replay) {
              if (entry.adminOnly && !isAdmin) continue;
              if (!writer.send(entry.kind, entry.frame, entry.id)) {
                sseClients.delete(activeClient);
                activeClient = null;
                return;
              }
            }
          }
        },
        () => {
          if (activeClient) {
            sseClients.delete(activeClient);
            activeClient = null;
          }
        },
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

turnEngine.attachEventFold();
ensureOrinStarterAgents(store, { icp: null });

const server = createServer(handleRequest);
upgrades.attach(server, handleRequest);

server.on("error", (err: NodeJS.ErrnoException) => {
  if ((err.code === "EADDRINUSE" || err.code === "EACCES") && !EXPLICIT_PORT && portFallbackAttempts < MAX_PORT_FALLBACK) {
    const busyPort = PORT;
    portFallbackAttempts += 1;
    PORT += 1;
    console.warn(`[orin] port ${busyPort} is unavailable (${err.code}); trying ${PORT}`);
    setTimeout(() => server.listen(PORT, "127.0.0.1"), 50);
    return;
  }
  console.error(`[orin] failed to listen on 127.0.0.1:${PORT}: ${err.message} (${err.code ?? "ERR"})`);
  process.exit(1);
});

server.listen(PORT, "127.0.0.1", () => {
  if (!process.env.ORIN_HARNESS_URL?.trim()) {
    process.env.ORIN_HARNESS_URL = `http://127.0.0.1:${PORT}`;
  }
  console.log(`orin server on http://127.0.0.1:${PORT}`);
  publishListenUrl(server, DATA_DIR);
  void (async () => {
    try {
      await registry.load(instanceConfigs(cfg));
      const retiredIds = new Set<string>();
      const consider = (instanceId: string | undefined) => {
        if (!instanceId) return;
        const inst = registry.get(instanceId);
        if (!inst || isHiddenDisabledDriver(inst.driverKind)) retiredIds.add(instanceId);
      };
      for (const bot of store.bots) {
        consider(bot.modelSelection?.instanceId);
        consider(bot.newThreadModel?.instanceId);
        consider(bot.imageModelSelection?.instanceId);
        for (const fb of bot.fallback ?? []) consider(fb.instanceId);
        for (const task of bot.tasks ?? []) consider(task.modelSelection?.instanceId);
      }
      if (retiredIds.size > 0) {
        const replacement = defaultSelection();
        const moves = store.retireInstances(retiredIds, replacement, {
          driverKind: replacement.instanceId ? registry.get(replacement.instanceId)?.driverKind : undefined,
          canWorkOnCloud: false,
          keepCloud: () => false,
        });
        console.log(`[orin] migrated ${moves.length} hidden/missing model reference(s) off ${[...retiredIds].join(", ")}`);
      }
      bus.attach(registry.instances());
      broadcast({ kind: "config", ...configStatus() });
    } catch (err: unknown) {
      console.error("[orin] provider load failed:", err instanceof Error ? err.message : String(err));
    } finally {
      resolveProvidersReady();
      turnEngine.setFollowupsReady(true);
    }
  })();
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
    () => browserRuntime.closeAll(),
    () => bus.flushWithin(2_000),
    () => new Promise<void>((resolve) => { server.close(() => resolve()); }),
    () => releaseDataDirLease(),
  ],
  exit: (code) => process.exit(code),
});

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
