// CSV export for the ORIN CRM: one file per object, with a fixed column order,
// a UTF-8 BOM, CRLF records, and a guard against spreadsheet formula injection.

import type { CrmRepositories } from "./repositories.ts";
import type { CrmTable } from "./types.ts";

/** Stable column order per object; it follows schema.sql so a reader sees the table's shape. */
export const EXPORT_COLUMNS: Readonly<Record<CrmTable, readonly string[]>> = {
  companies: ["id", "name", "domain", "size", "summary", "tags", "created_at", "updated_at"],
  people: [
    "id",
    "company_id",
    "full_name",
    "title",
    "email",
    "email_status",
    "linkedin_url",
    "location",
    "created_at",
    "updated_at",
  ],
  opportunities: [
    "id",
    "person_id",
    "company_id",
    "stage",
    "icp_score",
    "value",
    "source",
    "proof_hook",
    "created_at",
    "updated_at",
  ],
  messages: [
    "id",
    "opportunity_id",
    "campaign_id",
    "person_id",
    "channel",
    "direction",
    "subject",
    "body",
    "human_score",
    "slop_flags",
    "status",
    "sent_at",
    "created_at",
  ],
  activities: ["id", "entity_type", "entity_id", "type", "detail", "created_at"],
  campaigns: ["id", "name", "status", "drip_min", "drip_max", "daily_cap", "created_at"],
  tasks: ["id", "title", "due_at", "done", "opportunity_id", "created_at"],
  connections: ["id", "provider", "account", "status", "meta", "updated_at"],
  settings: ["key", "value", "updated_at"],
};

/** A UTF-8 byte-order mark, so Excel reads the file as UTF-8 instead of the local code page. */
export const CSV_BOM = "\uFEFF";
export const CSV_NEWLINE = "\r\n";

const RISKY_LEAD = /^[=+\-@\t\r]/u;

function textOf(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * One CSV cell. A value a spreadsheet would run as a formula (=, +, -, @, tab or
 * CR first) gets a leading apostrophe, which every major spreadsheet treats as
 * literal text. Quotes, commas and newlines then go through normal CSV quoting.
 */
export function csvCell(value: unknown): string {
  const text = textOf(value);
  const guarded = RISKY_LEAD.test(text) ? `'${text}` : text;
  if (/[",\r\n]/u.test(guarded)) {
    return `"${guarded.replace(/"/gu, '""')}"`;
  }
  return guarded;
}

function readCell(row: object, column: string): unknown {
  return (row as Record<string, unknown>)[column];
}

/** The whole document for `object`, BOM and trailing CRLF included. */
export function csvDocument(
  object: CrmTable,
  rows: readonly object[],
  columns: readonly string[] = EXPORT_COLUMNS[object],
): string {
  const lines: string[] = [columns.map(csvCell).join(",")];
  for (const row of rows) lines.push(columns.map((column) => csvCell(readCell(row, column))).join(","));
  return `${CSV_BOM}${lines.join(CSV_NEWLINE)}${CSV_NEWLINE}`;
}

export function rowsFor(object: CrmTable, repositories: CrmRepositories): object[] {
  if (object === "settings") return repositories.settings.list();
  return repositories[object].list();
}

export function exportCrmCsv(object: CrmTable, repositories: CrmRepositories): string {
  return csvDocument(object, rowsFor(object, repositories));
}
