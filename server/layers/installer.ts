// The machine boundary for layer provisioning: process supervision, verified
// downloads and the uv/python/venv steps. Every function takes its runner or
// downloader from the caller, so tests never spawn a process or touch the
// network; spawnRunner and createFetchDownloader are the production wiring.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import { writeFileAtomic } from "../atomic.ts";

export interface ProcessOutcome {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  signal: NodeJS.Signals | null;
}

export interface ProcessRunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export interface ProcessRunner {
  run(command: string, args: readonly string[], options?: ProcessRunOptions): Promise<ProcessOutcome>;
}

/** The part of a child process supervision needs; spawnRunner adapts the real one. */
export interface ChildHandle {
  readonly pid: number | undefined;
  kill(signal?: NodeJS.Signals): boolean;
  onClose(listener: (code: number | null, signal: NodeJS.Signals | null) => void): void;
  onError(listener: (error: Error) => void): void;
  onStdout(listener: (chunk: string) => void): void;
  onStderr(listener: (chunk: string) => void): void;
}

export interface SuperviseOptions {
  timeoutMs: number;
  killTree: (child: ChildHandle) => void;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

/** Collects both streams and resolves once the child closes, or kills its tree when the timeout fires. */
export function superviseChild(child: ChildHandle, options: SuperviseOptions): Promise<ProcessOutcome> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve({
        code: code ?? (timedOut ? -1 : 1),
        stdout,
        stderr,
        timedOut,
        signal,
      });
    };

    child.onStdout((chunk) => {
      stdout += chunk;
    });
    child.onStderr((chunk) => {
      stderr += chunk;
    });
    child.onError((error) => {
      stderr += error.message;
      finish(null, null);
    });
    child.onClose(finish);

    timer = setTimeout(() => {
      timedOut = true;
      options.killTree(child);
    }, options.timeoutMs);
  });
}

export interface SpawnRunnerOptions {
  timeoutMs?: number;
  killTree?: (child: ChildHandle) => void;
}

export function spawnRunner(options: SpawnRunnerOptions = {}): ProcessRunner {
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const killTree = options.killTree ?? killProcessTree;
  return {
    run: (command, args, runOptions = {}) => {
      const child = spawn(command, [...args], {
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
        ...(runOptions.cwd === undefined ? {} : { cwd: runOptions.cwd }),
        ...(runOptions.env === undefined ? {} : { env: runOptions.env }),
      });
      return superviseChild(handleFor(child), {
        timeoutMs: runOptions.timeoutMs ?? defaultTimeoutMs,
        killTree,
      });
    },
  };
}

function handleFor(child: ChildProcess): ChildHandle {
  return {
    pid: child.pid,
    kill: (signal) => child.kill(signal),
    onClose: (listener) => {
      child.on("close", listener);
    },
    onError: (listener) => {
      child.on("error", listener);
    },
    onStdout: (listener) => {
      child.stdout?.on("data", (chunk: Buffer) => listener(chunk.toString("utf8")));
    },
    onStderr: (listener) => {
      child.stderr?.on("data", (chunk: Buffer) => listener(chunk.toString("utf8")));
    },
  };
}

/**
 * A timed-out install must not leave grandchildren behind: on Windows taskkill
 * walks the tree, elsewhere the child leads its own process group and a
 * negative pid signals the whole group.
 */
export function killProcessTree(child: ChildHandle): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
      shell: false,
      windowsHide: true,
      stdio: "ignore",
    });
    killer.on("error", () => undefined);
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export interface Downloader {
  download(url: string): Promise<Uint8Array>;
}

