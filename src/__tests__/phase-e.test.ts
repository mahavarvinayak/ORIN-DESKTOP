import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import { isLoopbackHost, isPrivateHost, serverTransport } from "../../electron/server-address.mjs";
import { normalizeFeedUrl } from "../../electron/updater.mjs";
import { approvalModeWidens } from "../../packages/phone-protocol/src/approval-mode.ts";
import { connectorCallsIn, isOutboundTool } from "../../packages/phone-protocol/src/outbound.ts";
import { browserEngineEncryptionKey } from "../../server/browser-engine.ts";
import { resolveApproval } from "../../server/crm/approval.ts";
import {
  ensureCampaignSchema,
  hasActivePendingEnrollment,
  onMessageSent,
  pauseCampaign,
} from "../../server/crm/campaigns.ts";
import { mailOAuthToolkitFor, resolveEmailSendProvider } from "../../server/crm/connections.ts";
import { applyCrmSchema, createCrmRepositories } from "../../server/crm/repositories.ts";
import { readUsage } from "../../server/crm/scheduler.ts";
import { sendMessage } from "../../server/crm/send.ts";
import type { ConnectionRow, MessageRow } from "../../server/crm/types.ts";
import { createSkillsForAllBotsHost } from "../../server/host/skills-for-all-bots-host.ts";
import { mergeLayerSkills } from "../../server/layers/index.ts";
import { outsideFileRefused } from "../../server/outside-file-guard.ts";
import { isSecretName, redactSecrets } from "../../server/redact.ts";
import { createRoutineAuthors } from "../../server/routine-authors.ts";
import { engineProvisioningAllowed, engineProvisioningRoutes } from "../../server/routes/license.ts";
import { createOwnMcpHttpRoutes } from "../../server/routes/own-mcp-http.ts";
import { OWN_MCP_HTTP_PATH } from "../../server/routes/own-mcp-http-path.ts";
import { inSecretFolder } from "../../server/secret-folder.ts";
import { folderPageCsp } from "../../shared/app-frame/csp.ts";
import { redactSecretsInText } from "../../shared/redact.ts";
import { ownerPageId } from "../lib/app-links.ts";
import { visibleMessages } from "../state/snapshot-navigation.ts";
import { generateKeyPairSync, sign } from "node:crypto";
import { EventEmitter } from "node:events";
import { pathToFileURL } from "node:url";
import { transformSync } from "esbuild";
import { CrmScheduler } from "../../server/crm/scheduler.ts";
import { createComposioSender } from "../../server/crm/senders.ts";
import type { SendRequest } from "../../server/crm/send.ts";
import { EMAIL_FILE, EMAIL_KEY_FILE, EmailStore, type EmailAccount } from "../../server/email/store.ts";
import { readBody } from "../../server/harness/http.ts";
import { superviseChild, type ChildHandle } from "../../server/layers/installer.ts";
import { cloudBrokerEmailRelayReply, orinCloudBrokerUrl } from "../../server/orin-cloud-broker.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");
const HTTP = "http" + ":" + "//";
const HTTPS = "https" + ":" + "//";
const FILE = "file" + ":" + "//";
const EX_HOST = "updates." + "orin." + "example";
const OTHER_HOST = "evil." + "example";

const tempDirs: string[] = [];
const openDbs: DatabaseSync[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeCrmDb() {
  const db = new DatabaseSync(":memory:");
  openDbs.push(db);
  applyCrmSchema(db, readFileSync(join(ROOT, "server", "crm", "schema.sql"), "utf8"));
  db.exec(readFileSync(join(ROOT, "server", "crm", "migrations", "002_outbox.sql"), "utf8"));
  ensureCampaignSchema(db);
  return { db, repositories: createCrmRepositories(db) };
}

function makeMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: "msg-1",
    opportunity_id: null,
    campaign_id: null,
    person_id: null,
    channel: "EMAIL",
    direction: "OUT",
    subject: "Hello",
    body: "Body",
    human_score: 90,
    slop_flags: "[]",
    status: "APPROVED",
    sent_at: null,
    created_at: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

function makeConnection(overrides: Partial<ConnectionRow> = {}): ConnectionRow {
  return {
    id: "mail",
    provider: "composio",
    account: "user@gmail." + "com",
    status: "connected",
    meta: "{}",
    updated_at: "2026-12-18T00:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  while (openDbs.length) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore close errors in cleanup
    }
  }
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.unstubAllGlobals();
});

