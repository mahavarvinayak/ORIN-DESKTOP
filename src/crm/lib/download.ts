import { copyText } from "@/lib/copy-text";

import { crmClient, type CrmExportObject } from "../api/client";

/** Fetches one object's CSV from the server and hands it to the browser as a file download. */
export async function downloadCsv(object: CrmExportObject): Promise<string> {
  const csv = await crmClient.exportCsv(object);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `crm-${object}.csv`;
    anchor.rel = "noopener";
    anchor.click();
  } finally {
    URL.revokeObjectURL(url);
  }
  return csv;
}

/** Copies tab-separated rows (formula-safe, no BOM) for 1-click paste into Google Sheets. */
export async function copyForSheets(object: CrmExportObject): Promise<string> {
  const tsv = await crmClient.exportTsv(object);
  await copyText(tsv);
  return tsv;
}