export interface HttpResponseLike {
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchLike = (url: string) => Promise<HttpResponseLike>;

/** Rejects when `work` takes longer than `ms`. The work itself is not cancelled (FetchLike takes no signal). */
export function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
    timer.unref?.();
  });
  return Promise.race([work, deadline]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** Wraps any fetch-shaped function; the caller decides which one production uses. Each attempt is bounded. */
export function createFetchDownloader(fetchImpl: FetchLike, options: { timeoutMs?: number; attempts?: number } = {}): Downloader {
  const timeoutMs = options.timeoutMs ?? 300_000;
  const attempts = Math.max(1, options.attempts ?? 2);
  return {
    download: async (url) => {
      let lastError: unknown;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
          return await withDeadline(
            (async () => {
              const response = await fetchImpl(url);
              if (!response.ok) throw new Error(`download failed: HTTP ${response.status} for ${url}`);
              return new Uint8Array(await response.arrayBuffer());
            })(),
            timeoutMs,
            `download ${url}`,
          );
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError instanceof Error ? lastError : new Error(`download failed for ${url}`);
    },
  };
}

export type InstallFailureReason = "size-mismatch" | "checksum-mismatch";

export interface InstallSuccess {
  ok: true;
  path: string;
  size: number;
  skipped: boolean;
}

export interface InstallFailure {
  ok: false;
  path: string;
  reason: InstallFailureReason;
  detail: string;
}

export type InstallResult = InstallSuccess | InstallFailure;

export interface InstallBinaryOptions {
  mode?: number;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** An ordered list of mirrors for one artifact; the first entry is the canonical source. */
export type DownloadUrls = string | readonly string[];

function orderedUrls(urls: DownloadUrls): readonly string[] {
  return typeof urls === "string" ? [urls] : urls;
}

export interface VerifiedDownload {
  bytes: Uint8Array;
  /** The URL whose bytes passed verification. */
  url: string;
}

export type VerifiedDownloadResult =
  | { ok: true; download: VerifiedDownload }
  | { ok: false; reason: InstallFailureReason; detail: string };

/**
 * Tries each URL in order and returns the first download that matches the
 * expected size and digest. A mirror's bytes are never trusted on its say-so:
 * a mismatch is discarded and the next URL is tried. When every URL failed to
 * download, the last download error is thrown; when at least one returned
 * bytes, the last verification failure is returned.
 */
export async function downloadVerified(
  downloader: Downloader,
  urls: DownloadUrls,
  expectedSha256: string,
  expectedSize: number,
): Promise<VerifiedDownloadResult> {
  const candidates = orderedUrls(urls);
  if (candidates.length === 0) throw new Error("no download URL was given");
  const expectedDigest = expectedSha256.toLowerCase();
  let verification: { reason: InstallFailureReason; detail: string } | undefined;
  let lastError: unknown;

  for (const url of candidates) {
    let bytes: Uint8Array;
    try {
      bytes = await downloader.download(url);
    } catch (error) {
      lastError = error;
      continue;
    }
    if (bytes.byteLength !== expectedSize) {
      verification = {
        reason: "size-mismatch",
        detail: `${url}: expected ${expectedSize} bytes, downloaded ${bytes.byteLength}`,
      };
      continue;
    }
    const digest = sha256Hex(bytes);
    if (digest !== expectedDigest) {
      verification = {
        reason: "checksum-mismatch",
        detail: `${url}: expected sha256 ${expectedDigest}, downloaded ${digest}`,
      };
      continue;
    }
    return { ok: true, download: { bytes, url } };
  }

  if (verification !== undefined) return { ok: false, ...verification };
  throw lastError instanceof Error ? lastError : new Error(`download failed for ${candidates.join(", ")}`);
}

/**
 * Downloads into memory, verifies size and digest before touching the disk,
 * then writes atomically. An existing file that already matches is left alone.
 * Each URL is tried in order until one verifies.
 */
export async function installBinary(
  downloader: Downloader,
  urls: DownloadUrls,
  dest: string,
  expectedSha256: string,
  expectedSize: number,
  options: InstallBinaryOptions = {},
): Promise<InstallResult> {
  const mode = options.mode ?? 0o755;
  const expectedDigest = expectedSha256.toLowerCase();

  const existing = readExisting(dest);
  if (existing !== undefined && existing.byteLength === expectedSize && sha256Hex(existing) === expectedDigest) {
    return { ok: true, path: dest, size: existing.byteLength, skipped: true };
  }

  const verified = await downloadVerified(downloader, urls, expectedSha256, expectedSize);
  if (!verified.ok) {
    return { ok: false, path: dest, reason: verified.reason, detail: verified.detail };
  }
  const bytes = verified.download.bytes;

  mkdirSync(dirname(dest), { recursive: true });
  writeFileAtomic(dest, bytes, { mode });
  chmodSync(dest, mode);
  return { ok: true, path: dest, size: bytes.byteLength, skipped: false };
}

function readExisting(path: string): Uint8Array | undefined {
  try {
    return readFileSync(path);
  } catch {
    return undefined;
  }
}

/** The pinned uv executable: a binary install that must end up executable. */
export function installUv(
  downloader: Downloader,
  urls: DownloadUrls,
  dest: string,
  expectedSha256: string,
  expectedSize: number,
): Promise<InstallResult> {
  return installBinary(downloader, urls, dest, expectedSha256, expectedSize, { mode: 0o755 });
}

export function ensurePython(runner: ProcessRunner, version: string, uvBin = "uv"): Promise<ProcessOutcome> {
  return runner.run(uvBin, ["python", "install", version]);
}

export function ensureVenv(
  runner: ProcessRunner,
  uvBin: string,
  venvPath: string,
  pythonVersion: string,
): Promise<ProcessOutcome> {
  return runner.run(uvBin, ["venv", "--python", pythonVersion, venvPath]);
}

export function installPythonPackages(
  runner: ProcessRunner,
  uvBin: string,
  venvPath: string,
  specs: readonly string[],
): Promise<ProcessOutcome> {
  if (specs.length === 0) {
    return Promise.resolve({ code: 0, stdout: "", stderr: "", timedOut: false, signal: null });
  }
  return runner.run(uvBin, ["pip", "install", "--python", venvPath, ...specs]);
}
