import { findHeaderRowIndex, type ParsedCsv } from "@/lib/csv-import";

export interface ParsedXlsx {
  sheetNames: string[];
  sheetsByName: Record<string, ParsedCsv>;
  /** The sheet with the most data rows — the reasonable default when a workbook has several sheets. */
  bestSheetName: string;
}

/**
 * Converts one Excel cell to the same string shape a CSV cell already
 * arrives in, so the rest of the import pipeline (header detection, column
 * mapping, `rowsToTransactions`) never has to know it came from a workbook.
 * Dates come back from the parser as real `Date` objects — formatted with
 * UTC getters, not `toLocaleDateString`, since Excel's serial dates carry no
 * timezone and a local-time read can shift the day near midnight.
 */
function cellToString(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    const d = String(value.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).trim();
}

/** Turns one sheet's raw cell grid into the same `{headers, rows}` shape `parseCsvFile` produces. */
function sheetToParsedCsv(rawGrid: unknown[][]): ParsedCsv {
  const rows = rawGrid.map((row) => row.map(cellToString));
  const nonEmptyRows = rows.filter((row) => row.some((cell) => cell !== ""));
  if (nonEmptyRows.length === 0) return { headers: [], rows: [] };

  const headerIdx = findHeaderRowIndex(nonEmptyRows);
  const headers = nonEmptyRows[headerIdx];
  const dataRows = nonEmptyRows.slice(headerIdx + 1).map((row) => {
    const record: Record<string, string> = {};
    headers.forEach((h, i) => {
      record[h] = row[i] ?? "";
    });
    return record;
  });
  return { headers, rows: dataRows };
}

/** Shared by the /api/parse-xlsx-statement route — the actual .xlsx parsing library only runs server-side. */
export function sheetsToParsedXlsx(sheets: { sheet: string; data: unknown[][] }[]): ParsedXlsx {
  const sheetsByName: Record<string, ParsedCsv> = {};
  let bestSheetName = sheets[0]?.sheet ?? "";
  let bestRowCount = -1;

  for (const { sheet, data } of sheets) {
    const parsed = sheetToParsedCsv(data);
    sheetsByName[sheet] = parsed;
    if (parsed.rows.length > bestRowCount) {
      bestRowCount = parsed.rows.length;
      bestSheetName = sheet;
    }
  }

  return { sheetNames: sheets.map((s) => s.sheet), sheetsByName, bestSheetName };
}
