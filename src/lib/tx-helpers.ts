// Supabase's embedded-resource typing sometimes returns a to-one join as an
// array instead of a single object — `one()` normalizes that everywhere
// it's consumed instead of every call site re-deriving the same check.
export function one<T>(v: T | T[] | null | undefined): T | null {
  if (v == null) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

/**
 * How a transaction affects totals — set in the database by
 * classify_flows() (see supabase/migrations/20261215000000_transaction_flows.sql),
 * or by hand from the row's "Counts as" panel. Separate from category, which
 * only says what the money was for.
 */
export const FLOWS = [
  "spend",
  "refund",
  "income",
  "covered",
  "card_payment",
  "transfer",
  "invest_in",
  "invest_out",
  "investment_internal",
  "settle_up",
  "lent",
  "repaid",
] as const;
export type Flow = (typeof FLOWS)[number];

export interface FlowTransaction {
  amount: number;
  /** Null only for a row inserted since the last classify_flows() run. */
  flow?: string | null;
  /** Part of a business trip (or its reimbursement) — set by DB triggers on trip_transactions. */
  is_reimbursable?: boolean | null;
}

/** A just-inserted row that hasn't been classified yet reads the way classify_flows() would default it. */
export function flowOf(t: FlowTransaction): Flow {
  if (t.flow && (FLOWS as readonly string[]).includes(t.flow)) return t.flow as Flow;
  return t.amount < 0 ? "spend" : "income";
}

/**
 * Counts toward income or spending at all. Everything else — transfers,
 * card payments, investment moves, covered card charges, IOU movements —
 * is money that moved without being earned or spent. Business-trip spend
 * that gets reimbursed is left out too. Shared by every page that computes
 * income/expense totals, so the definition can't drift between them.
 */
export function isCashFlow(t: FlowTransaction): boolean {
  if (t.is_reimbursable) return false;
  const f = flowOf(t);
  return f === "spend" || f === "refund" || f === "income";
}

/**
 * What this row adds to spending: positive for a purchase, negative for a
 * refund, 0 if it doesn't count.
 *
 * Real, unspread spending. A "spread over N months" payment only gets
 * sliced for budget adherence (applyAmortizations in budget-totals.ts, fed
 * into the budget totals, category bars, pace and streak). Anything that
 * says how much you saved or have left — savings, "left to save", Saved
 * in a chart tooltip — must use this on the real transaction, so a month
 * with a big planned payment shows it in full and later months don't look
 * like spare money.
 */
export function spendAmount(t: FlowTransaction): number {
  if (t.is_reimbursable) return 0;
  const f = flowOf(t);
  return f === "spend" || f === "refund" ? -t.amount : 0;
}

/** What this row adds to income (0 if it doesn't count). */
export function incomeAmount(t: FlowTransaction): number {
  if (t.is_reimbursable) return 0;
  return flowOf(t) === "income" ? t.amount : 0;
}

/** Flows that only move money between your own accounts — never cash in or out. */
const INTERNAL_FLOWS: ReadonlySet<Flow> = new Set(["transfer", "card_payment", "invest_in", "invest_out", "investment_internal"]);

export interface CashTransaction extends FlowTransaction {
  source?: string | null;
  flow_reason?: string | null;
}

/**
 * Real money across the edge of your accounts: positive = cash in, negative
 * = cash out, 0 for moves between your own accounts (investing is reported
 * separately by investedAmount). Unlike spendAmount this is cash basis: the
 * full card charge a Splitwise share covers counts — the share row itself
 * (from Splitwise, or a split's "your share" row) is bookkeeping, not money
 * — and business-trip spend and its reimbursement count too.
 */
export function cashAmount(t: CashTransaction): number {
  if (t.source === "splitwise") return 0;
  const f = flowOf(t);
  if (f === "spend" && t.flow_reason === "split") return 0;
  if (INTERNAL_FLOWS.has(f)) return 0;
  return t.amount;
}

/** Net contribution to investment accounts: money in counts, withdrawals subtract. */
export function investedAmount(t: FlowTransaction): number {
  const f = flowOf(t);
  if (f === "invest_in") return Math.abs(t.amount);
  if (f === "invest_out") return -Math.abs(t.amount);
  return 0;
}

/**
 * Which date a transaction counts toward for spend/category/budget
 * bucketing — the user's own hand-set override (`effective_date`) if one
 * exists, else the real bank posted_date. This is deliberately NOT used
 * for account-balance reconstruction (a real running balance only ever
 * moves on the real posted date, regardless of which month you'd rather
 * attribute the spend to for budgeting purposes), nor for "how long has
 * this been happening" elapsed-time facts (days since last income, days
 * of transaction history) — only for "which month/category does this
 * spend count toward."
 */
export function reportDate<T extends { posted_date: string; effective_date?: string | null }>(t: T): string {
  return t.effective_date ?? t.posted_date;
}

/** User-facing names for each flow ("Counts as …"). */
export const FLOW_LABELS: Record<Flow, string> = {
  spend: "Spending",
  refund: "Refund",
  income: "Income",
  covered: "Covered by your share",
  card_payment: "Card payment",
  transfer: "Transfer",
  invest_in: "Invested",
  invest_out: "Withdrawn from investments",
  investment_internal: "Inside investments",
  settle_up: "Settle-up",
  lent: "Lent",
  repaid: "Paid back",
};

/** The label a row shows in place of a category when it isn't spending or income. */
export function flowBadge(t: FlowTransaction): string | null {
  const f = flowOf(t);
  return f === "spend" || f === "income" || f === "refund" ? null : FLOW_LABELS[f];
}
