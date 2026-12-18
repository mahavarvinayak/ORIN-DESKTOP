// ORIN CRM inbound sync: match a reply to its person and opportunity, record
// it, and read delivery bounces. All persistence goes through injected
// repositories; nothing here touches the network.

import type {
  ActivityRow,
  IsoTimestamp,
  MessageChannel,
  MessageDirection,
  MessageStatus,
  OpportunityRow,
  OpportunityStage,
  PersonRow,
} from "./types.ts";

export interface InboundMail {
  readonly id: string;
  readonly from: string;
  readonly subject: string;
  readonly text: string;
  readonly messageId: string;
  readonly date: IsoTimestamp;
}

/** A person together with the opportunities that belong to them. */
export interface InboundPerson {
  readonly person: PersonRow;
  readonly opportunities: readonly OpportunityRow[];
}

export interface InboundMatch {
  readonly person: PersonRow;
  readonly opportunity: OpportunityRow | null;
}

export function indexInboundPeople(
  people: readonly PersonRow[],
  opportunities: readonly OpportunityRow[],
): InboundPerson[] {
  const byPerson = new Map<string, OpportunityRow[]>();
  for (const opportunity of opportunities) {
    if (opportunity.person_id === null) continue;
    const owned = byPerson.get(opportunity.person_id);
    if (owned === undefined) {
      byPerson.set(opportunity.person_id, [opportunity]);
    } else {
      owned.push(opportunity);
    }
  }
  return people.map((person) => ({
    person,
    opportunities: byPerson.get(person.id) ?? [],
  }));
}

function isNewer(candidate: OpportunityRow, current: OpportunityRow): boolean {
  if (candidate.created_at !== current.created_at) {
    return candidate.created_at > current.created_at;
  }
  if (candidate.updated_at !== current.updated_at) {
    return candidate.updated_at > current.updated_at;
  }
  return candidate.id > current.id;
}

function newestOpportunity(
  opportunities: readonly OpportunityRow[],
): OpportunityRow | null {
  let newest: OpportunityRow | null = null;
  for (const opportunity of opportunities) {
    if (newest === null || isNewer(opportunity, newest)) newest = opportunity;
  }
  return newest;
}

/** Matches the sender to a person by email and returns their newest opportunity. */
export function matchInbound(
  mail: InboundMail,
  people: readonly InboundPerson[],
): InboundMatch | null {
  const sender = senderAddress(mail.from);
  if (sender === "") return null;
  for (const entry of people) {
    if (normalizeAddress(entry.person.email) !== sender) continue;
    return {
      person: entry.person,
      opportunity: newestOpportunity(entry.opportunities),
    };
  }
  return null;
}

export interface InboundPeopleRepository {
  list(): readonly PersonRow[];
}

export interface InboundOpportunityRepository {
  list(): readonly OpportunityRow[];
  update(id: string, patch: { readonly stage: OpportunityStage }): unknown;
}

export interface InboundMessageCreate {
  readonly opportunity_id: string | null;
  readonly person_id: string | null;
  readonly channel: MessageChannel;
  readonly direction: MessageDirection;
  readonly subject: string;
  readonly body: string;
  readonly status: MessageStatus;
  readonly sent_at: IsoTimestamp | null;
}

export interface InboundMessageRepository {
  create(input: InboundMessageCreate): unknown;
}

export interface InboundActivityCreate {
  readonly entity_type: string;
  readonly entity_id: string;
  readonly type: string;
  readonly detail: string;
}

export interface InboundActivityRepository {
  list(): readonly ActivityRow[];
  create(input: InboundActivityCreate): unknown;
}

export interface InboundDeps {
  readonly people: InboundPeopleRepository;
  readonly opportunities: InboundOpportunityRepository;
  readonly messages: InboundMessageRepository;
  readonly activities: InboundActivityRepository;
}

export interface InboundApplyResult {
  readonly processed: number;
  readonly duplicates: number;
  readonly matched: number;
  readonly unmatched: number;
}

export const INBOUND_ACTIVITY_TYPE = "EMAIL_RECEIVED";

function mailKey(mail: InboundMail): string {
  const messageId = mail.messageId.trim();
  return messageId === "" ? `id:${mail.id}` : messageId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDetail(detail: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(detail);
  } catch {
    return null;
  }
  return isRecord(value) ? value : null;
}

function recordedMessageIds(activities: readonly ActivityRow[]): Set<string> {
  const ids = new Set<string>();
  for (const activity of activities) {
    if (activity.type !== INBOUND_ACTIVITY_TYPE) continue;
    const detail = parseDetail(activity.detail);
    const messageId = detail?.messageId;
    if (typeof messageId === "string" && messageId !== "") ids.add(messageId);
  }
  return ids;
}

/**
 * Records each inbound mail once per Message-ID: marks the matched
 * opportunity REPLIED, stores the IN message and an activity row. Mail from an
 * unknown sender is still stored as an IN message, without an opportunity
 * transition.
 */
