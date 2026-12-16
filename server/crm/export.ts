// CSV export for the ORIN CRM: one file per object, with a fixed column order,
// a UTF-8 BOM, CRLF records, and a guard against spreadsheet formula injection.

import type { CrmRepositories } from "./repositories.ts";
import type { CrmTable } from "./types.ts";

/** Stable column order per object; it follows schema.sql so a reader sees the table's shape. */
export const EXPORT_COLUMNS: Readonly<Record<CrmTable, readonly string[]>> = {
  companies: ["id", "name", "domain", "linkedin_url", "size", "summary", "tags", "created_at", "updated_at"],
  people: [
    "id",
    "company_id",
    "full_name",
    "title",
    "email",
    "email_status",
    "linkedin_url",
    "connection_note",
    "followup_dm",
    "linkedin_opened_at",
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

export const LEADS_EXPORT_COLUMNS: readonly string[] = [
  "Full Name",
  "Title",
  "Email",
  "Email Status",
  "Person LinkedIn",
  "Company",
  "Website",
  "Company LinkedIn",
  "Stage",
  "ICP Score",
  "Why Now",
  "Connection Note",
  "Follow-up DM",
  "LinkedIn Opened At",
];

/** One TSV cell for direct clipboard paste into Google Sheets or Excel (no BOM, formula-safe). */
export function tsvCell(value: unknown): string {
  const raw = textOf(value);
  const flat = raw.replace(/[\t\r\n]+/gu, " ");
  return RISKY_LEAD.test(raw) || RISKY_LEAD.test(flat) ? `'${flat}` : flat;
}

function tsvLines(rows: readonly object[], columns: readonly string[]): string {
  const lines: string[] = [columns.map(tsvCell).join("\t")];
  for (const row of rows) lines.push(columns.map((column) => tsvCell(readCell(row, column))).join("\t"));
  return lines.join("\n");
}

function csvLines(rows: readonly object[], columns: readonly string[]): string {
  const lines: string[] = [columns.map(csvCell).join(",")];
  for (const row of rows) lines.push(columns.map((column) => csvCell(readCell(row, column))).join(","));
  return `${CSV_BOM}${lines.join(CSV_NEWLINE)}${CSV_NEWLINE}`;
}

export function leadsRows(repositories: CrmRepositories): Array<Record<string, unknown>> {
  const companies = new Map(repositories.companies.list().map((company) => [company.id, company]));
  const oppByPerson = new Map<string, ReturnType<typeof repositories.opportunities.list>[number]>();
  for (const opp of repositories.opportunities.list()) {
    if (opp.person_id && !oppByPerson.has(opp.person_id)) oppByPerson.set(opp.person_id, opp);
  }
  return repositories.people.list().map((person) => {
    const opp = oppByPerson.get(person.id);
    const company = (person.company_id ? companies.get(person.company_id) : undefined)
      ?? (opp?.company_id ? companies.get(opp.company_id) : undefined);
    return {
      "Full Name": person.full_name,
      "Title": person.title,
      "Email": person.email,
      "Email Status": person.email_status,
      "Person LinkedIn": person.linkedin_url,
      "Company": company?.name ?? "",
      "Website": company?.domain ?? "",
      "Company LinkedIn": company?.linkedin_url ?? "",
      "Stage": opp?.stage ?? "",
      "ICP Score": opp ? opp.icp_score : "",
      "Why Now": opp?.proof_hook ?? "",
      "Connection Note": person.connection_note,
      "Follow-up DM": person.followup_dm,
      "LinkedIn Opened At": person.linkedin_opened_at ?? "",
    };
  });
}

export function exportCrmCsv(object: CrmTable, repositories: CrmRepositories): string {
  return csvDocument(object, rowsFor(object, repositories));
}

export function exportCrmTsv(object: CrmTable, repositories: CrmRepositories): string {
  return tsvLines(rowsFor(object, repositories), EXPORT_COLUMNS[object]);
}

export function exportLeadsCsv(repositories: CrmRepositories): string {
  return csvLines(leadsRows(repositories), LEADS_EXPORT_COLUMNS);
}

export function exportLeadsTsv(repositories: CrmRepositories): string {
  return tsvLines(leadsRows(repositories), LEADS_EXPORT_COLUMNS);
}
