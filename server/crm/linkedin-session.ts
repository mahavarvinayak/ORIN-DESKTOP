// Managed local LinkedIn Connector session helper.
//
// Keeps ORIN's LinkedIn browser profile isolated under DATA_DIR/linkedin-profile/profile
// (dedicated auth root so profile_claim.py never collides with DATA_DIR/data/engines)
// so it never collides with a user's personal profile, passes required OS/browser env vars when
// spawning the managed connector binary, verifies sessions via `--status`, and launches
// interactive `--login` in the background without ever pretending a session is connected early.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { DATA_DIR } from "../config.ts";
import { venvScriptPath } from "../layers/install-mcp.ts";
import { LINKEDIN_MCP } from "../layers/pins.ts";
import { createLayerStateStore } from "../layers/store.ts";
import { killCliTree } from "../procs.ts";
import { upsertConnection, type ConnectionRepository, type ConnectResult } from "./connections.ts";

const STATUS_TIMEOUT_MS = 30_000;
const LOGIN_TIMEOUT_SECONDS = 300;
const LOGIN_EARLY_EXIT_CHECK_MS = 1_000;
const LOGOUT_TIMEOUT_MS = 10_000;

const INHERITED_ENV_KEYS = [
  "PATH",
  "Path",
  "PATHEXT",
  "SystemRoot",
  "SYSTEMDRIVE",
  "ComSpec",
  "WINDIR",
  "USERPROFILE",
  "HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "TMPDIR",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "COMMONPROGRAMFILES",
  "ProgramData",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "OS",
  "LANG",
  "LC_ALL",
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "CHROME_PATH",
  "PLAYWRIGHT_BROWSERS_PATH",
  "LINKEDIN_COOKIE",
  "DISPLAY",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
] as const;

const INVALID_SESSION_RE =
  /no valid.*session|not logged in|no session|session.*(expired|invalid|missing|not found)|login required|sign in required|checkpoint|authwall/iu;

const TRANSIENT_STATUS_ERROR_RE =
  /\b(?:traceback|exception|timed out|timeout|econnrefused|enotfound|network error)\b|\berror:/iu;

/** Pure classifier for `--status` output so empty output never fakes a connected session. */
export function classifyLinkedInStatusOutput(exitOk: boolean, stdout: string, stderr: string): LinkedInSessionCheck {
  const combined = `${stdout}\n${stderr}`.trim();
  if (!exitOk) {
    return {
      ok: false,
      reason: summarizeOutput(stdout, stderr, "No active LinkedIn session found. Click Connect LinkedIn to sign in."),
    };
  }
  if (!combined) {
    return {
      ok: false,
      reason: "LinkedIn Connector returned no session status. Click Connect LinkedIn to sign in or try again.",
    };
  }
  if (INVALID_SESSION_RE.test(combined)) {
    return {
      ok: false,
      reason: summarizeOutput(stdout, stderr, "LinkedIn session is missing or expired. Click Connect LinkedIn to sign in."),
    };
  }
  if (TRANSIENT_STATUS_ERROR_RE.test(combined)) {
    return {
      ok: false,
      reason: summarizeOutput(stdout, stderr, "Could not verify the LinkedIn session right now. Try again."),
    };
  }
  return { ok: true, reason: "LinkedIn session verified and ready." };
}

export interface LinkedInSessionCheck {
  readonly ok: boolean;
  readonly reason: string;
}

export interface LinkedInSessionDeps {
  isBinaryInstalled(): boolean;
  hasLocalProfile(): boolean;
  connect(repository: ConnectionRepository): Promise<ConnectResult>;
  test(repository: ConnectionRepository): Promise<ConnectResult>;
  disconnect(repository: ConnectionRepository): Promise<ConnectResult>;
}

/** Path to the installed managed LinkedIn Connector executable inside DATA_DIR. */
export function linkedinBinaryPath(dataDir: string = DATA_DIR): string {
  return venvScriptPath(join(dataDir, "venvs", LINKEDIN_MCP.venv), LINKEDIN_MCP.command.script);
}

/** Isolated browser profile directory for ORIN's managed LinkedIn Connector (dedicated parent auth root). */
export function linkedinProfileDir(dataDir: string = DATA_DIR): string {
  return join(dataDir, "linkedin-profile", "profile");
}

