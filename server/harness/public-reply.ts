// A reply's runtime events as every client receives them: a finished reply's text as its saved message holds it (the
// goal envelope out, credentials and held secrets masked), so the streamed bubble is swapped for the same words; and a
// room reply's words naming the member who speaks them. Streamed words themselves go out as the engine writes them.
import type { RuntimeEvent } from "../contracts.ts";
import { redactSecrets, redactSecretsInText } from "../redact.ts";
import { visibleCoordinatorText } from "../group-goal-run.ts";

/** A finished reply as its saved message holds it. */
export function savedReplyText(text: string, botId?: string): string {
  return redactSecretsInText(text.includes("orin-goal>") ? visibleCoordinatorText(text) : text, botId);
}

export function publicReplyEvent(event: RuntimeEvent, speakerId?: string, botId?: string): RuntimeEvent {
  if (event.type.startsWith("subagent.")) return redactSecrets(event, 0, botId) as RuntimeEvent;
  if (event.type === "item.completed") {
    if (event.itemType === "assistant_text") return { ...event, text: savedReplyText(event.text, botId) };
    return redactSecrets(event, 0, botId) as RuntimeEvent;
  }
  if (event.type === "content.delta") {
    const scrubbed = redactSecrets(event, 0, botId) as typeof event;
    return event.streamKind === "assistant_text" && speakerId ? { ...scrubbed, botId: speakerId } : scrubbed;
  }
  if (event.type === "request.opened" || event.type.includes("reasoning") || event.type.includes("delta")) {
    return redactSecrets(event, 0, botId) as RuntimeEvent;
  }
  return event;
}
