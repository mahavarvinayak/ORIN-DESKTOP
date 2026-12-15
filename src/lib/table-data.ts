import Papa from "papaparse";
import type { TextTable } from "./table-helpers";

export function parseTableFile(text: string, delimiter: "," | "\t"): TextTable {
  const parsed = Papa.parse<string[]>(text, {
    delimiter,
    skipEmptyLines: "greedy",
  });
  const rows = (parsed.data ?? []).map((row) =>
    Array.isArray(row) ? row.map((cell) => String(cell ?? "")) : [String(row ?? "")],
  );
  if (rows.length === 0) return { headers: [], rows: [] };
  const [headers = [], ...body] = rows;
  return { headers, rows: body };
}