/** CLI arguments for launching the managed LinkedIn Connector stdio server. */
export function linkedinServerArgs(dataDir: string = DATA_DIR): string[] {
  return ["--user-data-dir", linkedinProfileDir(dataDir), ...LINKEDIN_MCP.command.args];
}

/** Essential OS, browser, and Python UTF-8 environment variables for spawning the connector. */
export function linkedinSpawnEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of INHERITED_ENV_KEYS) {
    const val = baseEnv[key];
    if (typeof val === "string" && val.length > 0) {
      env[key] = val;
    }
  }
  env.PYTHONUTF8 = "1";
  env.PYTHONIOENCODING = "utf-8";
  env.LINKEDIN_MCP_CONTAINER = "false";
  env.AUTO_IMPORT_FROM_BROWSER = "false";
  return env;
}

/** True when the managed LinkedIn Connector layer is enabled and the connector binary exists on disk. */
export function isManagedLinkedInInstalled(dataDir: string = DATA_DIR): boolean {
  const layerStore = createLayerStateStore({ dataDir });
  if (!layerStore.isEnabled("linkedin-mcp-server")) {
    return false;
  }
  return existsSync(linkedinBinaryPath(dataDir));
}

/** Fast local check indicating a non-empty browser profile directory exists (does not prove session validity). */
export function hasLocalLinkedInProfile(dataDir: string = DATA_DIR): boolean {
  const dir = linkedinProfileDir(dataDir);
  if (!existsSync(dir)) return false;
  try {
    return readdirSync(dir).some((entry) => !entry.startsWith("."));
  } catch {
    return false;
  }
}

/** True only when the CRM row records a verified connected LinkedIn session and the managed binary is ready. */
export function isManagedLinkedInRowConnected(
  row: { status: string; provider?: string; meta?: string } | null | undefined,
  dataDir: string = DATA_DIR,
): boolean {
  if (!row || row.status !== "connected") return false;
  let meta: Record<string, unknown> = {};
  if (typeof row.meta === "string" && row.meta.trim()) {
    try {
      const parsed: unknown = JSON.parse(row.meta);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        meta = parsed as Record<string, unknown>;
      }
    } catch {
      meta = {};
    }
  }
  const hasVerifiedStamp = typeof meta.verifiedAt === "string" && meta.verifiedAt.length > 0;
  if (!hasVerifiedStamp && !hasLocalLinkedInProfile(dataDir)) {
    return false;
  }
  return true;
}

function summarizeOutput(stdout: string, stderr: string, fallback: string): string {
  const lines = `${stdout}\n${stderr}`
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^traceback|^file "|^\s*at /iu.test(line));
  const raw = lines[lines.length - 1] ?? fallback;
  let picked = raw;
  if (raw.startsWith("{") && raw.endsWith("}")) {
    try {
      const parsed = JSON.parse(raw) as { message?: unknown; error?: unknown };
      if (typeof parsed.message === "string" && parsed.message.trim()) picked = parsed.message.trim();
      else if (typeof parsed.error === "string" && parsed.error.trim()) picked = parsed.error.trim();
    } catch {
      // Keep raw line if not valid JSON.
    }
  }
  return picked.replaceAll("mcp-server-linkedin", "LinkedIn Connector").slice(0, 360);
}

/** Runs `mcp-server-linkedin --user-data-dir <dir> --status` to check whether a real session is valid. */
export function verifyLinkedInSession(
  dataDir: string = DATA_DIR,
  timeoutMs: number = STATUS_TIMEOUT_MS,
): Promise<LinkedInSessionCheck> {
  const bin = linkedinBinaryPath(dataDir);
  if (!existsSync(bin)) {
    return Promise.resolve({
      ok: false,
      reason: "LinkedIn Connector is not installed yet. Enable it in Settings → Engines & Layers first.",
    });
  }
  const profileDir = linkedinProfileDir(dataDir);
  // Do not pre-create profileDir: mcp-server-linkedin claims an absent/empty dedicated auth root itself.
  return new Promise((resolve) => {
    execFile(
      bin,
      ["--user-data-dir", profileDir, "--status"],
      {
        env: linkedinSpawnEnv(),
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const out = typeof stdout === "string" ? stdout : "";
        const err = typeof stderr === "string" ? stderr : "";
        if (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ENOENT") {
            resolve({ ok: false, reason: "LinkedIn Connector is not installed yet." });
            return;
          }
          if ((error as { killed?: boolean }).killed) {
            resolve({ ok: false, reason: "LinkedIn session check timed out. Try again or sign in once more." });
            return;
          }
          resolve(classifyLinkedInStatusOutput(false, out, err));
          return;
        }
        resolve(classifyLinkedInStatusOutput(true, out, err));
      },
    );
  });
}

