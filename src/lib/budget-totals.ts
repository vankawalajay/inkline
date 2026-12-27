// Single source of truth for "what does this month's expense budget add up
// to" — Overview and the Budget tab used to each compute their own version
// of this (Overview only summed categories with an explicit `budgets` row;
// Budget tab summed every expense category via budget-or-suggestion
// fallback), which drifted into two different numbers for what read as the
// same figure. Both pages now call this instead.

import { one, reportDate, spendAmount } from "@/lib/tx-helpers";
import { suggestedBudget, type Confidence, type Trend } from "@/lib/budget-engine";

export interface CategoryForBudget {
  id: string;
  name: string;
  color_slot: number;
  kind: string;
  is_commitment: boolean;
  is_irregular: boolean;
}

interface TxCategory {
  id: string;
  kind: string;
  /** Only read by spreadSlicesInMonth(), to colour a slice by its category. */
  name?: string;
  color_slot?: number;
  /** Only read by spreadSlicesInMonth(), to tell fixed from discretionary. */
  is_commitment?: boolean;
}
interface TxAccount {
  type: string;
}
export interface TransactionForBudget {
  /** Needed to match against an amortization record — see applyAmortizations(). Optional only so existing non-amortized callers don't have to add it to every select(). */
  id?: string;
  posted_date: string;
  effective_date?: string | null;
  amount: number;
  /** How the row counts (see tx-helpers flowOf) — only spending and refunds reach a budget. */
  flow?: string | null;
  /** Reimbursed business-trip spend — never counts against the budget. */
  is_reimbursable: boolean;
  category?: TxCategory | TxCategory[] | null;
  /** Not needed for the budget math any more (flow already leaves investment-account activity out); kept so existing selects still type-check. */
  account?: TxAccount | TxAccount[] | null;
}

export interface TransactionAmortization {
  transaction_id: string;
  months: number;
}

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * THE RULE: spreading ("spread over N months") is ONLY for judging budget
 * adherence — budget totals, category bars, pace, and the streak. Every
 * figure that says how much you saved or have left must use real,
 * unspread spending. A month with a big planned payment (six months of
 * insurance) shouldn't push you to cut back, so the budget sees only its
 * slice; but the later months that carry the rest of it mustn't look like
 * spare money either, so savings and "left to save" figures see the
 * payment in full, in the month it was paid. Where the two differ, say why
 * (spreadPaidInMonth / spreadStillToCount below) instead of hiding it.
 *
 * Replaces an amortized transaction with `months` equal synthetic monthly
 * shares, starting the month it actually posted — for BUDGET CALCULATIONS
 * ONLY. The real transaction (passed through unchanged everywhere else:
 * net worth, cash flow, Splitwise, category trends) never gets touched;
 * this only reshapes the copy fed into buildExpenseCategoryBudgets(), so a
 * $1,200 insurance payment covering 6 months counts as $200/mo
 * against the budget instead of blowing out the one month it was paid in.
 * A share landing in a future month (relative to `today`) is intentional —
 * buildExpenseCategoryBudgets() already only counts the current month's
 * bucket for actualThisMonth and drops anything after it from the
 * historical window, so a future share simply waits until that month
 * becomes "today."
 */
export function applyAmortizations(
  transactions: TransactionForBudget[],
  amortizations: TransactionAmortization[],
): TransactionForBudget[] {
  if (amortizations.length === 0) return transactions;
  const monthsByTxId = new Map(amortizations.map((a) => [a.transaction_id, a.months]));

  const result: TransactionForBudget[] = [];
  for (const t of transactions) {
    const months = t.id ? monthsByTxId.get(t.id) : undefined;
    if (!months) {
      result.push(t);
      continue;
    }
    const share = t.amount / months;
    const start = parseLocalDate(reportDate(t));
    for (let i = 0; i < months; i++) {
      const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
      const key = dateStr(d);
      result.push({ ...t, posted_date: key, effective_date: key, amount: share });
    }
  }
  return result;
}