describe("Phase E1: security, redaction, file guards, and protocol invariants", () => {
  it("restricts OTA updater feed URLs to HTTPS or loopback HTTP without credentials", () => {
    expect(normalizeFeedUrl(`${HTTPS}${EX_HOST}/win/`)).toBe(`${HTTPS}${EX_HOST}/win`);
    expect(normalizeFeedUrl(`${HTTP}127.0.0.1:9999/feed/`)).toBe(`${HTTP}127.0.0.1:9999/feed`);
    expect(normalizeFeedUrl(`${HTTP}localhost:8080`)).toBe(`${HTTP}localhost:8080`);
    expect(normalizeFeedUrl(`${HTTP}[::1]:8080`)).toBe(`${HTTP}[::1]:8080`);
    expect(normalizeFeedUrl(`${HTTP}${EX_HOST}/win`)).toBeNull();
    expect(normalizeFeedUrl(`${HTTPS}user:pass@${EX_HOST}/win`)).toBeNull();
    expect(normalizeFeedUrl(`${FILE}C:/updates`)).toBeNull();
  });

  it("exports server-address helpers cleanly", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost(EX_HOST)).toBe(false);
    expect(isPrivateHost("192.168.1.10")).toBe(true);
    expect(serverTransport(`${HTTP}127.0.0.1:9899`)).toBeTruthy();
  });

  it("redacts ORIN1 signed license tokens in text", () => {
    const token = "ORIN1.eyJwbGFuIjoicHJvIn0.abcdefghijklmnop123456";
    const redacted = redactSecretsInText(`key=${token} ok`);
    expect(redacted).not.toContain("eyJwbGFuIjoicHJvIn0");
    expect(redacted).not.toContain("abcdefghijklmnop123456");
    expect(redacted).toContain("ok");
  });

  it("masks ORIN_* secret names, caps depth, and blocks __proto__ pollution", () => {
    expect(isSecretName("ORIN_GATE_UPSTREAM")).toBe(true);
    expect(isSecretName("ORIN_REMOTE_MCP_CONFIG_FOO")).toBe(true);
    expect(isSecretName("ORIN_INSTALLATION_CREDENTIAL")).toBe(true);
    expect(isSecretName("signingKey")).toBe(true);
    expect(isSecretName("licenseKey")).toBe(true);

    let deep: Record<string, unknown> = { secret: "top" };
    for (let i = 0; i < 16; i += 1) deep = { nested: deep };
    const flat = JSON.stringify(redactSecrets(deep));
    expect(flat).toContain("redacted deep value");
    expect(flat).not.toContain("top");

    const payload = JSON.parse('{"__proto__":{"pollutedPhaseE":true},"safe":"ok"}') as unknown;
    const cleaned = redactSecrets(payload) as Record<string, unknown>;
    expect(({} as Record<string, unknown>).pollutedPhaseE).toBeUndefined();
    expect(cleaned.safe).toBe("ok");
  });

  it("detects secret folders across case, legacy name, ADS, and trailing dots", () => {
    expect(inSecretFolder("/work/.orin-secrets/key")).toBe(true);
    expect(inSecretFolder("C:\\work\\.omb-secrets\\key")).toBe(true);
    expect(inSecretFolder("C:\\work\\.ORIN-SECRETS\\key")).toBe(true);
    expect(inSecretFolder("C:\\work\\.omb-secrets:stream\\key")).toBe(true);
    expect(inSecretFolder("C:\\work\\.orin-secrets. \\key")).toBe(true);
    expect(inSecretFolder("C:\\work\\notes\\readme.md")).toBe(false);
  });

  it("refuses UNC paths, extended prefixes, ADS, and trailing-dot secret filenames on Windows", () => {
    const win = {
      home: "C:\\Users\\alice",
      platform: "win32" as NodeJS.Platform,
      env: { APPDATA: "C:\\Users\\alice\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" },
    };
    expect(outsideFileRefused("\\\\server\\share\\file.txt", win)).toBe(true);
    expect(outsideFileRefused("\\\\?\\UNC\\server\\share\\file.txt", win)).toBe(true);
    expect(outsideFileRefused("\\\\?\\C:\\work\\admin-token.txt", win)).toBe(true);
    expect(outsideFileRefused("C:\\work\\cert.pem:stream", win)).toBe(true);
    expect(outsideFileRefused("C:\\work\\id_rsa.", win)).toBe(true);
    expect(outsideFileRefused("C:\\work\\notes.txt", win)).toBe(false);
  });

  it("treats custom approval mode transitions conservatively", () => {
    expect(approvalModeWidens("ask", "ask")).toBe(false);
    expect(approvalModeWidens("full", "ask")).toBe(false);
    expect(approvalModeWidens("custom", "ask")).toBe(false);
    expect(approvalModeWidens("custom", "edits")).toBe(true);
    expect(approvalModeWidens("edits", "custom")).toBe(true);
    expect(approvalModeWidens("ask", "full")).toBe(true);
    expect(approvalModeWidens("full", "edits")).toBe(false);
  });

  it("flags compound read-and-send tools and strips MCP prefixes in connectorCallsIn", () => {
    expect(isOutboundTool("GMAIL_GET_MESSAGE")).toBe(false);
    expect(isOutboundTool("GMAIL_CREATE_EMAIL_DRAFT")).toBe(false);
    expect(isOutboundTool("GMAIL_FETCH_AND_SEND_EMAIL")).toBe(true);

    expect(connectorCallsIn("mcp__composio__COMPOSIO_SEARCH_TOOLS", {})).toEqual([]);
    const calls = connectorCallsIn("mcp__own_apps__COMPOSIO_MULTI_EXECUTE_TOOL", {
      tools: [{ tool_slug: "GMAIL_SEND_EMAIL", arguments: { to: "a@b." + "test" } }],
    });
    expect(calls[0]?.slug).toBe("GMAIL_SEND_EMAIL");
  });

  it("rejects CSP injection characters in folderPageCsp", () => {
    expect(folderPageCsp("/api/files/abc/")).toContain("/api/files/abc/");
    expect(() => folderPageCsp("")).toThrow();
    expect(() => folderPageCsp("/a; script-src *")).toThrow();
    expect(() => folderPageCsp("/a'b")).toThrow();
    expect(() => folderPageCsp("/a\nb")).toThrow();
    expect(() => folderPageCsp("/a\\b")).toThrow();
  });
});

