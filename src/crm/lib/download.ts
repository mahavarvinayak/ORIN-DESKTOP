import { crmClient, type CrmObject } from "../api/client";

/** Fetches one object's CSV from the server and hands it to the browser as a file download. */
export async function downloadCsv(object: CrmObject): Promise<string> {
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
