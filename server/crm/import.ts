// CSV import for the ORIN CRM: parse a pasted file, normalize its headers,
// validate each row per entity, and write it deduplicated.
//
// One outer transaction holds the whole file; each row runs in its own
// savepoint, so a row that fails validation or a constraint rolls back alone
// while the rows around it keep their writes. A contact is matched by email
// first, then by name and company; a company is matched by domain first, then
// by name.

import type { DatabaseSync } from "node:sqlite";
import Papa from "papaparse";

import type { IcpProfile } from "../icp.ts";
import type { CrmRepositories } from "./repositories.ts";
import { scoreOpportunity } from "./scoring.ts";
import {
  OPPORTUNITY_STAGES,
  type CompanyRow,
  type OpportunityRow,
  type OpportunityStage,
  type PersonRow,
} from "./types.ts";

export const IMPORT_OBJECTS = ["companies", "people", "opportunities"] as const;
export type ImportObject = (typeof IMPORT_OBJECTS)[number];

export function isImportObject(value: string): value is ImportObject {
  return (IMPORT_OBJECTS as readonly string[]).includes(value);
}

/** What one pasted file may carry. Rows past the row limit are dropped; columns and cells past theirs are refused. */
export interface ImportLimits {
  readonly rows: number;
  readonly columns: number;
  readonly cellChars: number;
}

export const IMPORT_LIMITS: ImportLimits = {
  rows: 5000,
  columns: 64,
  cellChars: 32_000,
};

export const IMPORT_FIELDS = [
  "full_name",
  "email",
  "company",
  "domain",
  "title",
  "location",
  "linkedin_url",
  "proof_hook",
  "icp_score",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export type HeaderMapping = Partial<Record<ImportField, number>>;

const HEADER_ALIASES: Readonly<Record<string, ImportField>> = {
  "full name": "full_name",
  name: "full_name",
  contact: "full_name",
  "contact name": "full_name",
  person: "full_name",
  email: "email",
  "email address": "email",
  "e mail": "email",
  "e mail address": "email",
  mail: "email",
  company: "company",
  "company name": "company",
  organization: "company",
  organisation: "company",
  account: "company",
  "account name": "company",
  domain: "domain",
  "company domain": "domain",
  website: "domain",
  "web site": "domain",
  "company website": "domain",
  url: "domain",
  title: "title",
  "job title": "title",
  role: "title",
  position: "title",
  location: "location",
  city: "location",
  region: "location",
  linkedin: "linkedin_url",
  "linkedin url": "linkedin_url",
  "linkedin profile": "linkedin_url",
  "proof hook": "proof_hook",
  proof_hook: "proof_hook",
  signal: "proof_hook",
  hook: "proof_hook",
  trigger: "proof_hook",
  "icp score": "icp_score",
  icp_score: "icp_score",
  score: "icp_score",
  fit: "icp_score",
};

export function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/u, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();
}

export function resolveHeader(raw: string): ImportField | null {
  return HEADER_ALIASES[normalizeHeader(raw)] ?? null;
}

export function mapHeaders(headers: readonly string[]): HeaderMapping {
  const mapping: HeaderMapping = {};
  headers.forEach((header, index) => {
    const field = resolveHeader(header);
    if (field !== null && mapping[field] === undefined) mapping[field] = index;
  });
  return mapping;
}

export function normalizeDomain(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return "";
  const withoutProtocol = trimmed.replace(/^[a-z][a-z0-9+.-]*:\/\//u, "");
  const host = withoutProtocol.split(/[/?#]/u)[0] ?? "";
  return host.replace(/^www\./u, "").replace(/\.$/u, "");
}

function normalizeName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/gu, " ");
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export interface CsvRow {
  /** 1-based row number in the file, header included. */
  readonly line: number;
  readonly cells: readonly string[];
}

export interface CsvTable {
  readonly headers: readonly string[];
  readonly rows: readonly CsvRow[];
  readonly truncated: boolean;
}

export type CsvParseResult = { readonly ok: true; readonly table: CsvTable } | { readonly ok: false; readonly error: string };

/** Parses with papaparse: quoted fields, CRLF, a BOM and blank lines are its job. */
export function parseImportCsv(csvText: string, limits = IMPORT_LIMITS): CsvParseResult {
  const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
  if (text.trim().length === 0) return { ok: false, error: "The CSV is empty." };

  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: "greedy" });
  const data = parsed.data;
  const headerRow = data[0];
  if (headerRow === undefined) return { ok: false, error: "The CSV is empty." };

  const headers = headerRow.map((header) => header.trim());
  while (headers.length > 0 && headers[headers.length - 1] === "") headers.pop();
  if (headers.every((header) => header === "")) {
    return { ok: false, error: "The CSV has no header row." };
  }
  if (headers.length > limits.columns) {
    return { ok: false, error: `The CSV has ${headers.length} columns; the limit is ${limits.columns}.` };
  }

  const dataRows = data.slice(1);
  return {
    ok: true,
    table: {
      headers,
      rows: dataRows.slice(0, limits.rows).map((cells, index) => ({ line: index + 2, cells })),
      truncated: dataRows.length > limits.rows,
    },
  };
}

