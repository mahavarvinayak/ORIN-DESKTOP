/** CSV import for the CRM: parsing, header mapping and row validation. */

export const CSV_MAX_ROWS = 5000;

export interface CsvRow {
  /** 1-based physical line the record starts on. */
  line: number;
  cells: string[];
}

export interface CsvTable {
  headers: string[];
  rows: CsvRow[];
  /** Data rows dropped because they passed the row limit. */
  truncated: boolean;
}

export type CsvParseResult = { ok: true; table: CsvTable } | { ok: false; error: string };

export interface CsvParseOptions {
  maxRows?: number;
}

/** RFC 4180-ish: quoted fields (with "" escapes and newlines), LF or CRLF, BOM stripped. */
export function parseCsv(text: string, options: CsvParseOptions = {}): CsvParseResult {
  const maxRows = options.maxRows ?? CSV_MAX_ROWS;
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  let index = 0;

  const finishRow = () => {
    cells.push(field);
    field = "";
    if (!cells.every((cell) => cell.trim() === "")) rows.push({ line: recordLine, cells });
    cells = [];
    recordLine = line;
  };

  while (index < input.length) {
    const char = input[index];
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      if (char === "\r") {
        if (input[index + 1] === "\n") index += 1;
        field += "\n";
        line += 1;
        index += 1;
        continue;
      }
      if (char === "\n") {
        field += "\n";
        line += 1;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }
    if (char === '"' && field.length === 0) {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === ",") {
      cells.push(field);
      field = "";
      index += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      line += 1;
      finishRow();
      index += 1;
      continue;
    }
    field += char;
    index += 1;
  }

  if (field.length > 0 || cells.length > 0) finishRow();

  if (rows.length === 0) return { ok: false, error: "The CSV is empty." };

  const headerRow = rows[0];
  if (!headerRow) return { ok: false, error: "The CSV is empty." };
  const headers = [...headerRow.cells];
  while (headers.length > 0 && (headers[headers.length - 1] ?? "").trim() === "") headers.pop();
  if (headers.every((header) => header.trim() === "")) {
    return { ok: false, error: "The CSV has no header row." };
  }

  const dataRows = rows.slice(1);
  return {
    ok: true,
    table: {
      headers: headers.map((header) => header.trim()),
      rows: dataRows.slice(0, maxRows),
      truncated: dataRows.length > maxRows,
    },
  };
}

// Field mapping ---------------------------------------------------------------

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

export const IMPORT_FIELD_LABELS: Readonly<Record<ImportField, string>> = {
  full_name: "Full name",
  email: "Email",
  company: "Company",
  domain: "Company domain",
  title: "Title",
  location: "Location",
  linkedin_url: "LinkedIn URL",
  proof_hook: "Proof hook",
  icp_score: "ICP score",
};

