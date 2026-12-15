// The LinkedIn send host: the bridge from one CRM outbox row to the LinkedIn
// MCP server, behind the bot's outbound approval.
//
// The host resolves the server's send tool, asks the approval source, and only
// then calls the tool. An answer it cannot read is thrown, so the outbox records
// UNKNOWN rather than guessing whether the message went out.

import type { SendRequest, Sender, SenderReply } from "./send.ts";
import type { LinkedInApproval } from "./senders.ts";

/** One tool the LinkedIn MCP server exposes. */
export interface LinkedInMcpTool {
  readonly name: string;
  readonly description?: string;
}

/** One block of an MCP tool answer; only text carries a message. */
export interface LinkedInMcpContent {
  readonly type?: string;
  readonly text?: string;
}

/** An MCP tool answer, kept structural so a test can fake it. */
export interface LinkedInMcpAnswer {
  readonly content?: readonly LinkedInMcpContent[];
  readonly structuredContent?: unknown;
  readonly isError?: boolean;
}

/** The MCP host the send reaches: the LinkedIn server's tools and their calls. */
export interface LinkedInMcpHost {
  tools(): Promise<readonly LinkedInMcpTool[]>;
  call(name: string, args: Readonly<Record<string, string>>): Promise<LinkedInMcpAnswer>;
}

/** The recipient and text one CRM message becomes on LinkedIn. */
export interface LinkedInMessage {
  readonly recipient: string;
  readonly text: string;
}

export interface LinkedInHostDeps {
  readonly mcp: LinkedInMcpHost;
  /** The outbound approval in force at dispatch; only "allow" sends. */
  readonly approval: (request: SendRequest) => LinkedInApproval | Promise<LinkedInApproval>;
  /** The message to send, or null when the CRM person has no LinkedIn address. */
  readonly message: (request: SendRequest) => LinkedInMessage | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalized(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/gu, "");
}

/**
 * The LinkedIn server's send-message tool, or null when it has none.
 *
 * An exact send-message name wins; otherwise the one tool whose name mentions
 * both sending and a message is taken. Two such tools are ambiguous: the host
 * refuses rather than pick one that may send something else.
 */
export function resolveSendTool(tools: readonly LinkedInMcpTool[]): string | null {
  const named = tools.map((tool) => ({ name: tool.name, key: normalized(tool.name) }));
  const exact = named.find((tool) => tool.key === "sendmessage");
  if (exact !== undefined) return exact.name;
  const candidates = named.filter((tool) => tool.key.includes("send") && tool.key.includes("message"));
  return candidates.length === 1 ? candidates[0]!.name : null;
}

const PROVIDER_ID_KEYS = ["messageId", "message_id", "threadId", "thread_id", "responseId", "response_id", "id"] as const;

/** The provider's message id anywhere in an answer, or null when it carries none. */
function providerId(value: unknown): string | null {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text.startsWith("{") && !text.startsWith("[")) return null;
    try {
      return providerId(JSON.parse(text));
    } catch {
      return null;
    }
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const id = providerId(item);
      if (id !== null) return id;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  for (const key of PROVIDER_ID_KEYS) {
    const found = value[key];
    if (typeof found === "string" && found.trim() !== "") return found;
  }
  for (const nested of Object.values(value)) {
    const id = providerId(nested);
    if (id !== null) return id;
  }
  return null;
}

function answerText(answer: LinkedInMcpAnswer): string {
  return (answer.content ?? [])
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .filter((text) => text !== "")
    .join("\n")
    .trim();
}

/** What an answer says went wrong, when it says anything. */
function answerDetail(answer: LinkedInMcpAnswer): string | null {
  const structured = answer.structuredContent;
  if (isRecord(structured)) {
    for (const key of ["error", "message", "detail"] as const) {
      const value = structured[key];
      if (typeof value === "string" && value.trim() !== "") return value.trim();
    }
  }
  const text = answerText(answer);
  return text === "" ? null : text;
}

function replyFor(answer: LinkedInMcpAnswer): SenderReply {
  if (answer.isError === true) {
    return { outcome: "rejected", error: answerDetail(answer) ?? "The LinkedIn MCP server refused the message." };
  }
  const structured = answer.structuredContent;
  if (isRecord(structured)) {
    const error = structured.error;
    if (typeof error === "string" && error.trim() !== "") {
      return { outcome: "rejected", error: error.trim() };
    }
  }
  const id = providerId(structured) ?? providerId(answerText(answer));
  if (id !== null) return { outcome: "accepted", providerMsgId: id };
  throw new Error("The LinkedIn MCP server answered without saying whether the message was sent.");
}

/**
 * A LinkedIn sender over an MCP host.
 *
 * Without an explicit "allow" the message is refused before the server is
 * touched, so a missing approval source can only stop a send, never permit one.
 */
export function createLinkedInHost(deps: LinkedInHostDeps): Sender {
  return {
    async send(request: SendRequest): Promise<SenderReply> {
      const approval = await deps.approval(request);
      if (approval !== "allow") {
        return {
          outcome: "rejected",
          error:
            approval === "deny"
              ? "The outbound approval was denied."
              : "LinkedIn sending needs an outbound approval, and none is available here.",
        };
      }

      const message = deps.message(request);
      if (message === null) {
        return { outcome: "rejected", error: "This message has no LinkedIn recipient." };
      }

      const tool = resolveSendTool(await deps.mcp.tools());
      if (tool === null) {
        return { outcome: "rejected", error: "The LinkedIn MCP server has no send-message tool." };
      }

      const answer = await deps.mcp.call(tool, { recipient: message.recipient, message: message.text });
      return replyFor(answer);
    },
  };
}