export type ImportEntity = "company" | "person" | "opportunity" | "csv";
export type ImportSeverity = "error" | "warning";

export interface ImportIssue {
  readonly row: number;
  readonly entity: ImportEntity;
  readonly field: string;
  readonly value: string;
  readonly code: string;
  readonly severity: ImportSeverity;
  readonly message: string;
}

export interface ImportEntityCount {
  readonly created: number;
  readonly merged: number;
  readonly failed: number;
}

export interface ImportReport {
  readonly object: ImportObject;
  readonly rows: number;
  readonly imported: number;
  readonly merged: number;
  readonly skipped: number;
  readonly failed: number;
  readonly truncated: boolean;
  readonly entities: Readonly<Record<ImportObject, ImportEntityCount>>;
  readonly issues: readonly ImportIssue[];
}

export interface ImportOptions {
  readonly mapping?: HeaderMapping;
  readonly dedupe?: boolean;
  readonly updateExisting?: boolean;
}

export interface ImportRequest {
  readonly object: ImportObject;
  readonly csvText: string;
  readonly options?: ImportOptions;
}

export interface ImportDeps {
  readonly db: DatabaseSync;
  readonly repositories: CrmRepositories;
  /** The saved ICP, so an imported opportunity without its own score is scored on arrival. */
  readonly icp?: IcpProfile;
}

export type ImportResult =
  | { readonly ok: true; readonly report: ImportReport }
  | { readonly ok: false; readonly error: string };

export type ImportOptionsResult =
  | { readonly ok: true; readonly options: ImportOptions }
  | { readonly ok: false; readonly error: string };

/** Validates the `options` a JSON request carries; absent means the defaults. */
export function importOptionsFrom(value: unknown): ImportOptionsResult {
  if (value === undefined) return { ok: true, options: {} };
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "options must be an object" };
  }
  const record = value as Record<string, unknown>;
  const options: { mapping?: HeaderMapping; dedupe?: boolean; updateExisting?: boolean } = {};

  const rawMapping = record.mapping;
  if (rawMapping !== undefined) {
    if (rawMapping === null || typeof rawMapping !== "object" || Array.isArray(rawMapping)) {
      return { ok: false, error: "options.mapping must be an object" };
    }
    const mapping: HeaderMapping = {};
    for (const [key, raw] of Object.entries(rawMapping as Record<string, unknown>)) {
      if (!(IMPORT_FIELDS as readonly string[]).includes(key)) {
        return { ok: false, error: `unknown import field "${key}"` };
      }
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
        return { ok: false, error: `options.mapping.${key} must be a column index` };
      }
      mapping[key as ImportField] = raw;
    }
    options.mapping = mapping;
  }

  for (const key of ["dedupe", "updateExisting"] as const) {
    const raw = record[key];
    if (raw === undefined) continue;
    if (typeof raw !== "boolean") return { ok: false, error: `options.${key} must be a boolean` };
    options[key] = raw;
  }

  return { ok: true, options };
}

interface RowInput {
  fullName: string;
  email: string;
  company: string;
  domain: string;
  title: string;
  location: string;
  linkedinUrl: string;
  proofHook: string;
  icpScore: number | null;
}

interface ImportIndex {
  readonly companyByDomain: Map<string, CompanyRow>;
  readonly companyByName: Map<string, CompanyRow>;
  readonly personByEmail: Map<string, PersonRow>;
  readonly personByNameCompany: Map<string, PersonRow>;
  readonly opportunityByPersonCompany: Map<string, OpportunityRow>;
}

interface MutableCounts {
  created: number;
  merged: number;
  failed: number;
}

