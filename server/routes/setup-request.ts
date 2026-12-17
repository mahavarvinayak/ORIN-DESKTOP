// Handles POST and DELETE /api/bots/:id/setup-request for the "Pick a starting
// point" card (src/components/SetupOffer.tsx) shown under a new blank bot's
// greeting, plus the "ready to be set up" composer chip when the user chooses
// to describe their goal in their own words.
import { setupRequestLine } from "../initial-greeting.ts";
import type { Message, Store } from "../store.ts";
import { PASS, type RouteHandler } from "./pass.ts";

const SETUP_REQUEST_PATH = /^\/api\/bots\/([\w-]+)\/setup-request$/u;
const MAX_TEXT_CHARS = 4_000;

export type SetupRequestStore = Pick<
  Store,
  "bot" | "taskByThread" | "activePath" | "appendMessage" | "patchMessage" | "patchTask"
>;

export interface SetupRequestDeps {
  readonly store: SetupRequestStore;
  readonly startTurn: (botId: string, text: string, opts?: { threadId?: string }) => Promise<Message>;
  readonly threadBusy: (botId: string, threadId: string) => boolean;
  readonly language?: () => string;
  readonly now?: () => number;
}

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function dismissSetupOffers(store: SetupRequestStore, threadId: string): void {
  for (const msg of store.activePath(threadId)) {
    if (msg.setupOffer === true) {
      store.patchMessage(threadId, msg.id, { setupOffer: undefined });
    }
  }
}

function clearPendingSetupRequest(store: SetupRequestStore, botId: string, threadId: string): void {
  if (store.taskByThread(botId, threadId)?.setupRequest) {
    store.patchTask(botId, threadId, { setupRequest: undefined });
  }
}

export function createSetupRequestRoutes(deps: SetupRequestDeps): RouteHandler {
  const { store, startTurn, threadBusy } = deps;
  const language = deps.language ?? (() => "en");
  const now = deps.now ?? Date.now;

  return async ({ req, res, path, method, auth, json, readBody }) => {
    const match = SETUP_REQUEST_PATH.exec(path);
    if (!match || (method !== "POST" && method !== "DELETE")) return PASS;

    const botId = match[1]!;
    const bot = store.bot(botId);
    if (!bot) {
      return json(res, 404, { error: "Bot not found." });
    }

    const raw = await readBody(req).catch(() => null);
    const body = asObject(raw);
    const requestedThreadId = typeof body.threadId === "string" ? body.threadId.trim() : "";
    const threadId = requestedThreadId || bot.threadId;
    const task = store.taskByThread(bot.id, threadId);
    if (threadId !== bot.threadId && !task) {
      return json(res, 404, { error: "Chat thread not found for this bot." });
    }

    if (method === "DELETE") {
      clearPendingSetupRequest(store, bot.id, threadId);
      dismissSetupOffers(store, threadId);
      return json(res, 200, { ok: true });
    }

    if (body.text !== undefined && typeof body.text !== "string") {
      return json(res, 400, { error: "text must be a string." });
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (text.length > MAX_TEXT_CHARS) {
      return json(res, 400, { error: `text exceeds ${MAX_TEXT_CHARS} characters.` });
    }

    if (threadBusy(bot.id, threadId)) {
      return json(res, 409, { error: "This bot is already replying in this chat." });
    }

    // Choice clicked: send the chosen starting point as the first turn and mark
    // the user message as the setup card's settled answer.
    if (text) {
      try {
        const created = await startTurn(bot.id, text, { threadId });
        const message = store.patchMessage(threadId, created.id, { setupRequest: true }) ?? created;
        clearPendingSetupRequest(store, bot.id, threadId);
        return json(res, 200, { ok: true, message });
      } catch (err) {
        const typed = err as { status?: unknown; body?: unknown; message?: unknown } | null;
        const status =
          typeof typed?.status === "number" && typed.status >= 400 && typed.status < 600
            ? typed.status
            : 500;
        const payload =
          typed?.body && typeof typed.body === "object" && !Array.isArray(typed.body)
            ? typed.body
            : { error: err instanceof Error ? err.message : "Could not start bot setup." };
        return json(res, status, payload);
      }
    }

    // "Other" clicked: mark the thread as waiting for the user's own words and
    // append the localized bot prompt line once.
    if (task?.setupRequest) {
      dismissSetupOffers(store, threadId);
      return json(res, 200, { ok: true, setupRequest: task.setupRequest });
    }
    const by = auth.kind === "session" ? auth.session.id : undefined;
    const setupRequest = { at: now(), ...(by ? { by } : {}) };
    if (task) {
      store.patchTask(bot.id, threadId, { setupRequest });
    }
    dismissSetupOffers(store, threadId);
    const message = store.appendMessage(threadId, {
      role: "bot",
      kind: "text",
      text: setupRequestLine(language()),
      setupRequest: true,
    });
    return json(res, 200, { ok: true, setupRequest, message });
  };
}
