// The CRM's provider senders: the bridge from one outbox row to the mail,
// connected-app and LinkedIn services the server already has.
//
// Each factory takes its service through deps, so a test can hand it a fake and
// the route can hand it the real one. A sender only reports what the service
// proved: an accepted message with the provider's id, a refusal that never left
// the machine, or, when the service cannot say whether the message went out, a
// throw that the pipeline records as UNKNOWN.

import {
  EmailError,
  SendingError,
  type EmailGuard,
  type SendInput,
} from "../email/client.ts";
import type { EmailAccount } from "../email/store.ts";
import type { SendRequest, Sender, SenderReply } from "./send.ts";

type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

function isRecord(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : "the send did not finish";
}

/** What `server/email/client.ts` sendMessage returns, kept structural so deps can fake it. */
export interface SentMail {
  readonly messageId: string;
  readonly accepted: string[];
  readonly rejected: string[];
  readonly filed: boolean;
}

export interface SmtpSenderDeps {
  /** The mailbox a request sends from, or null when none is saved. */
  readonly account: (request: SendRequest) => EmailAccount | null;
  /** The recipient address, or null when the CRM has none for this message. */
  readonly recipient: (request: SendRequest) => string | null;
  readonly guard: EmailGuard;
  readonly send: (
    account: EmailAccount,
    guard: EmailGuard,
    input: SendInput,
    assertActive?: () => void,
  ) => Promise<SentMail>;
  readonly assertActive?: () => void;
}

/**
 * A mail sender over the saved mailbox's own SMTP server.
 *
 * `no-answer` is the one fault that leaves the outcome open: a timeout or a
 * dropped connection may come after the server took the message, so it throws
 * and the outbox becomes UNKNOWN. Every other fault is an answer (or a refusal
 * before the message was offered), so it is a known rejection.
 */
export function createSmtpSender(deps: SmtpSenderDeps): Sender {
  return {
    async send(request: SendRequest): Promise<SenderReply> {
      const account = deps.account(request);
      if (account === null) {
        return { outcome: "rejected", error: "No mailbox with an outgoing server is saved." };
      }
      const to = deps.recipient(request);
      if (to === null) {
        return { outcome: "rejected", error: "This message has no recipient address." };
      }

      let sent: SentMail;
      try {
        sent = await deps.send(
          account,
          deps.guard,
          { to: [to], subject: request.subject, text: request.body },
          deps.assertActive,
        );
      } catch (error) {
        if (error instanceof SendingError) {
          if (error.fault === "no-answer") throw error;
          return { outcome: "rejected", error: error.message };
        }
        if (error instanceof EmailError) {
          return { outcome: "rejected", error: error.message };
        }
        throw error;
      }

      if (sent.accepted.length > 0) {
        return { outcome: "accepted", providerMsgId: sent.messageId };
      }
      if (sent.rejected.length > 0) {
        return {
          outcome: "rejected",
          error: `The outgoing server refused ${sent.rejected.join(", ")}.`,
        };
      }
      throw new Error("The outgoing server accepted and refused no recipient.");
    },
  };
}

/** What `server/composio.ts` relayMcp returns, kept structural so deps can fake it. */
export interface RelayReply {
  readonly status: number;
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

export interface ComposioCall {
  readonly name: string;
  readonly arguments: { readonly [key: string]: JsonValue };
}

export interface ComposioSenderDeps {
  readonly relay: (
    payload: JsonValue,
    beforeSend: () => void | JsonValue | Promise<void | JsonValue>,
  ) => Promise<RelayReply>;
  /** Re-reads permission right before the call leaves; throwing refuses it. */
  readonly recheck: (request: SendRequest) => void | Promise<void>;
  /** The connected-app tool this request runs. */
  readonly call: (request: SendRequest) => ComposioCall;
  /** The provider's id from a finished call's answer, or null when it carries none. */
  readonly providerMsgId: (request: SendRequest, body: JsonValue) => string | null;
}

/** A refusal from the re-check, which happens before the call leaves. */
class RecheckRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecheckRefused";
  }
}

function decodeJson(reply: RelayReply): JsonValue | undefined {
  try {
    return JSON.parse(new TextDecoder().decode(reply.bytes)) as JsonValue;
  } catch {
    return undefined;
  }
}

function rpcRefusal(body: JsonValue | undefined): string | null {
  if (!isRecord(body) || !isRecord(body.error)) return null;
  const message = body.error.message;
  return typeof message === "string" && message.length > 0
    ? message
    : "The connected app refused the call.";
}

/**
 * A sender over the connected apps (Composio), through the MCP relay.
 *
 * The re-check runs as the relay's before-send hook, so a permission change
 * during the call's preparation refuses it before it leaves. A refusal there, a
 * 4xx, or a JSON-RPC error is a known rejection; a 5xx or a broken relay is a
 * throw, because the app may have run the call.
 */
export function createComposioSender(deps: ComposioSenderDeps): Sender {
  return {
    async send(request: SendRequest): Promise<SenderReply> {
      const call = deps.call(request);
      const payload: JsonValue = {
        jsonrpc: "2.0",
        id: request.idempotencyKey,
        method: "tools/call",
        params: { name: call.name, arguments: call.arguments },
      };

      let reply: RelayReply;
      try {
        reply = await deps.relay(payload, async () => {
          try {
            await deps.recheck(request);
          } catch (error) {
            throw new RecheckRefused(failureText(error));
          }
        });
      } catch (error) {
        if (error instanceof RecheckRefused) {
          return { outcome: "rejected", error: error.message };
        }
        throw error;
      }

      if (reply.status >= 500) {
        throw new Error(`The connected-app relay answered ${reply.status}.`);
      }
      if (reply.status >= 400) {
        return { outcome: "rejected", error: `The connected-app relay answered ${reply.status}.` };
      }

      const body = decodeJson(reply);
      const refusal = rpcRefusal(body);
      if (refusal !== null) return { outcome: "rejected", error: refusal };

      const providerMsgId = deps.providerMsgId(request, body ?? null);
      if (providerMsgId === null) {
        return {
          outcome: "unknown",
          reason: "The connected app accepted the send but returned no message id.",
        };
      }
      return { outcome: "accepted", providerMsgId };
    },
  };
}

/** What the outbound approval says about a LinkedIn send right now. */
export type LinkedInApproval = "allow" | "deny" | "unavailable";

export interface LinkedInSenderDeps {
  /** The outbound approval in force at dispatch; only "allow" sends. */
  readonly approval: (request: SendRequest) => LinkedInApproval | Promise<LinkedInApproval>;
  /** Sends once approval is in hand; the MCP gate still judges the call. */
  readonly send: (request: SendRequest) => Promise<{ readonly providerMsgId: string }>;
}

/**
 * A LinkedIn sender that never bypasses the outbound approval. Without an
 * explicit "allow" the message is refused, so a missing approval service can
 * only stop a send, never permit one.
 */
export function createLinkedInSender(deps: LinkedInSenderDeps): Sender {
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
      const sent = await deps.send(request);
      return { outcome: "accepted", providerMsgId: sent.providerMsgId };
    },
  };
}