interface ImportContext {
  readonly deps: ImportDeps;
  readonly index: ImportIndex;
  readonly object: ImportObject;
  readonly dedupe: boolean;
  readonly updateExisting: boolean;
  readonly seenPeople: Set<string>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function displayName(fullName: string, email: string): string {
  if (fullName.length > 0) return fullName;
  const local = email.split("@")[0] ?? "";
  return local.length > 0 ? local : email;
}

function issue(
  row: number,
  entity: ImportEntity,
  field: string,
  value: string,
  code: string,
  severity: ImportSeverity,
  message: string,
): ImportIssue {
  return { row, entity, field, value, code, severity, message };
}

function buildIndex(repositories: CrmRepositories): ImportIndex {
  const companyByDomain = new Map<string, CompanyRow>();
  const companyByName = new Map<string, CompanyRow>();
  for (const company of repositories.companies.list()) {
    const domain = normalizeDomain(company.domain);
    if (domain.length > 0) companyByDomain.set(domain, company);
    companyByName.set(normalizeName(company.name), company);
  }

  const personByEmail = new Map<string, PersonRow>();
  const personByNameCompany = new Map<string, PersonRow>();
  const companyNames = new Map<string, string>();
  for (const company of repositories.companies.list()) companyNames.set(company.id, company.name);
  for (const person of repositories.people.list()) {
    const email = normalizeEmail(person.email);
    if (email.length > 0) personByEmail.set(email, person);
    const companyName = person.company_id === null ? "" : (companyNames.get(person.company_id) ?? "");
    personByNameCompany.set(`${normalizeName(person.full_name)}|${normalizeName(companyName)}`, person);
  }

  const opportunityByPersonCompany = new Map<string, OpportunityRow>();
  for (const opportunity of repositories.opportunities.list()) {
    opportunityByPersonCompany.set(
      `${opportunity.person_id ?? ""}|${opportunity.company_id ?? ""}`,
      opportunity,
    );
  }

  return { companyByDomain, companyByName, personByEmail, personByNameCompany, opportunityByPersonCompany };
}

function readRow(
  cells: readonly string[],
  mapping: HeaderMapping,
  line: number,
  headerCount: number,
  issues: ImportIssue[],
  limits = IMPORT_LIMITS,
): RowInput {
  const cell = (field: ImportField): string => {
    const column = mapping[field];
    return column === undefined ? "" : (cells[column] ?? "").trim();
  };

  if (cells.length > headerCount) {
    issues.push(
      issue(
        line,
        "person",
        "",
        String(cells.length),
        "EXTRA_COLUMNS",
        "warning",
        "This row has more values than the header row; the extra values are ignored.",
      ),
    );
  }

  for (const field of IMPORT_FIELDS) {
    const column = mapping[field];
    const value = column === undefined ? "" : (cells[column] ?? "");
    if (value.length > limits.cellChars) {
      issues.push(
        issue(
          line,
          "csv",
          field,
          "",
          "CELL_TOO_LONG",
          "error",
          `The ${field} cell has ${value.length} characters; the limit is ${limits.cellChars}.`,
        ),
      );
    }
  }

  const email = normalizeEmail(cell("email"));
  const rawScore = cell("icp_score");
  let icpScore: number | null = null;
  if (rawScore.length > 0) {
    const parsed = Number(rawScore);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 100) {
      icpScore = parsed;
    } else {
      issues.push(
        issue(
          line,
          "opportunity",
          "icp_score",
          rawScore,
          "INVALID_SCORE",
          "warning",
          "ICP score must be a whole number from 0 to 100; it is ignored.",
        ),
      );
    }
  }

  return {
    fullName: cell("full_name"),
    email,
    company: cell("company"),
    domain: normalizeDomain(cell("domain")),
    title: cell("title"),
    location: cell("location"),
    linkedinUrl: cell("linkedin_url"),
    proofHook: cell("proof_hook"),
    icpScore,
  };
}

/** True when the row may be written; identity errors are added to `issues`. */
function validateRow(object: ImportObject, input: RowInput, line: number, issues: ImportIssue[]): boolean {
  if (issues.some((entry) => entry.severity === "error")) return false;

  if (object === "companies") {
    if (input.company.length === 0 && input.domain.length === 0) {
      issues.push(
        issue(line, "company", "company", "", "MISSING_COMPANY", "error", "A company row needs a name or a domain."),
      );
      return false;
    }
    return true;
  }

  const email = input.email;
  const name = displayName(input.fullName, email);
  if (name.length === 0) {
    issues.push(
      issue(line, "person", "full_name", "", "MISSING_IDENTITY", "error", "A row needs a name or an email."),
    );
    return false;
  }
  if (email.length > 0 && !EMAIL_PATTERN.test(email)) {
    issues.push(
      issue(line, "person", "email", email, "INVALID_EMAIL", "error", `"${email}" is not a valid email address.`),
    );
    return false;
  }
  return true;
}