export interface CategoryBudgetLine {
  id: string;
  name: string;
  colorSlot: number;
  suggestedAmount: number;
  trend: Trend;
  confidence: Confidence;
  /** What actually counts toward the total — a custom amount if set, else the statistical suggestion (never $0 by default, so a never-budgeted category still counts as real spend). */
  budget: number;
  hasCustomBudget: boolean;
  actualLastMonth: number;
  actualThisMonth: number;
  /** On the Other line only: the part of actualThisMonth that's uncategorized spending. */
  uncategorizedThisMonth?: number;
  locked: boolean;
  isIrregular: boolean;
}

/**
 * Where a row's spending counts in the budget: its expense category, or, if
 * it has no category yet, Other. Uncategorized spending is still money spent,
 * and leaving it out made budget totals and the streak disagree with the
 * savings figures, which already include it. Null means it doesn't count
 * (an income category, or no Other to fold into).
 */
export function budgetCategoryId(
  category: { id: string; kind: string } | null,
  otherCategoryId: string | null,
): string | null {
  if (!category) return otherCategoryId;
  return category.kind === "expense" ? category.id : null;
}

/** The expense category uncategorized spending is counted under: the one named "Other". */
export function otherCategoryId(categories: { id: string; name: string; kind: string }[]): string | null {
  return categories.find((c) => c.kind === "expense" && c.name.trim().toLowerCase() === "other")?.id ?? null;
}

export interface ExpenseCategoryBudgets {
  discretionary: CategoryBudgetLine[];
  fixedCosts: CategoryBudgetLine[];
}

function monthKey(dateString: string): string {
  return dateString.slice(0, 7);
}

/**
 * Builds a budget line for every expense category — discretionary and
 * fixed/committed alike — from raw transactions. Irregular categories
 * average over a 12-month trailing window instead of 6, same as the Budget
 * tab; `transactions` needs to cover whichever window is longest for that
 * to actually apply (12 months back, ideally).
 */
export function buildExpenseCategoryBudgets(
  transactions: TransactionForBudget[],
  categories: CategoryForBudget[],
  budgetByCategory: Map<string, number>,
  today: Date,
): ExpenseCategoryBudgets {
  const currentMonthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const previousMonthKey = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;

  const monthlyByCategoryById = new Map<string, Map<string, number>>();
  const thisMonthByCategoryId = new Map<string, number>();
  const otherId = otherCategoryId(categories);
  let uncategorizedThisMonth = 0;
  for (const t of transactions) {
    const cat = one(t.category);
    // Spending counts, refunds net against it; transfers, investment
    // activity and covered card charges are 0 here.
    const amount = spendAmount(t);
    if (amount === 0) continue;
    const catId = budgetCategoryId(cat, otherId);
    if (!catId) continue;
    const mk = monthKey(reportDate(t));
    if (mk === currentMonthKey) {
      thisMonthByCategoryId.set(catId, (thisMonthByCategoryId.get(catId) ?? 0) + amount);
      if (!cat) uncategorizedThisMonth += amount;
      continue;
    }
    if (mk > currentMonthKey) continue;
    const byMonth = monthlyByCategoryById.get(catId) ?? new Map<string, number>();
    byMonth.set(mk, (byMonth.get(mk) ?? 0) + amount);
    monthlyByCategoryById.set(catId, byMonth);
  }

  function build(c: CategoryForBudget, locked: boolean): CategoryBudgetLine {
    const byMonth = monthlyByCategoryById.get(c.id) ?? new Map<string, number>();
    const window = c.is_irregular ? 12 : 6;
    const series = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v).slice(-window);
    const suggestion = suggestedBudget(series);
    const actualThisMonth = thisMonthByCategoryId.get(c.id) ?? 0;
    // The previous calendar month — not the last month that happened to
    // have spending (the series skips empty months), which could be
    // months ago and still be labelled "last month".
    const actualLastMonth = byMonth.get(previousMonthKey) ?? 0;
    return {
      id: c.id,
      name: c.name,
      colorSlot: c.color_slot,
      suggestedAmount: suggestion.amount,
      trend: suggestion.trend,
      confidence: suggestion.confidence,
      budget: locked ? suggestion.amount : (budgetByCategory.get(c.id) ?? suggestion.amount),
      hasCustomBudget: !locked && budgetByCategory.has(c.id),
      actualLastMonth,
      actualThisMonth,
      uncategorizedThisMonth: c.id === otherId && uncategorizedThisMonth !== 0 ? uncategorizedThisMonth : undefined,
      locked,
      isIrregular: c.is_irregular,
    };
  }

  const discretionary = categories.filter((c) => c.kind === "expense" && !c.is_commitment).map((c) => build(c, false));
  discretionary.sort((a, b) => b.suggestedAmount - a.suggestedAmount);

  // Rent, Utilities, Family remittance — all editable. None of these are
  // truly fixed forever (a lease renews, a utility rate changes), just
  // changed far less often than a discretionary category's budget would
  // be — that's a difference in how often the user touches it, not a
  // reason to lock the field.
  const fixedCosts = categories.filter((c) => c.kind === "expense" && c.is_commitment).map((c) => build(c, false));
  fixedCosts.sort((a, b) => b.suggestedAmount - a.suggestedAmount);

  return { discretionary, fixedCosts };
}

