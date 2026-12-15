import { useEffect, useMemo, useState, type ChangeEvent } from "react";

import { ArrowLeft, CheckCircle2, Upload, X } from "lucide-react";

import { crmApiError, crmClient } from "../api/client";
import { useCrmList } from "../hooks/useCrmList";
import {
  CSV_MAX_ROWS,
  IMPORT_FIELDS,
  IMPORT_FIELD_LABELS,
  buildImportPreview,
  dedupeKey,
  mapHeaders,
  parseCsv,
  type CsvTable,
  type HeaderMapping,
  type ImportField,
  type ImportObject,
  type ImportPreview,
  type ImportReport,
} from "../lib/csv";
import { ImportErrorTable } from "./ImportErrorTable";

type Step = "upload" | "map" | "preview" | "result";

export interface ImportCsvDialogProps {
  open: boolean;
  object?: ImportObject;
  onClose: () => void;
  /** Called after a run so the page can refresh its lists. */
  onImported?: () => void;
  className?: string;
}

const STEP_LABELS: Readonly<Record<Step, string>> = {
  upload: "Choose a file or paste rows",
  map: "Match columns to CRM fields",
  preview: "Review before importing",
  result: "Import summary",
};

const FIELD_CLASS =
  "mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-1.5 text-[13px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

const EMPTY_COUNT = { created: 0, merged: 0, failed: 0 } as const;

function failedReport(object: ImportObject, cause: unknown): ImportReport {
  const error = crmApiError(cause);
  return {
    object,
    rows: 0,
    imported: 0,
    merged: 0,
    skipped: 0,
    failed: 0,
    truncated: false,
    entities: {
      companies: { ...EMPTY_COUNT },
      people: { ...EMPTY_COUNT },
      opportunities: { ...EMPTY_COUNT },
    },
    issues: [
      {
        row: 0,
        entity: "csv",
        field: "",
        value: "",
        code: error.status > 0 ? `HTTP_${error.status}` : "IMPORT_FAILED",
        severity: "error",
        message: error.message,
      },
    ],
  };
}

