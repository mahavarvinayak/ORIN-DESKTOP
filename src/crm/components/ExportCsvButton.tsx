import { useState } from "react";

import { Download } from "lucide-react";

import { crmApiError, type CrmObject } from "../api/client";
import { downloadCsv } from "../lib/download";

export interface ExportCsvButtonProps {
  object: CrmObject;
  label?: string;
}

/** Downloads one CRM object as CSV; a refusal from the server is shown beside the button. */
export function ExportCsvButton({ object, label = "Export CSV" }: ExportCsvButtonProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await downloadCsv(object);
    } catch (cause) {
      setError(crmApiError(cause).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className="ui-button ui-button-sm"
        disabled={busy}
        onClick={() => void run()}
      >
        <Download size={14} aria-hidden="true" />
        {busy ? "Exporting…" : label}
      </button>
      {error !== null ? (
        <span role="alert" className="text-[12px] text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