export function applyInbound(
  messages: readonly InboundMail[],
  deps: InboundDeps,
): InboundApplyResult {
  const directory = indexInboundPeople(
    deps.people.list(),
    deps.opportunities.list(),
  );
  const seen = recordedMessageIds(deps.activities.list());

  let processed = 0;
  let duplicates = 0;
  let matched = 0;
  let unmatched = 0;

  for (const mail of messages) {
    const messageId = mailKey(mail);
    if (seen.has(messageId)) {
      duplicates += 1;
      continue;
    }

    const match = matchInbound(mail, directory);
    const opportunity = match?.opportunity ?? null;

    if (match === null) {
      unmatched += 1;
    } else {
      matched += 1;
    }

    if (opportunity !== null) {
      deps.opportunities.update(opportunity.id, { stage: "REPLIED" });
    }

    deps.messages.create({
      opportunity_id: opportunity?.id ?? null,
      person_id: match?.person.id ?? null,
      channel: "EMAIL",
      direction: "IN",
      subject: mail.subject,
      body: mail.text,
      status: "REPLIED",
      sent_at: Number.isFinite(Date.parse(mail.date)) ? new Date(Date.parse(mail.date)).toISOString() : null,
    });

    deps.activities.create({
      entity_type: opportunity === null ? "message" : "opportunity",
      entity_id: opportunity?.id ?? "",
      type: INBOUND_ACTIVITY_TYPE,
      detail: JSON.stringify({
        messageId,
        from: mail.from,
        subject: mail.subject,
        personId: match?.person.id ?? null,
        opportunityId: opportunity?.id ?? null,
        date: mail.date,
      }),
    });

    seen.add(messageId);
    processed += 1;
  }

  return { processed, duplicates, matched, unmatched };
}

/** Opportunity state reachable from a sent message, marked on a bounce. */
export interface BounceOpportunity {
  readonly id: string;
  stage: OpportunityStage;
}

export interface SentMessage {
  readonly id: string;
  readonly recipient: string;
  readonly opportunity: BounceOpportunity | null;
  status: MessageStatus;
}

export interface BounceOutcome {
  readonly isBounce: boolean;
  readonly failedRecipient: string | null;
  readonly sentMessage: SentMessage | null;
}

const ADDRESS_SOURCE =
  "(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,})(?![A-Za-z0-9._%+-])";

const BOUNCE_SUBJECT =
  /undeliverable|delivery status notification|mail delivery (?:failed|failure)|failure notice|returned mail|delivery failure|warning: message/i;

const BOUNCE_BODY =
  /(?:^|\n)\s*(?:Final-Recipient|Diagnostic-Code|Action:\s*failed|Status:\s*5\.\d)/i;

const FAILED_RECIPIENT_PATTERNS: readonly RegExp[] = [
  /Final-Recipient:\s*rfc822;\s*<?([^>\s;]+@[^>\s;]+)>?/i,
  /Original-Recipient:\s*rfc822;\s*<?([^>\s;]+@[^>\s;]+)>?/i,
  /X-Failed-Recipients:\s*<?([^>\s,;]+@[^>\s,;]+)>?/i,
  /Failed-Recipient:\s*<?([^>\s,;]+@[^>\s,;]+)>?/i,
  /(?:could not|couldn't|cannot|can't|unable to)\s+(?:be\s+)?deliver(?:ed|y)?(?:\s+your message)?\s+to\s*<?([^>\s,;]+@[^>\s,;]+)>?/i,
  /(?:delivery|message)\s+to\s*<?([^>\s,;]+@[^>\s,;]+)>?\s+(?:failed|was not delivered)/i,
  /(?:^|\s)550[\s-][^\n]*?<?([^>\s,;]+@[^>\s,;]+)>?/i,
];

function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

function extractAddresses(text: string): string[] {
  const pattern = new RegExp(ADDRESS_SOURCE, "gi");
  const found: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const address = match[1];
    if (address !== undefined) found.push(normalizeAddress(address));
  }
  return found;
}

function senderAddress(from: string): string {
  const bracketed = /<\s*([^<>\s]+@[^<>\s]+)\s*>/.exec(from);
  if (bracketed !== null && bracketed[1] !== undefined) {
    return normalizeAddress(bracketed[1]);
  }
  return extractAddresses(from)[0] ?? normalizeAddress(from);
}

function isDaemonAddress(address: string): boolean {
  const local = address.slice(0, address.indexOf("@"));
  return local === "mailer-daemon" || local === "postmaster";
}

function isBounceMail(mail: InboundMail): boolean {
  if (isDaemonAddress(senderAddress(mail.from))) return true;
  if (BOUNCE_SUBJECT.test(mail.subject)) return true;
  return BOUNCE_BODY.test(mail.text);
}

function failedRecipientOf(mail: InboundMail): string | null {
  const sources = [mail.subject, mail.text];
  for (const pattern of FAILED_RECIPIENT_PATTERNS) {
    for (const source of sources) {
      const captured = pattern.exec(source)?.[1];
      if (captured === undefined) continue;
      const address = extractAddresses(captured)[0];
      if (address !== undefined) return address;
    }
  }

  const candidates = extractAddresses(`${mail.subject}\n${mail.text}`).filter(
    (address) =>
      !isDaemonAddress(address) && address !== senderAddress(mail.from),
  );
  const unique = [...new Set(candidates)];
  return unique.length === 1 ? unique[0] : null;
}

/**
 * Reads a delivery-status report. On an exact address match it marks the sent
 * message BOUNCED and its opportunity BOUNCED, and returns what matched.
 */
export function parseBounce(
  mail: InboundMail,
  sentMessages: readonly SentMessage[],
): BounceOutcome {
  if (!isBounceMail(mail)) {
    return { isBounce: false, failedRecipient: null, sentMessage: null };
  }

  const failedRecipient = failedRecipientOf(mail);
  if (failedRecipient === null) {
    return { isBounce: true, failedRecipient: null, sentMessage: null };
  }

  const sentMessage =
    sentMessages.find(
      (sent) => normalizeAddress(sent.recipient) === failedRecipient,
    ) ?? null;

  if (sentMessage !== null) {
    sentMessage.status = "BOUNCED";
    if (sentMessage.opportunity !== null) {
      sentMessage.opportunity.stage = "BOUNCED";
    }
  }

  return { isBounce: true, failedRecipient, sentMessage };
}
