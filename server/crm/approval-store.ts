// Pending CRM approvals kept in the CRM database, so a card opened before a
// restart is still the same request afterwards.

import type { PendingApproval, PendingApprovalStore } from "./approval.ts";
import type { SettingsRepository } from "./repositories.ts";

const PREFIX = "approval.pending.";

function parsePending(value: string): PendingApproval | null {
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const messageId = record.messageId;
  const threadId = record.threadId;
  return typeof messageId === "string" && typeof threadId === "string" ? { messageId, threadId } : null;
}

/** One settings row per open card: `approval.pending.<requestId>` holds its message and thread. */
export class SettingsPendingApprovals implements PendingApprovalStore {
  readonly #settings: SettingsRepository;

  constructor(settings: SettingsRepository) {
    this.#settings = settings;
  }

  get(requestId: string): PendingApproval | undefined {
    const row = this.#settings.get(PREFIX + requestId);
    return row === null ? undefined : parsePending(row.value) ?? undefined;
  }

  set(requestId: string, entry: PendingApproval): void {
    this.#settings.set(PREFIX + requestId, JSON.stringify(entry));
  }

  delete(requestId: string): void {
    this.#settings.delete(PREFIX + requestId);
  }

  *entries(): IterableIterator<[string, PendingApproval]> {
    for (const row of this.#settings.list()) {
      if (!row.key.startsWith(PREFIX)) continue;
      const entry = parsePending(row.value);
      if (entry !== null) yield [row.key.slice(PREFIX.length), entry];
    }
  }
}