const HEADER_ALIASES: Readonly<Record<string, ImportField>> = {
  "full name": "full_name",
  name: "full_name",
  contact: "full_name",
  "contact name": "full_name",
  person: "full_name",
  email: "email",
  "email address": "email",
  "e mail": "email",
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
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function resolveHeader(raw: string): ImportField | null {
  return HEADER_ALIASES[normalizeHeader(raw)] ?? null;
}

export type HeaderMapping = Partial<Record<ImportField, number>>;

export interface HeaderMapResult {
  mapping: HeaderMapping;
  recognized: ImportField[];
  unmapped: string[];
}

export function mapHeaders(headers: readonly string[]): HeaderMapResult {
  const mapping: HeaderMapping = {};
  const recognized: ImportField[] = [];
  const unmapped: string[] = [];
  headers.forEach((header, index) => {
    const field = resolveHeader(header);
    if (field === null) {
      if (header.trim().length > 0) unmapped.push(header);
      return;
    }
    if (mapping[field] === undefined) {
      mapping[field] = index;
      recognized.push(field);
    }
  });
  return { mapping, recognized, unmapped };
}

// Row validation --------------------------------------------------------------

export type ImportEntity = "company" | "person" | "opportunity" | "csv";
export type ImportSeverity = "error" | "warning";

export interface ImportIssue {
  row: number;
  entity: ImportEntity;
  field: string;
  value: string;
  code: string;
  severity: ImportSeverity;
  message: string;
}

export interface ImportRecord {
  row: number;
  full_name: string;
  email: string;
  company: string;
  domain: string;
  title: string;
  location: string;
  linkedin_url: string;
  proof_hook: string;
  icp_score: number | null;
}

export interface ImportCounts {
  rows: number;
  importable: number;
  duplicates: number;
  errors: number;
  warnings: number;
}

export interface ImportPreview {
  records: ImportRecord[];
  issues: ImportIssue[];
  counts: ImportCounts;
}

export interface ImportPreviewOptions {
  existingKeys?: ReadonlySet<string>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeDomain(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return "";
  const withoutProtocol = trimmed.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const host = withoutProtocol.split(/[/?#]/)[0] ?? "";
  return host.replace(/^www\./, "").replace(/\.$/, "");
}

export function dedupeKey(email: string, fullName: string, company: string): string {
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail.length > 0) return `email:${normalizedEmail}`;
  return `name:${fullName.trim().toLowerCase()}|${company.trim().toLowerCase()}`;
}

function displayName(fullName: string, email: string): string {
  if (fullName.length > 0) return fullName;
  const local = email.split("@")[0] ?? "";
  return local.length > 0 ? local : email;
}

export function buildImportPreview(
  table: CsvTable,
  mapping: HeaderMapping,
  options: ImportPreviewOptions = {},
): ImportPreview {  const issues: ImportIssue[] = [];
  const records: ImportRecord[] = [];
  const seen = new Set(options.existingKeys ?? []);
  let duplicates = 0;

  const cell = (row: CsvRow, field: ImportField): string => {
    const column = mapping[field];
    return column === undefined ? "" : (row.cells[column] ?? "").trim();
  };

  for (const row of table.rows) {
    if (row.cells.length > table.headers.length) {
      issues.push({
        row: row.line,
        entity: "person",
        field: "",
        value: String(row.cells.length),
        code: "EXTRA_COLUMNS",
        severity: "warning",
        message: "This row has more values than the header row; the extra values are ignored.",
      });
    }

    const email = cell(row, "email").toLowerCase();
    const fullName = displayName(cell(row, "full_name"), email);
    const company = cell(row, "company");
    const domain = normalizeDomain(cell(row, "domain"));

    if (fullName.length === 0 && email.length === 0) {
      issues.push({
        row: row.line,
        entity: "person",
        field: "full_name",
        value: "",
        code: "MISSING_IDENTITY",
        severity: "error",
        message: "A row needs a name or an email.",
      });
      continue;
    }

    if (email.length > 0 && !EMAIL_PATTERN.test(email)) {
      issues.push({
        row: row.line,
        entity: "person",
        field: "email",
        value: email,
        code: "INVALID_EMAIL",
        severity: "error",
        message: `"${email}" is not a valid email address.`,
      });
      continue;
    }

    const rawScore = cell(row, "icp_score");
    let icpScore: number | null = null;
    if (rawScore.length > 0) {
      const parsed = Number(rawScore);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 100) {
        icpScore = parsed;
      } else {
        issues.push({
          row: row.line,
          entity: "opportunity",
          field: "icp_score",
          value: rawScore,
          code: "INVALID_SCORE",
          severity: "warning",
          message: "ICP score must be a whole number from 0 to 100; it is ignored.",
        });
      }
    }

    const key = dedupeKey(email, fullName, company || domain);
    if (seen.has(key)) {
      duplicates += 1;
      issues.push({
        row: row.line,
        entity: "person",
        field: email.length > 0 ? "email" : "full_name",
        value: email.length > 0 ? email : fullName,
        code: "DUPLICATE",
        severity: "warning",
        message: "Skipped: this contact is already in the CRM or earlier in the file.",
      });
      continue;
    }
    seen.add(key);

    records.push({
      row: row.line,
      full_name: fullName,
      email,
      company,
      domain,
      title: cell(row, "title"),
      location: cell(row, "location"),
      linkedin_url: cell(row, "linkedin_url"),
      proof_hook: cell(row, "proof_hook"),
      icp_score: icpScore,
    });
  }

  return {
    records,
    issues,
    counts: {
      rows: table.rows.length,
      importable: records.length,
      duplicates,
      errors: issues.filter((issue) => issue.severity === "error").length,
      warnings: issues.filter((issue) => issue.severity === "warning").length,
    },
  };
}

// Server import/export -------------------------------------------------------

export const IMPORT_OBJECTS = ["companies", "people", "opportunities"] as const;
export type ImportObject = (typeof IMPORT_OBJECTS)[number];

const IMPORT_OBJECT_SET: ReadonlySet<string> = new Set(IMPORT_OBJECTS);

export function isImportObject(value: string): value is ImportObject {
  return IMPORT_OBJECT_SET.has(value);
}

/** What one entity did during an import, as `POST /api/crm/import` reports it. */
export interface ImportEntityCount {
  created: number;
  merged: number;
  failed: number;
}

/** The server's answer to an import: row totals, per-entity counts and every issue. */
export interface ImportReport {
  object: ImportObject;
  rows: number;
  imported: number;
  merged: number;
  skipped: number;
  failed: number;
  truncated: boolean;
  entities: Record<ImportObject, ImportEntityCount>;
  issues: ImportIssue[];
}

export interface CrmImportOptions {
  mapping?: HeaderMapping;
  dedupe?: boolean;
  updateExisting?: boolean;
}

export interface CrmImportRequest {
  object: ImportObject;
  csvText: string;
  options?: CrmImportOptions;
}

