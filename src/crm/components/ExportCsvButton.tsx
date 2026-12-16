import { useState } from "react";

import { Check, Download, Table2 } from "lucide-react";

import { crmApiError, type CrmExportObject } from "../api/client";
import { copyForSheets, downloadCsv } from "../lib/download";

export interface ExportCsvButtonProps {
  object: CrmExportObject;
  label?: string;
  showCopySheets?: boolean;
}

/** Downloads one CRM object as CSV and optionally copies TSV ready to paste into Google Sheets. */
export function ExportCsvButton({
  object,
  label = "Export CSV",
  showCopySheets = true,
}: ExportCsvButtonProps) {
  const [busy, setBusy] = useState<"csv" | "tsv" | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCsv = async (): Promise<void> => {
    setBusy("csv");
    setError(null);
    try {
      await downloadCsv(object);
    } catch (cause) {
      setError(crmApiError(cause).message);
    } finally {
      setBusy(null);
    }
  };

  const runCopy = async (): Promise<void> => {
    setBusy("tsv");
    setError(null);
    try {
      await copyForSheets(object);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch (cause) {
      setError(crmApiError(cause).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        className="ui-button ui-button-sm"
        disabled={busy !== null}
        onClick={() => void runCsv()}
      >
        <Download size={14} aria-hidden="true" />
        {busy === "csv" ? "Exporting…" : label}
      </button>
      {showCopySheets ? (
        <button
          type="button"
          className="ui-button ui-button-sm"
          disabled={busy !== null}
          title="Copy tab-separated rows to paste directly into Google Sheets"
          onClick={() => void runCopy()}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Table2 size={14} aria-hidden="true" />}
          {busy === "tsv" ? "Copying…" : copied ? "Copied!" : "Copy for Sheets"}
        </button>
      ) : null}
      {error !== null ? (
        <span role="alert" className="text-[12px] text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