/** Upload a CSV, map its columns, review the rows, then import them on the server. */
export function ImportCsvDialog({ open, object = "people", onClose, onImported, className }: ImportCsvDialogProps) {
  const peopleList = useCrmList("people", { enabled: open });
  const companyList = useCrmList("companies", { enabled: open });
  const people = peopleList.items;
  const companies = companyList.items;

  const [step, setStep] = useState<Step>("upload");
  const [fileName, setFileName] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [table, setTable] = useState<CsvTable | null>(null);
  const [unmappedHeaders, setUnmappedHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<HeaderMapping>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [summary, setSummary] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep("upload");
    setFileName(null);
    setText("");
    setParseError(null);
    setTable(null);
    setUnmappedHeaders([]);
    setMapping({});
    setPreview(null);
    setSummary(null);
    setBusy(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const companyNameById = useMemo(
    () => new Map(companies.map((company) => [company.id, company.name])),
    [companies],
  );

  const existingKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const person of people) {
      const companyName = person.company_id
        ? (companyNameById.get(person.company_id) ?? "")
        : "";
      keys.add(dedupeKey(person.email, person.full_name, companyName));
    }
    return keys;
  }, [people, companyNameById]);

  const loadText = (content: string, name: string | null) => {
    setFileName(name);
    setText(content);
    setParseError(null);
    const parsed = parseCsv(content);
    if (!parsed.ok) {
      setTable(null);
      setParseError(parsed.error);
      return;
    }
    if (parsed.table.rows.length === 0) {
      setTable(null);
      setParseError("The CSV has a header but no data rows.");
      return;
    }
    const mapped = mapHeaders(parsed.table.headers);
    setTable(parsed.table);
    setMapping(mapped.mapping);
    setUnmappedHeaders(mapped.unmapped);
    setStep("map");
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    void file.text().then((content) => loadText(content, file.name));
  };

  const setFieldColumn = (field: ImportField, value: string) => {
    setMapping((current) => {
      const next: HeaderMapping = { ...current };
      if (value === "") delete next[field];
      else next[field] = Number(value);
      return next;
    });
  };

  const openPreview = () => {
    if (!table) return;
    setPreview(buildImportPreview(table, mapping, { existingKeys }));
    setStep("preview");
  };

  const runImport = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const report = await crmClient.importCsv({ object, csvText: text, options: { mapping } });
      setSummary(report);
      onImported?.();
    } catch (cause) {
      setSummary(failedReport(object, cause));
    } finally {
      setStep("result");
      setBusy(false);
    }
  };

  if (!open) return null;

  const canPreview =
    table !== null && (mapping.full_name !== undefined || mapping.email !== undefined);
  const counts = preview?.counts;
  const createdPeople = summary?.entities.people.created ?? 0;
  const createdCompanies = summary?.entities.companies.created ?? 0;
  const createdOpportunities = summary?.entities.opportunities.created ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 min-[700px]:p-8"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-csv-title"
        aria-busy={busy || undefined}
        className={
          className ??
          "w-full max-w-[860px] rounded-2xl border border-hairline/50 bg-panel shadow-2xl"
        }
      >
        <header className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <h2
              id="import-csv-title"
              className="text-[20px] font-semibold tracking-[-0.01em] text-ink"
            >
              Import CSV
            </h2>
            <p className="mt-0.5 text-[12px] text-ink-tertiary">
              {STEP_LABELS[step]}
              {fileName ? ` · ${fileName}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import"
            className="ui-button ui-button-sm"
            disabled={busy}
          >
            <X size={14} aria-hidden="true" />
            Close
          </button>
        </header>

        <div className="px-5 py-4">
          {step === "upload" ? (
            <div className="space-y-4">
              <label className="block">
                <span className="text-[13px] font-medium text-ink">CSV file</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={onFileChange}
                  className="mt-1 block w-full text-[13px] text-ink-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-raised file:px-3 file:py-1.5 file:text-[13px] file:font-medium file:text-ink"
                />
              </label>
              <label className="block">
                <span className="text-[13px] font-medium text-ink">Or paste CSV</span>
                <textarea
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={8}
                  placeholder="name,email,company,domain,proof_hook,icp_score"
                  className={`${FIELD_CLASS} font-mono text-[12px]`}
                />
              </label>
              {parseError ? (
                <p role="alert" className="text-[12px] text-danger">
                  {parseError}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12px] text-ink-tertiary">
                  Up to {CSV_MAX_ROWS.toLocaleString()} rows. Quoted fields, CRLF and a BOM are
                  handled.
                </p>
                <button
                  type="button"
                  className="ui-button ui-button-sm"
                  disabled={text.trim().length === 0}
                  onClick={() => loadText(text, fileName)}
                >
                  <Upload size={14} aria-hidden="true" />
                  Continue
                </button>
              </div>
            </div>
          ) : null}

          {step === "map" && table ? (
            <div className="space-y-4">
              <div className="grid gap-3 min-[700px]:grid-cols-2">
                {IMPORT_FIELDS.map((field) => (
                  <label key={field} className="block">
                    <span className="text-[13px] font-medium text-ink">
                      {IMPORT_FIELD_LABELS[field]}
                    </span>
                    <select
                      value={mapping[field] ?? ""}
                      onChange={(event) => setFieldColumn(field, event.target.value)}
                      className={FIELD_CLASS}
                    >
                      <option value="">Ignore</option>
                      {table.headers.map((header, index) => (
                        <option key={`${header}-${index}`} value={index}>
                          {header.length > 0 ? header : `Column ${index + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {unmappedHeaders.length > 0 ? (
                <p className="text-[12px] text-ink-tertiary">
                  Ignored columns: {unmappedHeaders.join(", ")}
                </p>
              ) : null}
              {!canPreview ? (
                <p className="text-[12px] text-warning">
                  Map a name or email column to continue.
                </p>
              ) : null}
              {table.truncated ? (
                <p className="text-[12px] text-warning">
                  Only the first {CSV_MAX_ROWS.toLocaleString()} rows will be imported.
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className="ui-button ui-button-sm"
                  onClick={() => setStep("upload")}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Back
                </button>
                <button
                  type="button"
                  className="ui-button ui-button-sm"
                  disabled={!canPreview}
                  onClick={openPreview}
                >
                  Preview
                </button>
              </div>
            </div>
          ) : null}

          {step === "preview" && preview && counts ? (
            <div className="space-y-4">
              <p className="text-[13px] text-ink-secondary">
                {counts.rows} rows · <strong className="text-ink">{counts.importable}</strong> ready ·{" "}
                {counts.duplicates} duplicates · {counts.errors} errors · {counts.warnings} warnings
              </p>
              {preview.issues.length > 0 ? (
                <ImportErrorTable issues={preview.issues} maxRows={20} />
              ) : null}
              {preview.records.length > 0 ? (
                <div className="rounded-xl border border-hairline bg-card">
                  <p className="border-b border-hairline px-3 py-2 text-[12px] font-medium text-ink-secondary">
                    First records
                  </p>
                  <ul className="divide-y divide-hairline">
                    {preview.records.slice(0, 5).map((record) => (
                      <li key={record.row} className="flex flex-wrap gap-x-2 px-3 py-2 text-[12px]">
                        <span className="font-medium text-ink">{record.full_name}</span>
                        <span className="text-ink-tertiary">{record.email || "no email"}</span>
                        <span className="text-ink-tertiary">
                          {record.company || record.domain || "no company"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className="ui-button ui-button-sm"
                  disabled={busy}
                  onClick={() => setStep("map")}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Back
                </button>
                <button
                  type="button"
                  className="ui-button ui-button-sm"
                  disabled={busy || counts.importable === 0}
                  onClick={() => void runImport()}
                >
                  {busy
                    ? "Importing…"
                    : `Import ${counts.importable} record${counts.importable === 1 ? "" : "s"}`}
                </button>
              </div>
            </div>
          ) : null}

          {step === "result" && summary ? (
            <div className="space-y-4">
              <p role="status" className="flex items-start gap-1.5 text-[13px] text-ink">
                <CheckCircle2 size={15} aria-hidden="true" className="mt-px shrink-0 text-success" />
                Created {createdPeople} {createdPeople === 1 ? "person" : "people"},{" "}
                {createdCompanies} {createdCompanies === 1 ? "company" : "companies"} and{" "}
                {createdOpportunities}{" "}
                {createdOpportunities === 1 ? "opportunity" : "opportunities"}.
              </p>
              <p className="text-[12px] text-ink-tertiary">
                {summary.rows} rows · {summary.imported} imported · {summary.merged} merged ·{" "}
                {summary.skipped} skipped · {summary.failed} failed
              </p>
              {summary.issues.length > 0 ? (
                <div className="space-y-2">
                  {summary.failed > 0 ? (
                    <p className="text-[13px] font-medium text-danger">
                      {summary.failed} record{summary.failed === 1 ? "" : "s"} failed
                    </p>
                  ) : null}
                  <ImportErrorTable issues={summary.issues} maxRows={20} />
                </div>
              ) : null}
              <div className="flex justify-end">
                <button type="button" className="ui-button ui-button-sm" onClick={onClose}>
                  Done
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