describe("Phase E2: CRM guards, campaigns, connections, and usage calculation", () => {
  it("resolves email send provider and OAuth toolkit dynamically", () => {
    expect(resolveEmailSendProvider(makeConnection({ provider: "composio", status: "connected" }))).toBe("composio");
    expect(resolveEmailSendProvider(makeConnection({ provider: "composio", status: "disconnected" }))).toBe("smtp");
    expect(resolveEmailSendProvider(makeConnection({ provider: "smtp", status: "connected" }))).toBe("smtp");
    expect(resolveEmailSendProvider(null)).toBe("smtp");

    expect(
      mailOAuthToolkitFor(makeConnection({ account: "x@gmail." + "com", meta: JSON.stringify({ oauth: { toolkit: "outlook" } }) })),
    ).toBe("outlook");
    expect(mailOAuthToolkitFor(makeConnection({ account: "x@outlook." + "com", meta: "{}" }))).toBe("outlook");
    expect(mailOAuthToolkitFor(makeConnection({ account: "x@gmail." + "com", meta: "{}" }))).toBe("gmail");
  });

  it("counts only valid non-future outbound sends in readUsage", () => {
    const { db } = makeCrmDb();
    const insert = db.prepare(
      "INSERT INTO messages (id, channel, direction, status, sent_at, created_at) VALUES (?, 'EMAIL', ?, 'SENT', ?, ?)",
    );
    const now = new Date("2026-12-18T12:00:00.000Z");
    insert.run("m1", "OUT", "2026-12-18T08:00:00.000Z", "2026-12-18T08:00:00.000Z");
    insert.run("m2", "OUT", "2026-12-18T10:30:00.000Z", "2026-12-18T10:30:00.000Z");
    insert.run("m3", "IN", "2026-12-18T11:00:00.000Z", "2026-12-18T11:00:00.000Z");
    insert.run("m4", "OUT", "2026-12-19T00:00:00.000Z", "2026-12-18T11:00:00.000Z");
    insert.run("m5", "OUT", "not-a-date", "2026-12-18T11:00:00.000Z");
    insert.run("m6", "OUT", "2026-12-17T23:00:00.000Z", "2026-12-17T23:00:00.000Z");

    const usage = readUsage(db, now, "UTC");
    expect(usage.sentToday).toBe(2);
    expect(usage.lastSentAt).toBe("2026-12-18T10:30:00.000Z");
  });

  it("enforces direction, channel, approval, and canSend guards in sendMessage", async () => {
    const cases: Array<[Partial<MessageRow>, ((m: MessageRow) => boolean) | undefined, string]> = [
      [{ direction: "IN" }, undefined, "INVALID_DIRECTION"],
      [{ channel: "LINKEDIN" }, undefined, "INVALID_CHANNEL"],
      [{ status: "DRAFT" }, undefined, "NOT_APPROVED"],
      [{}, () => false, "BLOCKED"],
    ];
    for (const [overrides, canSend, expectedReason] of cases) {
      const release = vi.fn(() => true);
      const sendFn = vi.fn();
      const msg = makeMessage(overrides);
      const result = await sendMessage(msg.id, {
        outbox: {
          claim: () => ({
            claimed: true,
            claimToken: "tok-1",
            record: {
              message_id: msg.id,
              state: "SENDING",
              idempotency_key: "idem-1",
              provider: "smtp",
              attempts: 0,
              claim_token: "tok-1",
              next_attempt_at: null,
              provider_msg_id: null,
              sent_folder_uid: null,
              last_error: null,
              created_at: msg.created_at,
              updated_at: msg.created_at,
            } as unknown as Extract<ReturnType<Parameters<typeof sendMessage>[1]["outbox"]["claim"]>, { claimed: true }>["record"],
          }),
          release,
          markSent: vi.fn(() => true),
          markFailed: vi.fn(() => true),
          markUnknown: vi.fn(() => true),
        },
        messages: { get: () => msg, update: vi.fn() },
        activities: { create: vi.fn() },
        senders: { smtp: { send: sendFn } },
        now: () => new Date("2026-12-18T12:00:00.000Z"),
        canSend,
      });
      expect(result).toEqual({ outcome: "SKIPPED", reason: expectedReason });
      expect(release).toHaveBeenCalledTimes(1);
      expect(sendFn).not.toHaveBeenCalled();
    }
  });

  it("cancels queued outbox rows on deny and blocks non-outbound/non-email approvals", () => {
    const makeDeps = (msg: MessageRow, onApproved?: (m: MessageRow) => string | undefined) => {
      const queue = vi.fn(() => "QUEUED");
      const cancel = vi.fn();
      const update = vi.fn((_id: string, patch: Partial<MessageRow>) => ({ ...msg, ...patch }));
      const pending = {
        get: (id: string) => (id === "req-1" ? { requestId: "req-1", messageId: msg.id, botId: "b1", threadId: "t1" } : null),
        set: vi.fn(),
        delete: vi.fn(),
        findByMessage: vi.fn(() => null),
      };
      return {
        queue,
        cancel,
        update,
        deps: {
          messages: { get: () => msg, update },
          outbox: { get: () => null, queue, cancel },
          activities: { create: vi.fn() },
          emitCard: vi.fn(),
          openRequestId: vi.fn(() => null),
          outboundRequests: { resolve: vi.fn() },
          pending,
          onApproved,
        } as unknown as Parameters<typeof resolveApproval>[2],
      };
    };

    const denyCase = makeDeps(makeMessage({ status: "PENDING_HUMAN_APPROVAL" }));
    const denied = resolveApproval("req-1", "deny", denyCase.deps);
    expect(denied.ok).toBe(true);
    expect(denyCase.update).toHaveBeenCalledWith("msg-1", { status: "DRAFT" });
    expect(denyCase.cancel).toHaveBeenCalledWith("msg-1");

    const liCase = makeDeps(makeMessage({ channel: "LINKEDIN", status: "PENDING_HUMAN_APPROVAL" }));
    const liRes = resolveApproval("req-1", "allow", liCase.deps);
    expect(liRes).toEqual({ ok: true, messageId: "msg-1", status: "PENDING_HUMAN_APPROVAL", outbox: "DISABLED" });
    expect(liCase.queue).not.toHaveBeenCalled();

    const hookCase = makeDeps(makeMessage({ status: "PENDING_HUMAN_APPROVAL" }), () => "DEFERRED");
    const hookRes = resolveApproval("req-1", "allow", hookCase.deps);
    expect(hookRes).toEqual({ ok: true, messageId: "msg-1", status: "APPROVED", outbox: "DEFERRED" });
    expect(hookCase.queue).not.toHaveBeenCalled();
  });

  it("clears next_step_at on onMessageSent and cancels queued outbox rows on pauseCampaign", () => {
    const { db, repositories } = makeCrmDb();
    const ts = "2026-12-18T10:00:00.000Z";
    db.prepare("INSERT INTO campaigns (id, name, status, created_at) VALUES ('c1', 'Camp', 'ACTIVE', ?)").run(ts);
    db.prepare("INSERT INTO opportunities (id, stage, created_at, updated_at) VALUES ('o1', 'APPROVED', ?, ?)").run(ts, ts);
    db.prepare(
      "INSERT INTO messages (id, opportunity_id, campaign_id, channel, direction, status, created_at) VALUES ('m1', 'o1', 'c1', 'EMAIL', 'OUT', 'SENT', ?)",
    ).run(ts);
    db.prepare(
      "INSERT INTO messages (id, opportunity_id, campaign_id, channel, direction, status, created_at) VALUES ('m2', 'o1', 'c1', 'EMAIL', 'OUT', 'APPROVED', ?)",
    ).run(ts);
    db.prepare(
      "INSERT INTO outbox (message_id, state, idempotency_key, provider, created_at, updated_at) VALUES ('m2', 'QUEUED', 'k2', 'smtp', ?, ?)",
    ).run(ts, ts);
    const steps = JSON.stringify([
      { type: "draft" },
      { type: "approve" },
      { type: "wait", minutes: 60 },
      { type: "send" },
      { type: "wait", minutes: 120 },
      { type: "send" },
    ]);
    db.prepare(
      "INSERT INTO campaign_enrollments (id, campaign_id, opportunity_id, status, step_index, steps, pending_message_id, next_step_at, created_at, updated_at) VALUES ('e1', 'c1', 'o1', 'ACTIVE', 2, ?, 'm1', ?, ?, ?)",
    ).run(steps, ts, ts, ts);

    expect(hasActivePendingEnrollment(db, "m1")).toBe(true);
    const now = new Date("2026-12-18T12:00:00.000Z");
    const sentRes = onMessageSent("m1", {
      db,
      repositories,
      now: () => now,
      timezone: () => "UTC",
      draft: vi.fn(),
      requestApproval: vi.fn(),
    } as unknown as Parameters<typeof onMessageSent>[1]);
    expect(sentRes.enrollments).toBe(1);
    expect(hasActivePendingEnrollment(db, "m1")).toBe(false);

    const enrollment = db
      .prepare("SELECT step_index, pending_message_id, next_step_at FROM campaign_enrollments WHERE id = 'e1'")
      .get() as { step_index: number; pending_message_id: string | null; next_step_at: string | null };
    expect(enrollment.step_index).toBe(5);
    expect(enrollment.pending_message_id).toBeNull();
    expect(enrollment.next_step_at).toBe("2026-12-18T14:00:00.000Z");

    pauseCampaign("c1", { db, repositories, now: () => now });
    const queued = db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE message_id = 'm2'").get() as { n: number };
    expect(queued.n).toBe(0);
  });
});