function runLinkedInLogout(dataDir: string): Promise<void> {
  const bin = linkedinBinaryPath(dataDir);
  if (!existsSync(bin)) return Promise.resolve();
  return new Promise((resolve) => {
    execFile(
      bin,
      ["--user-data-dir", linkedinProfileDir(dataDir), "--logout"],
      {
        env: linkedinSpawnEnv(),
        timeout: LOGOUT_TIMEOUT_MS,
        maxBuffer: 256 * 1024,
        windowsHide: true,
      },
      () => resolve(),
    );
  });
}

let activeLogin: { dataDir: string; child: ChildProcess } | null = null;

function stopActiveLogin(): Promise<void> {
  if (!activeLogin) return Promise.resolve();
  const child = activeLogin.child;
  activeLogin = null;
  return killCliTree(child).then(() => undefined, () => undefined);
}

/** Creates the live async session handler for CRM LinkedIn routes. */
export function createLiveLinkedInSessionDeps(dataDir: string = DATA_DIR): LinkedInSessionDeps {
  return {
    isBinaryInstalled: () => isManagedLinkedInInstalled(dataDir),
    hasLocalProfile: () => hasLocalLinkedInProfile(dataDir),

    async test(repository: ConnectionRepository): Promise<ConnectResult> {
      if (!isManagedLinkedInInstalled(dataDir)) {
        upsertConnection(repository, "linkedin", {
          status: "disconnected",
          meta: { lastError: "LinkedIn Connector is not installed yet." },
        });
        return {
          ok: false,
          status: "disconnected",
          needs: "linkedin-mcp",
          reason: "LinkedIn Connector is not installed yet. Enable it in Settings → Engines & Layers first.",
        };
      }
      const check = await verifyLinkedInSession(dataDir);
      const nowIso = new Date().toISOString();
      if (check.ok) {
        upsertConnection(repository, "linkedin", {
          provider: "linkedin-connector",
          account: repository.get("linkedin")?.account || "Local browser session",
          status: "connected",
          meta: { connectedAt: nowIso, verifiedAt: nowIso },
        });
        return { ok: true, status: "connected", needs: null, reason: check.reason };
      }
      upsertConnection(repository, "linkedin", {
        status: "disconnected",
        meta: { lastError: check.reason, checkedAt: nowIso },
      });
      return { ok: false, status: "disconnected", needs: null, reason: check.reason };
    },

    async connect(repository: ConnectionRepository): Promise<ConnectResult> {
      if (!isManagedLinkedInInstalled(dataDir)) {
        upsertConnection(repository, "linkedin", {
          status: "disconnected",
          meta: { lastError: "LinkedIn Connector is not installed yet." },
        });
        return {
          ok: false,
          status: "disconnected",
          needs: "linkedin-mcp",
          reason: "LinkedIn Connector is not installed yet. Enable it in Settings → Engines & Layers first.",
        };
      }

      if (hasLocalLinkedInProfile(dataDir)) {
        const existing = await verifyLinkedInSession(dataDir);
        if (existing.ok) {
          const nowIso = new Date().toISOString();
          upsertConnection(repository, "linkedin", {
            provider: "linkedin-connector",
            account: repository.get("linkedin")?.account || "Local browser session",
            status: "connected",
            meta: { connectedAt: nowIso, verifiedAt: nowIso },
          });
          return { ok: true, status: "connected", needs: null, reason: "LinkedIn session verified and connected." };
        }
      }

      if (activeLogin && activeLogin.dataDir === dataDir && activeLogin.child.exitCode === null && !activeLogin.child.killed) {
        return {
          ok: false,
          status: "disconnected",
          needs: null,
          pending: true,
          reason: "A LinkedIn sign-in window is already open. Finish signing in there, and ORIN will verify automatically.",
        };
      }

      const bin = linkedinBinaryPath(dataDir);
      const profileDir = linkedinProfileDir(dataDir);
      // Do not pre-create profileDir: mcp-server-linkedin claims an absent/empty dedicated auth root itself.

      let earlyError = "";
      let earlyExited = false;
      let earlyCode: number | null = null;
      const child = spawn(
        bin,
        ["--user-data-dir", profileDir, "--login", "--login-timeout", String(LOGIN_TIMEOUT_SECONDS)],
        {
          env: linkedinSpawnEnv(),
          stdio: ["ignore", "pipe", "pipe"],
          shell: false,
          windowsHide: true,
        },
      );
      activeLogin = { dataDir, child };

      let stderrBuf = "";
      let stdoutBuf = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        if (stdoutBuf.length < 4096) stdoutBuf += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderrBuf.length < 4096) stderrBuf += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        earlyExited = true;
        earlyError = err.message;
        if (activeLogin?.child === child) activeLogin = null;
      });
      child.on("exit", (code) => {
        earlyExited = true;
        earlyCode = code;
        if (activeLogin?.child === child) activeLogin = null;
        if (code === 0) {
          void verifyLinkedInSession(dataDir).then((check) => {
            const nowIso = new Date().toISOString();
            if (check.ok) {
              upsertConnection(repository, "linkedin", {
                provider: "linkedin-connector",
                account: "Local browser session",
                status: "connected",
                meta: { connectedAt: nowIso, verifiedAt: nowIso },
              });
            } else {
              upsertConnection(repository, "linkedin", {
                status: "disconnected",
                meta: { lastError: check.reason, checkedAt: nowIso },
              });
            }
          });
        } else {
          const reason = summarizeOutput(stdoutBuf, stderrBuf, "LinkedIn sign-in closed before completing.");
          upsertConnection(repository, "linkedin", {
            status: "disconnected",
            meta: { lastError: reason, checkedAt: new Date().toISOString() },
          });
        }
      });

      await new Promise((resolve) => setTimeout(resolve, LOGIN_EARLY_EXIT_CHECK_MS));

      if (earlyExited) {
        if (earlyCode === 0) {
          const check = await verifyLinkedInSession(dataDir);
          if (check.ok) {
            const nowIso = new Date().toISOString();
            upsertConnection(repository, "linkedin", {
              provider: "linkedin-connector",
              account: "Local browser session",
              status: "connected",
              meta: { connectedAt: nowIso, verifiedAt: nowIso },
            });
            return { ok: true, status: "connected", needs: null, reason: "LinkedIn connected." };
          }
          return { ok: false, status: "disconnected", needs: null, reason: check.reason };
        }
        const reason = earlyError
          ? `Could not launch LinkedIn sign-in: ${earlyError}`
          : summarizeOutput(stdoutBuf, stderrBuf, "Could not launch LinkedIn sign-in browser.");
        upsertConnection(repository, "linkedin", {
          status: "disconnected",
          meta: { lastError: reason },
        });
        return { ok: false, status: "disconnected", needs: null, reason };
      }

      upsertConnection(repository, "linkedin", {
        provider: "linkedin-connector",
        status: "disconnected",
        meta: { signInPending: true, startedAt: new Date().toISOString() },
      });
      return {
        ok: false,
        status: "disconnected",
        needs: null,
        pending: true,
        reason: "A LinkedIn sign-in browser window is opening. Sign in there — ORIN will verify your session automatically once you finish.",
      };
    },

    async disconnect(repository: ConnectionRepository): Promise<ConnectResult> {
      await stopActiveLogin();
      await runLinkedInLogout(dataDir);
      upsertConnection(repository, "linkedin", {
        status: "disconnected",
        account: "",
        meta: { disconnectedAt: new Date().toISOString() },
      });
      return {
        ok: true,
        status: "disconnected",
        needs: isManagedLinkedInInstalled(dataDir) ? null : "linkedin-mcp",
        reason: "LinkedIn disconnected.",
      };
    },
  };
}
