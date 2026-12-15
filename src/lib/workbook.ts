import { read } from "xlsx";
import { readSheets, type SheetData } from "./xlsx-sheets";

const INITIAL_ROWS = 200;
const MAX_ROWS = 5_000;

export async function readWorkbook(
  bytes: Uint8Array,
  emit: (message: { sheets: SheetData[]; partial: boolean }) => void,
): Promise<void> {
  const preview = read(bytes, { type: "array", sheetRows: INITIAL_ROWS + 1 });
  emit({ sheets: readSheets(preview, INITIAL_ROWS), partial: true });
  const full = read(bytes, { type: "array", sheetRows: MAX_ROWS + 1 });
  emit({ sheets: readSheets(full, MAX_ROWS), partial: false });
}