/** Fixed + discretionary together — the whole month's expected expense, not just the discretionary slice. */
export function totalBudget({ discretionary, fixedCosts }: ExpenseCategoryBudgets): number {
  return [...discretionary, ...fixedCosts].reduce((s, c) => s + c.budget, 0);
}

/**
 * Fixed + discretionary together, actually spent so far this month.
 *
 * This used to substitute an irregular category's smoothed suggested
 * amount for its raw actualThisMonth, to keep one lumpy month from
 * blowing out the whole pace reading. That worked, but it was a blanket
 * statistical guess applied to every irregular category all the time —
 * once applyAmortizations() (see above) exists for spreading one specific
 * lumpy transaction across the months it actually covers, the guess
 * stopped helping and started fighting it: a transaction the user has
 * explicitly amortized already has an accurate, correctly-smoothed
 * actualThisMonth, but the substitution would override that real number
 * with its own separate (and, once a real amortization exists, now
 * double-smoothed and less accurate) estimate. Trusting actualThisMonth —
 * amortized where the user has said so, raw otherwise — is both simpler
 * and more accurate than guessing.
 */
export function totalActualThisMonth({ discretionary, fixedCosts }: ExpenseCategoryBudgets): number {
  return [...discretionary, ...fixedCosts].reduce((s, c) => s + c.actualThisMonth, 0);
}

/** An amortization joined to its transaction, for describing spread payments. */
export interface AmortizationWithTransaction extends TransactionAmortization {
  transaction:
    | (TransactionForBudget & { merchant: string; display_name: string | null })
    | (TransactionForBudget & { merchant: string; display_name: string | null })[]
    | null;
}

export interface SpreadPaymentInMonth {
  name: string;
  /** The full payment, as really paid that month. */
  paid: number;
  /** The slice of it that counts toward that month's budget. */
  counted: number;
}

function monthKeyOf(t: TransactionForBudget): string {
  return reportDate(t).slice(0, 7);
}

/**
 * Spread payments really paid in `monthKey` ("YYYY-MM"), with the slice of
 * each that counts toward that month's budget — so a dip in real savings
 * can name the planned payment behind it.
 */