interface CompanyResolution {
  readonly id: string;
  readonly name: string;
  readonly created: boolean;
  readonly merged: boolean;
  readonly index: () => void;
}

function resolveCompany(context: ImportContext, name: string, domain: string): CompanyResolution | null {
  const normalizedDomain = normalizeDomain(domain);
  const normalizedName = normalizeName(name);
  if (normalizedDomain.length === 0 && normalizedName.length === 0) return null;

  const byDomain =
    normalizedDomain.length === 0 ? undefined : context.index.companyByDomain.get(normalizedDomain);
  const byName = normalizedName.length === 0 ? undefined : context.index.companyByName.get(normalizedName);
  const existing = byDomain ?? byName;

  if (existing !== undefined) {
    let row = existing;
    if (context.updateExisting) {
      const patch: { name?: string; domain?: string } = {};
      if (row.domain.length === 0 && normalizedDomain.length > 0) patch.domain = normalizedDomain;
      if (row.name.trim().length === 0 && name.length > 0) patch.name = name;
      if (Object.keys(patch).length > 0) row = context.deps.repositories.companies.update(row.id, patch) ?? row;
    }
    return {
      id: row.id,
      name: row.name,
      created: false,
      merged: true,
      index: () => {
        if (normalizedDomain.length > 0) context.index.companyByDomain.set(normalizedDomain, row);
        context.index.companyByName.set(normalizeName(row.name), row);
      },
    };
  }

  const created = context.deps.repositories.companies.create({
    name: name.length > 0 ? name : normalizedDomain,
    domain: normalizedDomain,
  });
  return {
    id: created.id,
    name: created.name,
    created: true,
    merged: false,
    index: () => {
      if (normalizedDomain.length > 0) context.index.companyByDomain.set(normalizedDomain, created);
      context.index.companyByName.set(normalizeName(created.name), created);
    },
  };
}

interface PersonResolution {
  readonly id: string;
  readonly created: boolean;
  readonly merged: boolean;
  readonly index: () => void;
}

function resolvePerson(
  context: ImportContext,
  input: RowInput,
  companyId: string | null,
  companyName: string,
): PersonResolution {
  const email = input.email;
  const fullName = displayName(input.fullName, email);
  const nameCompanyKey = `${normalizeName(fullName)}|${normalizeName(companyName)}`;

  let existing: PersonRow | undefined;
  if (email.length > 0) existing = context.index.personByEmail.get(email);
  existing ??= context.index.personByNameCompany.get(nameCompanyKey);

  if (existing !== undefined) {
    let row = existing;
    if (context.updateExisting) {
      const patch: {
        company_id?: string;
        title?: string;
        location?: string;
        linkedin_url?: string;
        email?: string;
      } = {};
      if (row.company_id === null && companyId !== null) patch.company_id = companyId;
      if (row.title.length === 0 && input.title.length > 0) patch.title = input.title;
      if (row.location.length === 0 && input.location.length > 0) patch.location = input.location;
      if (row.linkedin_url.length === 0 && input.linkedinUrl.length > 0) patch.linkedin_url = input.linkedinUrl;
      if (row.email.length === 0 && email.length > 0) patch.email = email;
      if (Object.keys(patch).length > 0) row = context.deps.repositories.people.update(row.id, patch) ?? row;
    }
    return {
      id: row.id,
      created: false,
      merged: true,
      index: () => {
        const finalEmail = normalizeEmail(row.email);
        if (finalEmail.length > 0) context.index.personByEmail.set(finalEmail, row);
        context.index.personByNameCompany.set(nameCompanyKey, row);
      },
    };
  }

  const created = context.deps.repositories.people.create({
    full_name: fullName,
    email,
    company_id: companyId,
    ...(input.title.length > 0 ? { title: input.title } : {}),
    ...(input.location.length > 0 ? { location: input.location } : {}),
    ...(input.linkedinUrl.length > 0 ? { linkedin_url: input.linkedinUrl } : {}),
  });
  return {
    id: created.id,
    created: true,
    merged: false,
    index: () => {
      if (email.length > 0) context.index.personByEmail.set(email, created);
      context.index.personByNameCompany.set(nameCompanyKey, created);
    },
  };
}

