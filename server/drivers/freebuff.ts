// Freebuff, a coding agent CLI. It follows the project conventions itself: AGENTS.md/CLAUDE.md are its standing
// instructions, and `.agents/mcp.json` declares the MCP servers it loads, so this driver hands it the project folder
// and streams what it prints instead of re-reading or re-mounting those files. One process per turn; nothing is kept.
import { z } from "zod";

import type {
  ModelCatalog,
  ProviderDriver,
  ProviderInstance,
  ProviderSnapshot,
  RequestOutcome,
  RuntimeEvent,
  RuntimeEventListener,
  SendTurnInput,
  TurnStartResult,
} from "../contracts.ts";
import { newEventId, newId } from "../contracts.ts";
import { stripControlPlaneEnv } from "../config.ts";
import { augmentedPath } from "../env-path.ts";
import { describeSpawnFailure, execCli, killCliTree, spawnCli } from "../procs.ts";
import { redactSecretsInText } from "../redact.ts";

const DRIVER_KIND = "freebuff";
const VERSION_TIMEOUT_MS = 15_000;
const MAX_STDERR_CHARS = 4_000;

const DEFAULT_MODELS: ModelCatalog = {
  default: "freebuff",
  options: [{ id: "freebuff", label: "Freebuff" }],
};

const configSchema = z.object({
  cli: z.string().trim().min(1).default("freebuff"),
  model: z.string().trim().min(1).optional(),
});
export type FreebuffConfig = z.output<typeof configSchema>;

export interface FreebuffDetection {
  found: boolean;
  version?: string;
  reason?: string;
  missing?: true;
}

/** The version token in `freebuff --version` output, or null when it printed none. */
export function freebuffVersion(output: string): string | null {
  const match = /(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/.exec(output);
  return match ? match[1] : null;
}

/** Splits one stream chunk into complete lines, holding the unfinished tail for the next chunk. */
export function splitFreebuffLines(buffer: string, chunk: string): { lines: string[]; rest: string } {
  const parts = (buffer + chunk).split("\n");
  const rest = parts.pop() ?? "";
  return { lines: parts.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line)), rest };
}

/** `detect()`: is the configured Freebuff binary runnable here, and what version does it report? */
export function detectFreebuff(cli: string, env: NodeJS.ProcessEnv): Promise<FreebuffDetection> {
  return new Promise((resolve) => {
    execCli(cli, ["--version"], { env, timeout: VERSION_TIMEOUT_MS }, (error, stdout) => {
      if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          resolve({ found: false, missing: true, reason: "Freebuff isn't installed on this computer. Install it, or set the path to its CLI in Settings." });
        } else if (code === "EACCES" || code === "EPERM") {
          resolve({ found: false, reason: "Freebuff isn't executable. Check the file permissions of its CLI, or set another path in Settings." });
        } else {
          resolve({ found: false, reason: `Freebuff did not report its version: ${error.message}` });
        }
        return;
      }
      const version = freebuffVersion(stdout);
      resolve({ found: true, ...(version ? { version } : {}) });
    });
  });
}

/** `status()`: the instance snapshot from that detection. */
export async function freebuffStatus(cli: string, env: NodeJS.ProcessEnv): Promise<ProviderSnapshot> {
  const detected = await detectFreebuff(cli, env);
  if (!detected.found) {
    return {
      state: "unavailable",
      authenticated: false,
      reason: detected.reason ?? "Freebuff isn't available on this computer.",
      ...(detected.missing ? { missing: true as const } : {}),
    };
  }
  return { state: "available", version: detected.version ?? null };
}

function catalogFor(model: string | undefined): ModelCatalog {
  if (!model || DEFAULT_MODELS.options.some((option) => option.id === model)) {
    return model ? { default: model, options: DEFAULT_MODELS.options } : DEFAULT_MODELS;
  }
  return { default: model, options: [{ id: model, label: model, custom: true }, ...DEFAULT_MODELS.options] };
}

/** `run()`'s argv: the run subcommand, in the project folder the process is spawned in. */
export function freebuffArgs(model: string | undefined): string[] {
  return ["run", ...(model ? ["--model", model] : [])];
}

interface ActiveTurn {
  turnId: string;
  child?: ReturnType<typeof spawnCli>;
  cancelled: boolean;
  settled: boolean;
}