export function spreadPaidInMonth(amortizations: AmortizationWithTransaction[], monthKey: string): SpreadPaymentInMonth[] {
  const out: SpreadPaymentInMonth[] = [];
  for (const a of amortizations) {
    const t = one(a.transaction);
    if (!t || monthKeyOf(t) !== monthKey) continue;
    const paid = spendAmount(t);
    if (paid <= 0) continue;
    const counted = applyAmortizations([{ ...t, id: a.transaction_id }], [a])
      .filter((s) => monthKeyOf(s) === monthKey)
      .reduce((sum, s) => sum + spendAmount(s), 0);
    out.push({ name: t.display_name ?? t.merchant, paid, counted });
  }
  return out.sort((x, y) => y.paid - x.paid);
}

export interface SpreadStillToCount {
  total: number;
  /** "YYYY-MM" of the first and last month a remaining slice lands in. */
  firstMonth: string;
  lastMonth: string;
  items: { name: string; amount: number; lastMonth: string }[];
}

/**
 * Money already paid that the budget hasn't counted yet: every slice of a
 * spread payment dated after the active month. Null when there's none.
 */
export function spreadStillToCount(amortizations: AmortizationWithTransaction[], activeMonthKey: string): SpreadStillToCount | null {
  const items: SpreadStillToCount["items"] = [];
  let first: string | null = null;
  let last: string | null = null;
  for (const a of amortizations) {
    const t = one(a.transaction);
    if (!t) continue;
    const future = applyAmortizations([{ ...t, id: a.transaction_id }], [a]).filter((s) => monthKeyOf(s) > activeMonthKey);
    const amount = future.reduce((sum, s) => sum + spendAmount(s), 0);
    if (amount <= 0.005) continue;
    const months = future.map(monthKeyOf).sort();
    if (first == null || months[0] < first) first = months[0];
    if (last == null || months[months.length - 1] > last) last = months[months.length - 1];
    items.push({ name: t.display_name ?? t.merchant, amount, lastMonth: months[months.length - 1] });
  }
  if (items.length === 0 || first == null || last == null) return null;
  items.sort((x, y) => y.amount - x.amount);
  return { total: items.reduce((s, i) => s + i.amount, 0), firstMonth: first, lastMonth: last, items };
}

export interface SpreadSliceInMonth {
  name: string;
  /** The slice that counts toward this month's budget. */
  amount: number;
  /** True when its category is a fixed cost, false when discretionary (uncategorized counts as Other). */
  fixed: boolean;
  /** "YYYY-MM" of its last slice. */
  lastMonth: string;
  /** The payment's category, when the select fetched name/color_slot; null if uncategorized. */
  categoryName: string | null;
  colorSlot: number | null;
}

/**
 * The slices of spread payments that count toward `monthKey`'s budget:
 * money paid in an earlier month (or this one) that this month's budget
 * still carries. Rows filed under a non-expense category never reach a
 * budget, so they're left out.
 */
export function spreadSlicesInMonth(amortizations: AmortizationWithTransaction[], monthKey: string): SpreadSliceInMonth[] {
  const out: SpreadSliceInMonth[] = [];
  for (const a of amortizations) {
    const t = one(a.transaction);
    if (!t) continue;
    const category = one(t.category);
    if (category && category.kind !== "expense") continue;
    const slices = applyAmortizations([{ ...t, id: a.transaction_id }], [a]);
    const amount = slices.filter((s) => monthKeyOf(s) === monthKey).reduce((sum, s) => sum + spendAmount(s), 0);
    if (amount <= 0.005) continue;
    out.push({
      name: t.display_name ?? t.merchant,
      amount,
      fixed: category?.is_commitment === true,
      lastMonth: monthKeyOf(slices[slices.length - 1]),
      categoryName: category?.name ?? null,
      colorSlot: category?.color_slot ?? null,
    });
  }
  return out.sort((x, y) => y.amount - x.amount);
}

export interface SpreadScheduleItem {
  id: string;
  name: string;
  /** The full payment, as really paid. */
  total: number;
  /** One slice: total ÷ months. */
  monthly: number;
  /** "YYYY-MM-DD" the payment posted; the spread starts that month. */
  startDate: string;
  /** "YYYY-MM" of the first and last slice. */
  startMonth: string;
  endMonth: string;
  months: number;
  /** The slice this month's budget carries (0 if the spread hasn't reached or has passed it). */
  thisMonth: number;
  /** Slices dated after the active month. */
  remaining: number;
}

