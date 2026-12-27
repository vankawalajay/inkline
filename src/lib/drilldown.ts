// What a chart, bar or tile can ask to list: "the transactions behind this
// number". Shared by the drill-down popup (client) and the server action
// that loads the rows, so both read a filter the same way.

/**
 * Which figure the number is, and so which transactions make it up and with
 * what amount — the same helpers the charts use (tx-helpers):
 * - spend: spendAmount (purchases, refunds net against them), by report date
 * - income: incomeAmount, by report date
 * - cash_in / cash_out: cashAmount, by posted date (the Cash view's basis)
 */
export type DrillKind = "spend" | "income" | "cash_in" | "cash_out";

export interface DrillFilter {
  /** Heading of the popup, e.g. "Transportation · Dec 2026". */
  title: string;
  kind: DrillKind;
  /** Inclusive start, YYYY-MM-DD. */
  from: string;
  /** Exclusive end, YYYY-MM-DD. */
  to: string;
  /** Category names to keep; "Uncategorized" matches rows with none. */
  categories?: string[];
  /** Merchant as the app shows it (display name, else merchant). */
  merchant?: string;
  /** Leave out payments spread over several months (Overview's category rows do). */
  excludeSpread?: boolean;
  /** One line under the heading, when the number shown elsewhere is counted differently. */
  note?: string;
}

export interface DrillRow {
  id: string;
  date: string;
  name: string;
  /** The raw merchant string, for "apply to the other uncategorized ones". */
  merchant: string;
  categoryId: string | null;
  category: string | null;
  colorSlot: number | null;
  account: string | null;
  /** Positive for what adds to the figure (a purchase under spend, money in under income/cash_in). */
  amount: number;
}

export interface DrillResult {
  rows: DrillRow[];
  total: number;
  /** Set when the filter names exactly one category, for the "Open in Transactions" link. */
  categoryId: string | null;
  /** Every category, for recategorizing a row in place. */
  allCategories: { id: string; name: string; colorSlot: number; kind: string }[];
}

/** First and day-after-last of a month, from a Date in it. */
export function monthRange(d: Date): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const fmt = (x: Date) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  return { from: fmt(new Date(d.getFullYear(), d.getMonth(), 1)), to: fmt(new Date(d.getFullYear(), d.getMonth() + 1, 1)) };
}