export const FreebuffDriver: ProviderDriver<FreebuffConfig> = {
  driverKind: DRIVER_KIND,
  metadata: { displayName: "Freebuff", supportsMultipleInstances: true, access: "subscription" },
  models: DEFAULT_MODELS,
  decodeConfig: (raw) => configSchema.parse(raw ?? {}),
  defaultConfig: () => configSchema.parse({}),
  async create(input): Promise<ProviderInstance> {
    const { instanceId, config } = input;
    const listeners = new Set<RuntimeEventListener>();
    const active = new Map<string, ActiveTurn>();
    const models = catalogFor(config.model);

    const emit = (event: Record<string, unknown> & { type: RuntimeEvent["type"]; threadId: string }) => {
      const full = {
        eventId: newEventId(),
        provider: DRIVER_KIND,
        providerInstanceId: instanceId,
        createdAt: new Date().toISOString(),
        ...event,
      } as RuntimeEvent;
      for (const listener of listeners) listener(full);
    };

    const childEnv = (): NodeJS.ProcessEnv => {
      const env: Record<string, string | undefined> = { ...process.env, ...input.environment, PATH: augmentedPath() };
      stripControlPlaneEnv(env);
      return env;
    };

    const settle = (
      threadId: string,
      turn: ActiveTurn,
      outcome: { ok: boolean; stopReason?: string; error?: string; setup?: boolean },
    ) => {
      if (turn.settled) return;
      turn.settled = true;
      if (active.get(threadId) === turn) active.delete(threadId);
      if (outcome.error) {
        emit({
          type: "runtime.error",
          threadId,
          turnId: turn.turnId,
          message: redactSecretsInText(outcome.error),
          ...(outcome.setup ? { setup: true } : {}),
        });
      }
      emit({
        type: "turn.completed",
        threadId,
        turnId: turn.turnId,
        ok: outcome.ok,
        ...(outcome.stopReason ? { stopReason: outcome.stopReason } : {}),
      });
    };

    const run = (turn: SendTurnInput, activeTurn: ActiveTurn): void => {
      const threadId = turn.threadId;
      const cwd = turn.cwd ?? process.cwd();
      let child: ReturnType<typeof spawnCli>;
      try {
        child = spawnCli(config.cli, freebuffArgs(turn.model ?? config.model), {
          cwd,
          env: childEnv(),
          stdio: ["pipe", "pipe", "pipe"],
        }, "bot");
      } catch (error) {
        settle(threadId, activeTurn, {
          ok: false,
          stopReason: "error",
          error: `Freebuff could not start: ${error instanceof Error ? error.message : String(error)}`,
        });
        return;
      }
      activeTurn.child = child;

      let outRest = "";
      let errRest = "";
      let stderrText = "";
      const noteStderr = (line: string) => {
        if (!line) return;
        const next = stderrText ? `${stderrText}\n${line}` : line;
        stderrText = next.length > MAX_STDERR_CHARS ? next.slice(next.length - MAX_STDERR_CHARS) : next;
      };
      const flushOut = () => {
        if (!outRest) return;
        emit({ type: "content.delta", threadId, turnId: activeTurn.turnId, streamKind: "assistant_text", delta: `${outRest}\n` });
        outRest = "";
      };

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        const split = splitFreebuffLines(outRest, chunk);
        outRest = split.rest;
        for (const line of split.lines) {
          if (!line) continue;
          emit({ type: "content.delta", threadId, turnId: activeTurn.turnId, streamKind: "assistant_text", delta: `${line}\n` });
        }
      });
      child.stderr.on("data", (chunk: string) => {
        const split = splitFreebuffLines(errRest, chunk);
        errRest = split.rest;
        for (const line of split.lines) noteStderr(line);
      });

      child.once("error", (error) => {
        const failure = describeSpawnFailure(error as NodeJS.ErrnoException, config.cli, cwd);
        settle(threadId, activeTurn, { ok: false, stopReason: "error", error: failure.message, setup: failure.setup });
      });
      child.once("close", (code, signal) => {
        flushOut();
        noteStderr(errRest);
        if (activeTurn.cancelled) {
          settle(threadId, activeTurn, { ok: false, stopReason: "interrupted" });
          return;
        }
        if (code === 0) {
          if (stderrText) {
            emit({ type: "runtime.notice", threadId, turnId: activeTurn.turnId, message: redactSecretsInText(stderrText) });
          }
          settle(threadId, activeTurn, { ok: true });
          return;
        }
        const reason = stderrText
          || `Freebuff exited with ${signal ? `signal ${signal}` : `code ${code ?? "unknown"}`}.`;
        settle(threadId, activeTurn, { ok: false, stopReason: signal ? "interrupted" : "error", error: reason });
      });

      if (child.stdin.writable) {
        const prompt = turn.system ? `${turn.system}\n\n${turn.text}` : turn.text;
        child.stdin.write(prompt, () => {});
        child.stdin.end();
      }
    };

    const adapter: ProviderInstance["adapter"] = {
      provider: DRIVER_KIND,
      capabilities: { sessionModelSwitch: "unsupported" },
      async sendTurn(turn): Promise<TurnStartResult> {
        if (active.has(turn.threadId)) throw new Error("Freebuff is still working on this thread.");
        const turnId = newId();
        const activeTurn: ActiveTurn = { turnId, cancelled: false, settled: false };
        active.set(turn.threadId, activeTurn);
        emit({ type: "turn.started", threadId: turn.threadId, turnId });
        run(turn, activeTurn);
        return { turnId };
      },
      async interruptTurn(threadId) {
        const turn = active.get(threadId);
        if (!turn || turn.settled) return;
        turn.cancelled = true;
        if (turn.child) await killCliTree(turn.child);
        settle(threadId, turn, { ok: false, stopReason: "interrupted" });
      },
      async respondToRequest(): Promise<RequestOutcome> {
        return "unavailable";
      },
      hasSession: () => false,
      async stopAll() {
        await Promise.all([...active.entries()].map(async ([threadId, turn]) => {
          turn.cancelled = true;
          if (turn.child) await killCliTree(turn.child);
          settle(threadId, turn, { ok: false, stopReason: "interrupted" });
        }));
      },
      onEvent(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };

    return {
      instanceId,
      driverKind: DRIVER_KIND,
      displayName: input.displayName,
      enabled: input.enabled,
      models,
      adapter,
      async snapshot(): Promise<ProviderSnapshot> {
        return freebuffStatus(config.cli, childEnv());
      },
      async dispose() {
        await adapter.stopAll();
        active.clear();
        listeners.clear();
      },
    };
  },
};
