// Works out which account an uploaded statement belongs to, so the importer
// can pick it on its own and the user only has to confirm (or change) it.
//
// No single clue is reliable, so each account gets a score from several:
//   - a remembered format: this exact file layout was imported into it before
//     (statement_profiles, written on every import);
//   - rows already in it: the same date and amount, which a re-downloaded or
//     overlapping statement always has;
//   - merchants it has seen before;
//   - the last 4 digits of its number, in the file name or a card-number column;
//   - a known export layout (Apple Card CSV, Apple Savings PDF, ...) whose
//     account name or type fits;
//   - currency (a statement in rupees doesn't belong in a USD account).
// The same overlap check also settles the sign convention: a file that lists
// spending as positive matches existing rows only once its amounts are flipped.

import type { AccountCurrency, AccountType } from "@/lib/database.types";
import type { ColumnMapping } from "@/lib/csv-import";

export type StatementKind = "csv" | "xlsx" | "pdf";
export type AmountSign = "as-is" | "flip";

export interface DetectAccount {
  id: string;
  name: string;
  institution: string | null;
  type: AccountType;
  currency: AccountCurrency;
  sync_mode: "auto" | "manual";
}

export interface StatementProfile {
  account_id: string;
  signature: string;
  kind: StatementKind;
  mapping: ColumnMapping | null;
  amount_sign: AmountSign;
  sheet_name: string | null;
  last_used_at: string;
}

/** What an account already holds, for the overlap and merchant clues. */
export interface AccountHistory {
  /** `${date}|${amount.toFixed(2)}` → how many rows have it. */
  keys: Map<string, number>;
  merchants: Set<string>;
  sources: Set<string>;
}

export interface CandidateTx {
  posted_date: string;
  merchant: string;
  amount: number;
}

export interface AccountMatch {
  account: DetectAccount;
  score: number;
  reasons: string[];
  amountSign: AmountSign;
  profile: StatementProfile | null;
}

export interface KnownFormat {
  id: string;
  label: string;
  kind: StatementKind;
  /** Lower-cased, trimmed headers (or, for a PDF, its format id). */
  matches: (headers: Set<string>) => boolean;
  account?: { name?: RegExp; type?: AccountType };
  currency?: AccountCurrency;
  /** How the export prints spending, when it's known for this layout. */
  amountSign?: AmountSign;
}

const has = (h: Set<string>, ...names: string[]) => names.every((n) => h.has(n));

export const KNOWN_FORMATS: KnownFormat[] = [
  {
    id: "apple-card-csv",
    label: "Apple Card export",
    kind: "csv",
    matches: (h) => has(h, "clearing date", "purchased by"),
    account: { name: /apple/i, type: "credit_card" },
    amountSign: "flip",
  },
  {
    id: "apple-card-pdf",
    label: "Apple Card statement",
    kind: "pdf",
    matches: (h) => h.has("apple-card"),
    account: { name: /apple/i, type: "credit_card" },
  },
  {
    id: "apple-savings-pdf",
    label: "Apple Savings statement",
    kind: "pdf",
    matches: (h) => h.has("apple-savings"),
    account: { name: /apple/i, type: "savings" },
  },
  {
    id: "chase-card-csv",
    label: "Chase card export",
    kind: "csv",
    matches: (h) => has(h, "transaction date", "post date", "description", "category", "type", "amount"),
    account: { name: /chase|sapphire|freedom|slate/i, type: "credit_card" },
  },
  {
    id: "chase-bank-csv",
    label: "Chase bank export",
    kind: "csv",
    matches: (h) => has(h, "details", "posting date", "description", "amount", "type", "balance"),
    account: { name: /chase/i },
  },
  {
    id: "amex-csv",
    label: "American Express export",
    kind: "csv",
    matches: (h) => h.has("date") && h.has("amount") && (h.has("extended details") || h.has("appears on your statement as") || h.has("card member")),
    account: { name: /amex|american express|blue cash|gold card|platinum|everyday/i, type: "credit_card" },
    amountSign: "flip",
  },
  {
    id: "bofa-card-csv",
    label: "Bank of America card export",
    kind: "csv",
    matches: (h) => has(h, "posted date", "reference number", "payee", "amount"),
    account: { name: /bank of america|bofa|cash rewards|customized cash|travel rewards/i, type: "credit_card" },
  },
  {
    id: "bofa-bank-csv",
    label: "Bank of America bank export",
    kind: "csv",
    matches: (h) => has(h, "date", "description", "amount") && (h.has("running bal.") || h.has("running balance")),
    account: { name: /bank of america|bofa|adv plus|advantage/i },
  },
  {
    id: "capital-one-csv",
    label: "Capital One export",
    kind: "csv",
    matches: (h) => has(h, "transaction date", "posted date", "description", "debit", "credit") && (h.has("card no.") || h.has("category")),
    account: { name: /capital one|quicksilver|venture|savor/i, type: "credit_card" },
  },
  {
    id: "discover-csv",
    label: "Discover export",
    kind: "csv",
    matches: (h) => has(h, "trans. date", "post date", "description", "amount"),
    account: { name: /discover/i, type: "credit_card" },
    amountSign: "flip",
  },
  {
    id: "citi-csv",
    label: "Citi export",
    kind: "csv",
    matches: (h) => has(h, "status", "date", "description", "debit", "credit"),
    account: { name: /citi|double cash|custom cash|premier/i, type: "credit_card" },
  },
  {
    id: "indian-bank",
    label: "Indian bank statement",
    kind: "xlsx",
    matches: (h) =>
      [...h].some((x) => /withdrawal amt|deposit amt|withdrawal amount|deposit amount|narration|inr|chq\.?\s*\/\s*ref/.test(x)),
    currency: "INR",
  },
];

