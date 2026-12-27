import Papa from "papaparse";

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

export interface ColumnMapping {
  date: string | null;
  merchant: string | null;
  /** Single signed amount column, e.g. "Amount". Mutually exclusive with debit/credit. */
  amount: string | null;
  /** Separate debit/credit columns, e.g. Chase/Amex-style exports. */
  debit: string | null;
  credit: string | null;
}

const CANDIDATES: Record<keyof ColumnMapping, string[]> = {
  date: ["date", "posted date", "transaction date", "posting date"],
  // "merchant" before "description": when a file has both (Apple Card does —
  // "Merchant" is the cleaned name, "Description" the noisy raw string),
  // the cleaner one makes a better key for category_rules matching.
  merchant: ["merchant", "description", "name", "payee", "original description"],
  amount: ["amount", "transaction amount", "amount (usd)"],
  debit: ["debit", "withdrawal", "amount debit"],
  credit: ["credit", "deposit", "amount credit"],
};

// Recognized header words, used only to locate the real header row — not to
// map columns (that's CANDIDATES, via guessMapping below).
const HEADER_HINTS = new Set([
  ...Object.values(CANDIDATES).flat(),
  "balance",
  "running balance",
  "running bal.",
  "type",
  "category",
  "memo",
  "reference",
  "check number",
]);

/**
 * Some bank exports (Bank of America's "Spreadsheet" download among them)
 * open with a summary block — beginning balance, total credits/debits —
 * before the real transaction table starts. Scan the first ~25 rows for the
 * one that looks most like an actual header instead of assuming row 1 is it.
 */
export function findHeaderRowIndex(rows: string[][]): number {
  let bestIndex = 0;
  let bestScore = 0;
  const scanLimit = Math.min(rows.length, 25);
  for (let i = 0; i < scanLimit; i++) {
    const score = rows[i].filter((cell) => HEADER_HINTS.has(cell.trim().toLowerCase())).length;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return bestScore >= 2 ? bestIndex : 0;
}

export function parseCsvFile(file: File): Promise<ParsedCsv> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      header: false,
      skipEmptyLines: true,
      complete: (result) => {
        const rawRows = result.data;
        if (rawRows.length === 0) {
          resolve({ headers: [], rows: [] });
          return;
        }

        const headerIdx = findHeaderRowIndex(rawRows);
        const headers = rawRows[headerIdx].map((h) => h.trim());
        const rows = rawRows.slice(headerIdx + 1).map((row) => {
          const record: Record<string, string> = {};
          headers.forEach((h, i) => {
            record[h] = (row[i] ?? "").trim();
          });
          return record;
        });

        resolve({ headers, rows });
      },
      error: reject,
    });
  });
}

function bestMatch(headers: string[], candidates: string[]): string | null {
  const lower = headers.map((h) => h.toLowerCase().trim());
  for (const candidate of candidates) {
    const idx = lower.indexOf(candidate);
    if (idx !== -1) return headers[idx];
  }
  return null;
}

/** Best-effort column guess. Banks all name these differently — the import UI lets you override any of it. */
export function guessMapping(headers: string[]): ColumnMapping {
  return {
    date: bestMatch(headers, CANDIDATES.date),
    merchant: bestMatch(headers, CANDIDATES.merchant),
    amount: bestMatch(headers, CANDIDATES.amount),
    debit: bestMatch(headers, CANDIDATES.debit),
    credit: bestMatch(headers, CANDIDATES.credit),
  };
}

export interface ImportedTransaction {
  posted_date: string; // ISO yyyy-mm-dd
  merchant: string;
  amount: number; // negative = expense, positive = income
  account_id: string;
  source: "csv" | "pdf" | "xlsx";
  source_ref: string;
}

/** Small deterministic hash (FNV-1a) — good enough for de-dupe, not a security boundary. */
export function stableRef(...parts: string[]): string {
  let hash = 0x811c9dc5;
  for (const part of parts.join("|")) {
    hash ^= part.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function normalizeDate(raw: string): string | null {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * amountSign: most bank exports list expenses as negative already ("as-is").
 * Some (notably a few credit card exports) list spend as positive and
 * payments/credits as negative — "flip" inverts every single-amount row.
 */
export function rowsToTransactions(
  rows: Record<string, string>[],
  mapping: ColumnMapping,
  accountId: string,
  amountSign: "as-is" | "flip" = "as-is",
  source: "csv" | "xlsx" = "csv",
): { transactions: ImportedTransaction[]; skipped: number } {
  const transactions: ImportedTransaction[] = [];
  let skipped = 0;

  for (const row of rows) {
    const dateRaw = mapping.date ? row[mapping.date] : null;
    const merchant = mapping.merchant ? row[mapping.merchant]?.trim() : null;
    const date = dateRaw ? normalizeDate(dateRaw) : null;

    let amount: number | null = null;
    if (mapping.amount) {
      const raw = parseFloat((row[mapping.amount] ?? "").replace(/[$,]/g, ""));
      if (!Number.isNaN(raw)) amount = amountSign === "flip" ? -raw : raw;
    } else if (mapping.debit || mapping.credit) {
      const debit = parseFloat((row[mapping.debit ?? ""] ?? "0").replace(/[$,]/g, "")) || 0;
      const credit = parseFloat((row[mapping.credit ?? ""] ?? "0").replace(/[$,]/g, "")) || 0;
      amount = credit - debit;
    }

    if (!date || !merchant || amount === null || Number.isNaN(amount)) {
      skipped += 1;
      continue;
    }

    transactions.push({
      posted_date: date,
      merchant,
      amount,
      account_id: accountId,
      source,
      source_ref: stableRef(accountId, date, merchant, amount.toFixed(2)),
    });
  }

  return { transactions, skipped };
}