describe("Phase E3: server layers, routine authors, skills host, keys, and route guards", () => {
  it("deduplicates layer skills by layerId and lowercased name, keeping primary metadata", () => {
    type Entry = Parameters<typeof mergeLayerSkills>[0][number];
    const primary = [{ layerId: "crm", name: "SendEmail", description: "primary-bm25" }] as unknown as Entry[];
    const secondary = [
      { layerId: "crm", name: "sendemail", description: "secondary" },
      { layerId: "crm", name: "OtherSkill", description: "other" },
      { layerId: "mail", name: "sendemail", description: "diff-layer" },
    ] as unknown as Entry[];
    const merged = mergeLayerSkills(primary, secondary);
    expect(merged).toHaveLength(3);
    expect((merged[0] as unknown as { description: string }).description).toBe("primary-bm25");
  });

  it("persists and reloads nobody and outside routine writers without wiping", () => {
    const dir = makeTempDir("orin-authors-");
    const file = join(dir, "routine-authors.json");
    const first = createRoutineAuthors(file);
    first.wrote("r1", "nobody", true);
    first.wrote("r2", "outside", true);
    first.record("r1", { prompt: "hi", botId: "b1" });

    const reloaded = createRoutineAuthors(file);
    expect(reloaded.writer("r1")).toBe("nobody");
    expect(reloaded.writer("r2")).toBe("outside");
    expect(reloaded.authored("r1", { prompt: "hi", botId: "b1" })).toBe(true);
  });

  it("rejects shared-skill undo unless the card was explicitly allowed and not yet undone", () => {
    const host = createSkillsForAllBotsHost({} as unknown as Parameters<typeof createSkillsForAllBotsHost>[0]);
    const req = { requestId: "req-1" } as unknown as Parameters<typeof host.undo>[3];
    const pending = { card: { answered: undefined } } as unknown as Parameters<typeof host.undo>[2];
    const denied = { card: { answered: "deny" } } as unknown as Parameters<typeof host.undo>[2];
    const undone = { card: { answered: "allow", undone: true } } as unknown as Parameters<typeof host.undo>[2];

    for (const msg of [pending, denied, undone]) {
      const res = host.undo("b1", "t1", msg, req);
      expect(res.state).toBe("invalid");
      if (res.state === "invalid") expect(res.status).toBe(409);
    }
  });

  it("does not overwrite an invalid or unreadable browser engine encryption key", () => {
    const dir = makeTempDir("orin-bkey-");
    const created = browserEngineEncryptionKey(dir);
    expect(created).toMatch(/^[0-9a-f]{64}$/);
    expect(browserEngineEncryptionKey(dir)).toBe(created);

    const files = readdirSync(dir);
    expect(files.length).toBe(1);
    const keyFile = join(dir, files[0]!);
    writeFileSync(keyFile, "corrupted-key\n", "utf8");
    expect(() => browserEngineEncryptionKey(dir)).toThrow(/Invalid browser engine encryption key/);
    expect(readFileSync(keyFile, "utf8")).toBe("corrupted-key\n");

    const dir2 = makeTempDir("orin-bkey-dir-");
    mkdirSync(join(dir2, files[0]!));
    expect(existsSync(join(dir2, files[0]!))).toBe(true);
    expect(() => browserEngineEncryptionKey(dir2)).toThrow();
  });

  it("enforces loopback, same-origin, JSON content-type, and bearer token on own-mcp-http", async () => {
    const handler = createOwnMcpHttpRoutes({ validateToken: (t, k) => t === "good" && k === "agents" });
    const call = async (opts: { remote?: string; origin?: string; ct?: string; auth?: string }) => {
      let status = 0;
      const readBody = vi.fn(async () => "{}");
      const req = {
        headers: {
          host: "127.0.0.1:9899",
          ...(opts.origin ? { origin: opts.origin } : {}),
          ...(opts.ct !== undefined ? { "content-type": opts.ct } : {}),
          ...(opts.auth ? { authorization: opts.auth } : {}),
        },
        socket: { remoteAddress: opts.remote ?? "127.0.0.1", localPort: 9899 },
      } as unknown as IncomingMessage;
      const res = { setHeader: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
      await handler({
        req,
        res,
        path: `${OWN_MCP_HTTP_PATH}agents`,
        method: "POST",
        json: (_r: unknown, code: number) => {
          status = code;
        },
        readBody,
      } as unknown as Parameters<typeof handler>[0]);
      return { status, readBody };
    };

    const r1 = await call({ remote: "10.0.0.5", ct: "application/json", auth: "Bearer good" });
    expect(r1.status).toBe(403);
    expect(r1.readBody).not.toHaveBeenCalled();

    const r2 = await call({ origin: `${HTTPS}${OTHER_HOST}`, ct: "application/json", auth: "Bearer good" });
    expect(r2.status).toBe(403);

    const r3 = await call({ ct: "text/plain", auth: "Bearer good" });
    expect(r3.status).toBe(415);

    const r4 = await call({ ct: "application/json" });
    expect(r4.status).toBe(401);

    const r5 = await call({ ct: "application/json", auth: "Bearer bad" });
    expect(r5.status).toBe(401);
    expect(r5.readBody).not.toHaveBeenCalled();
  });

  it("gates /api/layers/start and /api/layers/<id>/skills/install behind engineProvisioningRoutes", async () => {
    const src = readFileSync(join(ROOT, "server", "routes", "license.ts"), "utf8");
    expect(src).toMatch(/start\$\|/);
    expect(src).toMatch(/skills\\\/install/);
    expect(engineProvisioningAllowed({ edition: "limited" } as unknown as Parameters<typeof engineProvisioningAllowed>[0])).toBe(false);
    expect(engineProvisioningAllowed({ edition: "enterprise" } as unknown as Parameters<typeof engineProvisioningAllowed>[0])).toBe(true);
    if (!engineProvisioningAllowed()) {
      for (const path of ["/api/layers/start", "/api/layers/crm/skills/install"]) {
        let code = 0;
        await engineProvisioningRoutes({
          res: { setHeader: vi.fn() } as unknown as ServerResponse,
          path,
          method: "POST",
          json: (_r: unknown, c: number) => {
            code = c;
          },
        } as unknown as Parameters<typeof engineProvisioningRoutes>[0]);
        expect(code).toBe(403);
      }
    }
  });
});

describe("Phase E4: link origin guard and transcript cycle safety", () => {
  it("rejects cross-origin and non-HTTP(S) URLs in ownerPageId", () => {
    const pageId = "abcdefghijklmnopqrstuv";
    vi.stubGlobal("window", { location: { origin: `${HTTP}127.0.0.1:9899` } });
    expect(ownerPageId(`${HTTP}127.0.0.1:9899/api/published-pages/${pageId}/`)).toBe(pageId);
    expect(ownerPageId(`${HTTPS}${OTHER_HOST}/api/published-pages/${pageId}/`)).toBeUndefined();
    expect(ownerPageId(`${FILE}127.0.0.1:9899/api/published-pages/${pageId}/`)).toBeUndefined();
    expect(ownerPageId(`${HTTP}127.0.0.1:9899/api/published-pages/${pageId}/?x=1`)).toBeUndefined();
    expect(ownerPageId(`${HTTP}127.0.0.1:9899/api/published-pages/${pageId}/#frag`)).toBeUndefined();
  });

  it("terminates without hanging when visibleMessages encounters a parentId cycle", () => {
    const messages = [
      { id: "m1", parentId: "m2" },
      { id: "m2", parentId: "m1" },
    ] as unknown as Parameters<typeof visibleMessages>[0]["messages"];
    const out = visibleMessages({ messages, activeLeafId: "m2" });
    expect(out.map((m) => m.id)).toEqual(["m1", "m2"]);
  });
});

describe("Phase E5: pre-deploy wind-up fixes", () => {
  const sampleAccount = (): EmailAccount => ({
    address: `user@${EX_HOST}`,
    username: `user@${EX_HOST}`,
    password: "secret",
    imap: { host: EX_HOST, port: 993, secure: true },
    connectedAt: 1_700_000_000_000,
  });

  it("refuses to overwrite a corrupt email-key file", () => {
    const dir = makeTempDir("orin-email-key-");
    const keyPath = join(dir, EMAIL_KEY_FILE);
    writeFileSync(keyPath, "not-a-valid-hex-key\n", "utf8");
    const store = new EmailStore(dir);
    expect(() => store.put(sampleAccount())).toThrow(/Invalid email encryption key/i);
    expect(readFileSync(keyPath, "utf8")).toBe("not-a-valid-hex-key\n");
    expect(existsSync(join(dir, EMAIL_FILE))).toBe(false);
  });

  it("refuses to overwrite an unreadable email store and preserves normal read/write", () => {
    const dir = makeTempDir("orin-email-store-");
    const storePath = join(dir, EMAIL_FILE);
    const keyPath = join(dir, EMAIL_KEY_FILE);
    writeFileSync(keyPath, "a".repeat(64) + "\n", "utf8");
    writeFileSync(storePath, Buffer.from("corrupt-ciphertext"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const store = new EmailStore(dir);
      expect(store.list()).toEqual([]);
      expect(() => store.put(sampleAccount())).toThrow(/Refusing to overwrite/i);
      expect(readFileSync(storePath, "utf8")).toBe("corrupt-ciphertext");
    } finally {
      warn.mockRestore();
    }

    const cleanDir = makeTempDir("orin-email-clean-");
    const clean = new EmailStore(cleanDir);
    clean.put(sampleAccount());
    expect(new EmailStore(cleanDir).list()).toHaveLength(1);
  });

  it("resolves superviseChild after killGraceMs even if killTree throws and close never fires", async () => {
    const child: ChildHandle = {
      pid: 12345,
      kill: () => true,
      onClose: () => {},
      onError: () => {},
      onStdout: () => {},
      onStderr: () => {},
    };
    const outcome = await superviseChild(child, {
      timeoutMs: 15,
      killGraceMs: 20,
      killTree: () => {
        throw new Error("kill-failed");
      },
    });
    expect(outcome.timedOut).toBe(true);
    expect(outcome.code).toBe(-1);
    expect(outcome.stderr).toContain("kill-failed");
  });

  it("settles the caps reservation when sendMessage throws during CrmScheduler.tick", async () => {
    const { db, repositories } = makeCrmDb();
    const ts = "2026-12-18T10:00:00.000Z";
    db.prepare(
      "INSERT INTO messages (id, channel, direction, status, created_at) VALUES ('m-throw', 'EMAIL', 'OUT', 'APPROVED', ?)",
    ).run(ts);
    db.prepare(
      "INSERT INTO outbox (message_id, state, idempotency_key, provider, created_at, updated_at) VALUES ('m-throw', 'QUEUED', 'k-throw', 'smtp', ?, ?)",
    ).run(ts, ts);
    const reservation = { id: "res-1" };
    const settle = vi.fn();
    const throwingOutbox = new Proxy(
      {},
      {
        get: () => () => {
          throw new Error("outbox-boom");
        },
      },
    );
    const sched = new CrmScheduler({
      db,
      send: {
        outbox: throwingOutbox as never,
        messages: repositories.messages,
        activities: repositories.activities,
        senders: { smtp: { send: vi.fn() } },
        now: () => new Date(ts),
      },
      caps: {
        config: () => ({ dailyCap: 10, dripMinMinutes: 0, dripMaxMinutes: 0, workday: null, timezone: "UTC" }),
        reserve: () => ({ ok: true, reservation }),
        settle,
      } as never,
    });
    await expect(sched.tick(new Date(ts))).rejects.toThrow("outbox-boom");
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith(reservation);
  });

  it("restricts orinCloudBrokerUrl to https or loopback http without credentials", () => {
    expect(orinCloudBrokerUrl({ ORIN_CLOUD_BROKER_URL: `${HTTPS}${EX_HOST}/api/` })).toBe(`${HTTPS}${EX_HOST}/api`);
    expect(orinCloudBrokerUrl({ ORIN_CLOUD_BROKER_URL: `${HTTP}localhost:8787` })).toBe(`${HTTP}localhost:8787`);
    expect(orinCloudBrokerUrl({ ORIN_CLOUD_BROKER_URL: `${HTTP}127.0.0.1:8787` })).toBe(`${HTTP}127.0.0.1:8787`);
    expect(orinCloudBrokerUrl({ ORIN_CLOUD_BROKER_URL: `${HTTP}[::1]:8787` })).toBe(`${HTTP}[::1]:8787`);
    expect(orinCloudBrokerUrl({ ORIN_CLOUD_BROKER_URL: `${HTTP}${OTHER_HOST}` })).toBeNull();
    expect(orinCloudBrokerUrl({ ORIN_CLOUD_BROKER_URL: `${HTTPS}user:pass@${EX_HOST}` })).toBeNull();
  });

  it("rejects readBody when the request is aborted or closes incomplete", async () => {
    const req1 = Object.assign(new EventEmitter(), { complete: false }) as unknown as IncomingMessage;
    const p1 = readBody(req1);
    req1.emit("aborted");
    await expect(p1).rejects.toMatchObject({ status: 400 });

    const req2 = Object.assign(new EventEmitter(), { complete: false }) as unknown as IncomingMessage;
    const p2 = readBody(req2);
    req2.emit("close");
    await expect(p2).rejects.toMatchObject({ status: 400 });
  });

  it("maps cloudBrokerEmailRelayReply through createComposioSender accurately", async () => {
    const req: SendRequest = {
      messageId: "m1",
      opportunityId: null,
      personId: null,
      idempotencyKey: "idem-1",
      provider: "composio",
      subject: "Hi",
      body: "Body",
    } as SendRequest;
    const run = (res: Parameters<typeof cloudBrokerEmailRelayReply>[1]) =>
      createComposioSender({
        relay: async (payload) => {
          const id = payload && typeof payload === "object" && !Array.isArray(payload) ? payload.id : null;
          return cloudBrokerEmailRelayReply(id, res);
        },
        recheck: () => {},
        call: () => ({ name: "GMAIL_SEND_EMAIL", arguments: {} }),
        providerMsgId: (_r, body) => {
          const r = body && typeof body === "object" && !Array.isArray(body) ? body.result : null;
          return r && typeof r === "object" && !Array.isArray(r) && typeof r.id === "string" ? r.id : null;
        },
      }).send(req);

    await expect(run({ status: 200, ok: true, resultType: "completed", data: { id: "gm_1" } })).resolves.toEqual({
      outcome: "accepted",
      providerMsgId: "gm_1",
    });
    await expect(run({ status: 200, ok: true, resultType: "completed", data: {} })).resolves.toMatchObject({
      outcome: "unknown",
    });
    await expect(run({ status: 200, ok: false, resultType: "failed", error: "Bad recipient" })).resolves.toEqual({
      outcome: "rejected",
      error: "Bad recipient",
    });
    await expect(run({ status: 403, ok: false, error: "License required" })).resolves.toEqual({
      outcome: "rejected",
      error: "License required",
    });
    await expect(run({ status: 503, ok: false, error: "Down" })).rejects.toThrow();
    await expect(run({ status: 200, ok: false, resultType: "pending" })).rejects.toThrow();
  });

  it("enforces auth, tool allowlist, and size limit on worker POST /composio/execute", async () => {
    const src = readFileSync(join(ROOT, "cloudflare-worker", "src", "index.ts"), "utf8");
    const compiled = transformSync(src, { loader: "ts", format: "esm" }).code;
    const dir = makeTempDir("orin-worker-");
    const modPath = join(dir, "worker.mjs");
    writeFileSync(modPath, compiled, "utf8");
    const worker = (await import(pathToFileURL(modPath).href)).default as {
      fetch: (req: Request, env: Record<string, unknown>) => Promise<Response>;
    };
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pubB64 = (publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64");
    const payloadB64 = Buffer.from(JSON.stringify({ v: 1, sub: "test" })).toString("base64url");
    const sigB64 = sign(null, Buffer.from(`ORIN1.${payloadB64}`), privateKey).toString("base64url");
    const license = `ORIN1.${payloadB64}.${sigB64}`;
    const env = {
      COMPOSIO_API_KEY: "test-key",
      ORIN_LICENSE_PUBLIC_KEY: pubB64,
      ORIN_ADMIN_TOKEN: "adm",
      ORIN_LICENSES: { get: async () => null },
    };
    const url = `${HTTPS}${EX_HOST}/composio/execute`;

    const noAuth = await worker.fetch(new Request(url, { method: "POST", body: "{}" }), env);
    expect(noAuth.status).toBe(403);

    const blocked = await worker.fetch(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-orin-license": license },
        body: JSON.stringify({ toolSlug: "LINKEDIN_SEND_MESSAGE", arguments: {} }),
      }),
      env,
    );
    expect(blocked.status).toBe(403);

    const tooBig = await worker.fetch(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-orin-license": license },
        body: "x".repeat(257 * 1024),
      }),
      env,
    );
    expect(tooBig.status).toBe(413);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ session_id: "sess_1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result_type: "completed", data: { id: "gm_42" }, log_id: "l1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const ok = await worker.fetch(
        new Request(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-orin-license": license },
          body: JSON.stringify({ toolSlug: "GMAIL_SEND_EMAIL", arguments: { recipient_email: `to@${EX_HOST}`, subject: "S", body: "B" } }),
        }),
        env,
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ ok: true, result_type: "completed", data: { id: "gm_42" }, log_id: "l1" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