/** Same file layout → same signature, whatever its rows. */
export function statementSignature(kind: StatementKind, headersOrFormat: string[]): string {
  const norm = headersOrFormat.map((h) => h.trim().toLowerCase()).filter(Boolean).sort();
  return `${kind}:${norm.join("|")}`;
}

export function knownFormatFor(kind: StatementKind, headersOrFormat: string[]): KnownFormat | null {
  const set = new Set(headersOrFormat.map((h) => h.trim().toLowerCase()));
  // A CSV layout is the same whether it arrived as .csv or .xlsx.
  return KNOWN_FORMATS.find((f) => (f.kind === "pdf") === (kind === "pdf") && f.matches(set)) ?? null;
}

export function txKey(date: string, amount: number): string {
  return `${date}|${amount.toFixed(2)}`;
}

/** First two words, letters only: "SQ *BLUE BOTTLE 123" and "Sq *Blue Bottle Coffee" agree. */
export function merchantKey(merchant: string): string {
  return merchant
    .toLowerCase()
    .replace(/&amp;/g, "&")
    .replace(/[^a-z ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 2)
    .join(" ");
}

function last4sInAccount(a: DetectAccount): Set<string> {
  const out = new Set<string>();
  for (const m of `${a.name} ${a.institution ?? ""}`.matchAll(/(?<!\d)(\d{4})(?!\d)/g)) out.add(m[1]);
  return out;
}

/**
 * 4-digit groups from the file name (not ones that look like years) and from
 * any card/account-number column, where the last 4 digits are the useful part.
 */
export function last4sInFile(fileName: string, headers: string[], rows: Record<string, string>[]): Set<string> {
  const out = new Set<string>();
  const base = fileName.replace(/\.[a-z0-9]+$/i, "");
  for (const m of base.matchAll(/(?<!\d)(\d{4})(?!\d)/g)) {
    const n = Number(m[1]);
    if (n >= 1990 && n <= 2099) continue;
    out.add(m[1]);
  }
  const numberCols = headers.filter((h) => /card\s*(no|num|number)|account\s*(no|num|number)|card\s*#|acct/i.test(h));
  for (const col of numberCols) {
    for (const r of rows.slice(0, 50)) {
      const digits = (r[col] ?? "").replace(/\D/g, "");
      if (digits.length >= 4) out.add(digits.slice(-4));
    }
  }
  return out;
}

export function looksInr(headers: string[], rows: Record<string, string>[]): boolean {
  if (headers.some((h) => /\binr\b|₹|withdrawal amt|deposit amt|narration/i.test(h))) return true;
  return rows.slice(0, 30).some((r) => Object.values(r).some((v) => /₹|\bINR\b/.test(v)));
}

/** Rows matched against an account's history, counting duplicates properly. */
export function overlapCount(txs: CandidateTx[], keys: Map<string, number>, sign: 1 | -1): number {
  const left = new Map(keys);
  let n = 0;
  for (const t of txs) {
    const k = txKey(t.posted_date, sign * t.amount);
    const c = left.get(k) ?? 0;
    if (c > 0) {
      n++;
      left.set(k, c - 1);
    }
  }
  return n;
}

export interface DetectInput {
  kind: StatementKind;
  signature: string;
  format: KnownFormat | null;
  fileName: string;
  headers: string[];
  rows: Record<string, string>[];
  /** Parsed with the amounts as printed; the sign is worked out per account. */
  transactions: CandidateTx[];
  inr: boolean;
}

export function rankAccounts(
  input: DetectInput,
  accounts: DetectAccount[],
  profiles: StatementProfile[],
  history: Map<string, AccountHistory>,
): AccountMatch[] {
  const fileLast4 = last4sInFile(input.fileName, input.headers, input.rows);
  const fileMerchants = new Set(input.transactions.map((t) => merchantKey(t.merchant)).filter(Boolean));
  const positiveShare =
    input.transactions.length > 0 ? input.transactions.filter((t) => t.amount > 0).length / input.transactions.length : 0;

  const matches = accounts.map((account): AccountMatch => {
    let score = 0;
    const reasons: string[] = [];
    const profile =
      profiles
        .filter((p) => p.account_id === account.id && p.signature === input.signature)
        .sort((a, b) => b.last_used_at.localeCompare(a.last_used_at))[0] ?? null;
    if (profile) {
      score += 60;
      reasons.push("you imported this file layout into it before");
    }

    const h = history.get(account.id);
    let sign: AmountSign | null = profile?.amount_sign ?? null;
    if (h && input.transactions.length > 0) {
      const asIs = overlapCount(input.transactions, h.keys, 1);
      const flipped = overlapCount(input.transactions, h.keys, -1);
      const best = Math.max(asIs, flipped);
      if (best > 0) {
        const share = best / input.transactions.length;
        score += Math.round(10 + 50 * share);
        reasons.push(`${best} of these ${best === 1 ? "is" : "are"} already in it`);
        if (!sign) sign = flipped > asIs ? "flip" : "as-is";
      }
      if (fileMerchants.size > 0) {
        let seen = 0;
        for (const m of fileMerchants) if (h.merchants.has(m)) seen++;
        const share = seen / fileMerchants.size;
        if (share >= 0.15) {
          score += Math.round(25 * share);
          reasons.push(`${Math.round(share * 100)}% of the merchants are ones it has seen`);
        }
      }
      if (h.sources.has(input.kind === "xlsx" ? "xlsx" : input.kind) && !profile) score += 5;
    }

    const acct4 = last4sInAccount(account);
    const shared = [...fileLast4].find((d) => acct4.has(d));
    if (shared) {
      score += 40;
      reasons.push(`its number ends in ${shared}, like the file`);
    }

    const f = input.format;
    if (f?.account) {
      const nameOk = f.account.name ? f.account.name.test(`${account.name} ${account.institution ?? ""}`) : true;
      const typeOk = f.account.type ? f.account.type === account.type : true;
      if (nameOk && typeOk) {
        score += f.account.name ? 30 : 10;
        reasons.push(`the file looks like ${/^[AEIOU]/.test(f.label) ? "an" : "a"} ${f.label}`);
      } else if (f.account.type && !typeOk) {
        score -= 10;
      }
    }

    // Rupees are the only currency a file can be recognised by, so that's the
    // only mismatch that counts against an account.
    const fileIsInr = input.inr || f?.currency === "INR";
    if (fileIsInr !== (account.currency === "INR")) score -= 40;

    if (!sign) sign = f?.amountSign ?? (account.type === "credit_card" && positiveShare > 0.6 ? "flip" : "as-is");

    return { account, score, reasons, amountSign: sign, profile };
  });

  return matches.sort((a, b) => b.score - a.score);
}

/** How sure the top pick is: "sure" auto-selects quietly, "guess" auto-selects but asks to check, null doesn't pick. */
export function confidence(ranked: AccountMatch[]): "sure" | "guess" | null {
  const [top, next] = ranked;
  if (!top || top.score < 25) return null;
  const margin = top.score - (next?.score ?? 0);
  return top.score >= 55 && margin >= 20 ? "sure" : "guess";
}
