// Server-only (pdf-parse needs Node APIs) — see /api/parse-pdf-statement.
//
// Two statement layouts, both Goldman Sachs Bank USA and both verified
// against real statements: Apple Savings (parseAppleSavingsStatement) and
// Apple Card (parseAppleCardStatement, further down). If either layout ever
// changes, it needs re-verifying against a real file, the same way the CSV
// importer's column-guessing was tuned against real exports, not assumed.

export interface PdfStatementTransaction {
  posted_date: string; // ISO yyyy-mm-dd
  merchant: string;
  amount: number; // negative = expense, positive = income
}

export interface PdfStatementResult {
  transactions: PdfStatementTransaction[];
  statementBalance: number | null;
  statementBalanceLabel: string | null; // "Closing Balance" or "Ending Balance" — which one matched
}

const DOLLAR = /\$?([\d,]+\.\d{2})/;
// "05/07/2026 ACH Online transfer from EXAMPLE BANK N.A. ********1234 $500.00 $10,500.00"
const ROW_RE = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+\$([\d,]+\.\d{2})(?:\s+\$([\d,]+\.\d{2}))?$/;

function toNumber(raw: string): number {
  return parseFloat(raw.replace(/,/g, ""));
}

function toIsoDate(mmddyyyy: string): string {
  const [m, d, y] = mmddyyyy.split("/");
  return `${y}-${m}-${d}`;
}

/**
 * Amounts print unsigned in this statement format — there's no confirmed
 * example of how a withdrawal would look, since the one real statement
 * available so far had none (Withdrawals: $0.00). Rather than guess a sign
 * convention, every row's signed amount is derived from the balance delta
 * (current balance − running balance), which is correct regardless of how
 * the "Amount" column itself is printed.
 */
export function parseAppleSavingsStatement(text: string): PdfStatementResult {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^--\s*\d+ of \d+\s*--$/.test(l));

  const transactions: PdfStatementTransaction[] = [];
  let runningBalance: number | null = null;

  for (const line of lines) {
    if (/Opening Balance/.test(line)) {
      const m = line.match(DOLLAR);
      if (m) runningBalance = toNumber(m[1]);
      continue;
    }

    const rowMatch = line.match(ROW_RE);
    if (rowMatch) {
      const [, dateRaw, description, , balanceRaw] = rowMatch;
      if (balanceRaw && runningBalance !== null) {
        const newBalance = toNumber(balanceRaw);
        const signedAmount = Math.round((newBalance - runningBalance) * 100) / 100;
        transactions.push({
          posted_date: toIsoDate(dateRaw),
          merchant: description.trim(),
          amount: signedAmount,
        });
        runningBalance = newBalance;
      }
    }
  }

  let statementBalance: number | null = null;
  let statementBalanceLabel: string | null = null;
  const closing = text.match(/Closing Balance\s*\$?([\d,]+\.\d{2})/);
  const ending = text.match(/Ending Balance[^$\n]*\$?([\d,]+\.\d{2})/);
  if (closing) {
    statementBalance = toNumber(closing[1]);
    statementBalanceLabel = "Closing Balance";
  } else if (ending) {
    statementBalance = toNumber(ending[1]);
    statementBalanceLabel = "Ending Balance";
  }

  return { transactions, statementBalance, statementBalanceLabel };
}

// --- Apple Card (Goldman Sachs) monthly statements -------------------------
//
// Verified against real statements. Transactions sit in two tables:
//   Payments      "09/28/2026 ACH Deposit Internet transfer from … 1234 -$25.00"
//   Transactions  "09/12/2026 CINEMA 0123 ONLINE 100 MAIN ST … USA 1% $0.25 $25.00"
//                  (date, description, Daily Cash % and $, then the amount)
// A Daily Cash note can follow a row on its own line ("3% Daily Cash at Uber
// 1% $0.20"); it has no date, so it's skipped. Only rows inside those two
// tables are read: an Apple Card Monthly Installments table hasn't been seen
// in a real statement yet, so it isn't guessed at.
//
// Signs follow how Apple Card rows are stored everywhere else: a purchase is
// negative and a payment or return positive. The printed amount is the
// opposite (charges positive, payments "-$"). The saved balance is the
// statement's Total Balance as money owed, so it's negative.

const CARD_PAYMENT_RE = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(-?)\$([\d,]+\.\d{2})$/;
const CARD_TX_RE = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(?:\d+%\s+-?\$[\d,]+\.\d{2}\s+)?(-?)\$([\d,]+\.\d{2})$/;

/**
 * "CINEMA 0123 ONLINE 100 MAIN ST ANYTOWN 00000 USA" → "Cinema": the name up to
 * the first store/phone number, in the same case the Apple Card CSV export
 * uses, so rules and merchant matching treat both alike.
 */
function cleanCardMerchant(raw: string): string {
  const words = raw.trim().split(/\s+/);
  const cut = words.findIndex((w, i) => i > 0 && /^\d{3,}$/.test(w));
  const kept = (cut > 0 ? words.slice(0, cut) : words).join(" ");
  if (/internet transfer|ach deposit|payment/i.test(raw)) return titleCase(raw.trim());
  return titleCase(kept);
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|\s)([a-z])/g, (_, sp: string, c: string) => sp + c.toUpperCase());
}

export function isAppleCardStatement(text: string): boolean {
  return /Apple Card is issued by Goldman Sachs/i.test(text) && /Total charges, credits and returns|Total payments for this period/i.test(text);
}

export function parseAppleCardStatement(text: string): PdfStatementResult {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const transactions: PdfStatementTransaction[] = [];
  let section: "payments" | "transactions" | null = null;

  for (const line of lines) {
    if (line === "Payments") {
      section = "payments";
      continue;
    }
    if (line === "Transactions") {
      section = "transactions";
      continue;
    }
    if (/^Total /.test(line) || /^Page \d+/.test(line)) {
      section = null;
      continue;
    }
    if (!section) continue;

    const m = line.match(section === "payments" ? CARD_PAYMENT_RE : CARD_TX_RE);
    if (!m) continue;
    const [, date, description, minus, value] = m;
    const printed = toNumber(value) * (minus ? -1 : 1);
    transactions.push({
      posted_date: toIsoDate(date),
      merchant: cleanCardMerchant(description),
      amount: Math.round(-printed * 100) / 100,
    });
  }

  // Not "Previous Total Balance", which comes first on the page.
  const total = text.match(/(?<!Previous )Total Balance\s*(-?)\$([\d,]+\.\d{2})/);
  const owed = total ? toNumber(total[2]) * (total[1] ? -1 : 1) : null;

  return {
    transactions,
    statementBalance: owed == null ? null : -owed,
    statementBalanceLabel: owed == null ? null : "Total Balance",
  };
}
