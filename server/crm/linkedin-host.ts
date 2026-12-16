// The LinkedIn send host: the bridge from one CRM outbox row to the LinkedIn
// MCP server, behind the bot's outbound approval.
//
// The host resolves the server's send tool, asks the approval source, and only
// then calls the tool. An answer it cannot read is thrown, so the outbox records
// UNKNOWN rather than guessing whether the message went out.

import type { SendRequest, Sender, SenderReply } from "./send.ts";
import { LINKEDIN_SEND_DISABLED_MESSAGE } from "../linkedin-guard.ts";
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

/**
 * Automated LinkedIn sending is disabled in ORIN v1. Always refuses without
 * touching the MCP host so users copy drafted notes and send manually.
 */
export function createLinkedInHost(_deps: LinkedInHostDeps): Sender {
  return {
    async send(): Promise<SenderReply> {
      return { outcome: "rejected", error: LINKEDIN_SEND_DISABLED_MESSAGE };
    },
  };
}