interface OpportunityResolution {
  readonly created: boolean;
  readonly merged: boolean;
  readonly index: () => void;
}

function resolveOpportunity(
  context: ImportContext,
  input: RowInput,
  personId: string,
  companyId: string | null,
): OpportunityResolution {
  const key = `${personId}|${companyId ?? ""}`;
  const existing = context.index.opportunityByPersonCompany.get(key);
  const fitScore = context.deps.icp === undefined
    ? null
    : scoreOpportunity(context.deps.icp, {
      company: input.company,
      title: input.title,
      location: input.location,
      source: "csv_import",
      proofHook: input.proofHook,
    });
  const score = input.icpScore ?? fitScore;

  if (existing !== undefined) {
    let row = existing;
    if (context.updateExisting) {
      const patch: { icp_score?: number; proof_hook?: string; company_id?: string } = {};
      if (score !== null && score > row.icp_score) patch.icp_score = score;
      if (row.proof_hook.length === 0 && input.proofHook.length > 0) patch.proof_hook = input.proofHook;
      if (row.company_id === null && companyId !== null) patch.company_id = companyId;
      if (Object.keys(patch).length > 0) row = context.deps.repositories.opportunities.update(row.id, patch) ?? row;
    }
    return {
      created: false,
      merged: true,
      index: () => context.index.opportunityByPersonCompany.set(key, row),
    };
  }

  const stage: OpportunityStage = OPPORTUNITY_STAGES[0];
  const created = context.deps.repositories.opportunities.create({
    person_id: personId,
    company_id: companyId,
    stage,
    icp_score: score ?? 0,
    source: "csv_import",
    proof_hook: input.proofHook,
  });
  return {
    created: true,
    merged: false,
    index: () => context.index.opportunityByPersonCompany.set(key, created),
  };
}

type RowOutcome = "imported" | "merged" | "skipped" | "failed";

interface RowResult {
  readonly outcome: RowOutcome;
  readonly deltas: {
    readonly companies: { readonly created: number; readonly merged: number };
    readonly people: { readonly created: number; readonly merged: number };
    readonly opportunities: { readonly created: number; readonly merged: number };
  };
  readonly index: () => void;
  readonly duplicate: boolean;
}

function applyRow(context: ImportContext, input: RowInput): RowResult {
  const noIndex = (): void => undefined;
  const emptyDeltas = {
    companies: { created: 0, merged: 0 },
    people: { created: 0, merged: 0 },
    opportunities: { created: 0, merged: 0 },
  };

  const email = input.email;
  const fullName = displayName(input.fullName, email);
  const rawCompanyKey = normalizeName(
    input.company.length > 0 ? input.company : normalizeDomain(input.domain),
  );
  const seenKeys: string[] = [];
  if (context.object === "companies") {
    const rawDomain = normalizeDomain(input.domain);
    if (rawDomain.length > 0) seenKeys.push(`company-domain:${rawDomain}`);
    if (normalizeName(input.company).length > 0) seenKeys.push(`company-name:${normalizeName(input.company)}`);
  } else {
    if (email.length > 0) seenKeys.push(`email:${email}`);
    seenKeys.push(`name:${normalizeName(fullName)}|${rawCompanyKey}`);
  }

  if (context.dedupe && seenKeys.some((key) => context.seenPeople.has(key))) {
    return { outcome: "skipped", deltas: emptyDeltas, index: noIndex, duplicate: true };
  }

  const company = resolveCompany(context, input.company, input.domain);

  if (context.object === "companies") {
    return {
      outcome: company?.created === true ? "imported" : "merged",
      duplicate: false,
      deltas: {
        companies: { created: company?.created === true ? 1 : 0, merged: company?.merged === true ? 1 : 0 },
        people: { created: 0, merged: 0 },
        opportunities: { created: 0, merged: 0 },
      },
      index: () => {
        company?.index();
        for (const key of seenKeys) context.seenPeople.add(key);
      },
    };
  }

  const companyId = company?.id ?? null;
  const companyName = company?.name ?? input.company;
  const person = resolvePerson(context, input, companyId, companyName);

  const wantsOpportunity =
    context.object === "opportunities" || input.proofHook.length > 0 || input.icpScore !== null;
  const opportunity = wantsOpportunity ? resolveOpportunity(context, input, person.id, companyId) : null;

  const outcome: RowOutcome = person.created ? "imported" : "merged";
  return {
    outcome,
    duplicate: false,
    deltas: {
      companies: { created: company?.created === true ? 1 : 0, merged: company?.merged === true ? 1 : 0 },
      people: { created: person.created ? 1 : 0, merged: person.merged ? 1 : 0 },
      opportunities: {
        created: opportunity?.created === true ? 1 : 0,
        merged: opportunity?.merged === true ? 1 : 0,
      },
    },
    index: () => {
      company?.index();
      person.index();
      opportunity?.index();
      for (const key of seenKeys) context.seenPeople.add(key);
      context.seenPeople.add(`name:${normalizeName(fullName)}|${normalizeName(companyName)}`);
    },
  };
}