/**
 * Every spread payment still running in `activeMonthKey` or later, oldest
 * start first: what it was, how much, and the months its slices cover.
 */
export function spreadSchedule(amortizations: AmortizationWithTransaction[], activeMonthKey: string): SpreadScheduleItem[] {
  const out: SpreadScheduleItem[] = [];
  for (const a of amortizations) {
    const t = one(a.transaction);
    if (!t) continue;
    const total = spendAmount(t);
    if (total <= 0.005) continue;
    const slices = applyAmortizations([{ ...t, id: a.transaction_id }], [a]);
    const months = slices.map(monthKeyOf);
    const endMonth = months[months.length - 1];
    if (endMonth < activeMonthKey) continue;
    out.push({
      id: a.transaction_id,
      name: t.display_name ?? t.merchant,
      total,
      monthly: total / a.months,
      startDate: reportDate(t),
      startMonth: months[0],
      endMonth,
      months: a.months,
      thisMonth: slices.filter((s) => monthKeyOf(s) === activeMonthKey).reduce((sum, s) => sum + spendAmount(s), 0),
      remaining: slices.filter((s) => monthKeyOf(s) > activeMonthKey).reduce((sum, s) => sum + spendAmount(s), 0),
    });
  }
  return out.sort((x, y) => x.startDate.localeCompare(y.startDate) || y.total - x.total);
}

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "YYYY-MM" → "Mar 2027". */
export function monthKeyLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return `${MONTH_ABBR[m - 1]} ${y}`;
}

/** One row of budget_changes: a category's budget set (or cleared, null) at a moment. */
export interface BudgetChange {
  category_id: string;
  monthly_amount: number | null;
  changed_at: string;
}

/**
 * Each category's own budget as it stood at the end of `monthKey`
 * ("YYYY-MM") — the budget you had for that month, not today's. A
 * category with no change on record by then (or one cleared by then) is
 * left out, so it falls back to its suggested amount as of that month.
 */
export function budgetsAsOfMonthEnd(changes: BudgetChange[], monthKey: string): Map<string, number> {
  const [y, m] = monthKey.split("-").map(Number);
  const monthEnd = new Date(y, m, 1).getTime(); // local midnight starting the next month
  const latest = new Map<string, BudgetChange>();
  for (const c of changes) {
    if (Date.parse(c.changed_at) >= monthEnd) continue;
    const prev = latest.get(c.category_id);
    if (!prev || Date.parse(c.changed_at) >= Date.parse(prev.changed_at)) latest.set(c.category_id, c);
  }
  const out = new Map<string, number>();
  for (const [id, c] of latest) if (c.monthly_amount != null) out.set(id, Number(c.monthly_amount));
  return out;
}

/**
 * The whole expense budget as it stood for a past month: your own budget
 * for each category as of that month's end, else what Inkline would have
 * suggested from the spending before that month. `transactions` should be
 * the spread (applyAmortizations) copy, same as the live budget.
 *
 * Null for a month that ended before you set any budget at all: there was
 * no budget then, and summing every category's statistical suggestion
 * (lumpy months included) makes up a far larger one than anyone would set.
 */
export function totalBudgetForMonth(
  transactions: TransactionForBudget[],
  categories: CategoryForBudget[],
  changes: BudgetChange[],
  monthKey: string,
): number | null {
  const [y, m] = monthKey.split("-").map(Number);
  const monthEnd = new Date(y, m, 1).getTime();
  if (!changes.some((c) => Date.parse(c.changed_at) < monthEnd)) return null;
  return totalBudget(buildExpenseCategoryBudgets(transactions, categories, budgetsAsOfMonthEnd(changes, monthKey), new Date(y, m - 1, 1)));
}