function addCounts(target: MutableCounts, delta: { readonly created: number; readonly merged: number }): void {
  target.created += delta.created;
  target.merged += delta.merged;
}

export function importCrmCsv(request: ImportRequest, deps: ImportDeps): ImportResult {
  const parsed = parseImportCsv(request.csvText);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const options = request.options ?? {};
  const mapping = options.mapping ?? mapHeaders(parsed.table.headers);
  const issues: ImportIssue[] = [];
  const entities: Record<ImportObject, MutableCounts> = {
    companies: { created: 0, merged: 0, failed: 0 },
    people: { created: 0, merged: 0, failed: 0 },
    opportunities: { created: 0, merged: 0, failed: 0 },
  };
  let imported = 0;
  let merged = 0;
  let skipped = 0;
  let failed = 0;

  if (parsed.table.truncated) {
    issues.push(
      issue(
        0,
        "csv",
        "",
        "",
        "ROWS_TRUNCATED",
        "warning",
        `Only the first ${IMPORT_LIMITS.rows} rows were imported.`,
      ),
    );
  }

  const context: ImportContext = {
    deps,
    index: buildIndex(deps.repositories),
    object: request.object,
    dedupe: options.dedupe ?? true,
    updateExisting: options.updateExisting ?? true,
    seenPeople: new Set(),
  };

  deps.db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of parsed.table.rows) {
      const rowIssues: ImportIssue[] = [];
      const input = readRow(row.cells, mapping, row.line, parsed.table.headers.length, rowIssues);
      if (!validateRow(request.object, input, row.line, rowIssues)) {
        failed += 1;
        entities[request.object].failed += 1;
        issues.push(...rowIssues);
        continue;
      }

      const savepoint = `import_row_${row.line}`;
      deps.db.exec(`SAVEPOINT ${savepoint}`);
      try {
        const result = applyRow(context, input);
        deps.db.exec(`RELEASE ${savepoint}`);

        if (result.duplicate) {
          skipped += 1;
          rowIssues.push(
            issue(
              row.line,
              "person",
              input.email.length > 0 ? "email" : "full_name",
              input.email.length > 0 ? input.email : input.fullName,
              "DUPLICATE",
              "warning",
              "Skipped: this contact is already in the CRM or earlier in the file.",
            ),
          );
        } else {
          if (result.outcome === "imported") imported += 1;
          else merged += 1;
          result.index();
          addCounts(entities.companies, result.deltas.companies);
          addCounts(entities.people, result.deltas.people);
          addCounts(entities.opportunities, result.deltas.opportunities);
        }
        issues.push(...rowIssues);
      } catch (error) {
        deps.db.exec(`ROLLBACK TO ${savepoint}`);
        deps.db.exec(`RELEASE ${savepoint}`);
        failed += 1;
        entities[request.object].failed += 1;
        issues.push(
          issue(
            row.line,
            request.object === "companies" ? "company" : request.object === "people" ? "person" : "opportunity",
            "",
            input.email.length > 0 ? input.email : input.fullName,
            "WRITE_FAILED",
            "error",
            error instanceof Error ? error.message : "The row could not be written.",
          ),
        );
        issues.push(...rowIssues);
      }
    }
    deps.db.exec("COMMIT");
  } catch (error) {
    deps.db.exec("ROLLBACK");
    throw error;
  }

  const report: ImportReport = {
    object: request.object,
    rows: parsed.table.rows.length,
    imported,
    merged,
    skipped,
    failed,
    truncated: parsed.table.truncated,
    entities,
    issues,
  };
  return { ok: true, report };
}
