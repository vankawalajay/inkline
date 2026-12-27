"use server";

import { revalidatePath } from "next/cache";
import { createSignedInClient } from "@/lib/supabase/server";
import type { Flow } from "@/lib/tx-helpers";

type Supabase = Awaited<ReturnType<typeof createSignedInClient>>;

/**
 * Re-derives everything computed from a row's links and category after a
 * change: transfer pairs and how each row counts (refresh_transaction_flows),
 * then trip membership (which reads that).
 */
async function refreshDerived(supabase: Supabase) {
  await supabase.rpc("refresh_transaction_flows");
  await supabase.rpc("apply_trip_auto_assignment");
}

interface RuleInput {
  merchant: string;
  accountId?: string | null;
  amount?: number | null;
  categoryId: string;
  displayName?: string | null;
}

/**
 * category_rules has no unique constraint (a merchant can have several rules
 * at different amounts/accounts) — so "teach or update" is find-then-write
 * in application code rather than an ON CONFLICT upsert.
 */
async function teachRule({ merchant, accountId, amount, categoryId, displayName }: RuleInput) {
  const supabase = await createSignedInClient();

  let query = supabase.from("category_rules").select("id").eq("merchant", merchant);
  query = accountId ? query.eq("account_id", accountId) : query.is("account_id", null);
  query = amount != null ? query.eq("amount", amount) : query.is("amount", null);
  const { data: existing } = await query.maybeSingle();

  if (existing) {
    await supabase
      .from("category_rules")
      .update({ category_id: categoryId, display_name: displayName ?? null })
      .eq("id", existing.id);
  } else {
    await supabase.from("category_rules").insert({
      merchant,
      account_id: accountId ?? null,
      amount: amount ?? null,
      category_id: categoryId,
      display_name: displayName ?? null,
    });
  }
}

export async function updateTransactionCategory(transactionId: string, categoryId: string | null) {
  const supabase = await createSignedInClient();
  // Nulling linked_transaction_id here too: a manual recategorization means
  // this row is no longer "superseded by that Splitwise expense" — leaving
  // the link would keep it silently excluded from cash flow for the wrong
  // reason once its category no longer says so.
  const { data, error } = await supabase
    .from("transactions")
    .update({ category_id: categoryId, category_source: "manual", linked_transaction_id: null })
    .eq("id", transactionId)
    .select("merchant")
    .single();
  if (error) throw new Error(error.message);

  if (categoryId && data) {
    await teachRule({ merchant: data.merchant, categoryId });
  }
  await refreshDerived(supabase);

  revalidatePath("/transactions");
  revalidatePath("/");
}

/**
 * Categorizes AND renames this transaction, then teaches a rule scoped to
 * merchant + account + amount (not merchant alone) — e.g. "Apple" charges at
 * different amounts are different subscriptions, so only the matching
 * amount should inherit this name going forward.
 */
export async function renameAndCategorize(
  transactionId: string,
  categoryId: string,
  displayName: string,
): Promise<number> {
  const supabase = await createSignedInClient();
  const { data, error } = await supabase
    .from("transactions")
    .update({ category_id: categoryId, category_source: "manual", display_name: displayName, linked_transaction_id: null })
    .eq("id", transactionId)
    .select("merchant, account_id, amount")
    .single();
  if (error) throw new Error(error.message);

  await teachRule({
    merchant: data.merchant,
    accountId: data.account_id,
    amount: data.amount,
    categoryId,
    displayName,
  });

  const { data: applied } = await supabase.rpc("apply_category_rules");

  revalidatePath("/transactions");
  revalidatePath("/");
  return applied ?? 0;
}

/**
 * Counts other uncategorized rows sharing this exact merchant string, across
 * the whole dataset — not just the current page. Called lazily right after a
 * category is picked, since the table now only ever holds one page of
 * transactions in memory and can't compute this client-side like before.
 */
export async function countUncategorizedByMerchant(merchant: string, excludeId: string): Promise<number> {
  const supabase = await createSignedInClient();
  const { count, error } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("merchant", merchant)
    .is("category_id", null)
    .neq("id", excludeId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Categorizes every currently-uncategorized transaction with this exact merchant string. Returns how many rows changed. */
export async function bulkApplyCategoryByMerchant(merchant: string, categoryId: string): Promise<number> {
  const supabase = await createSignedInClient();
  await teachRule({ merchant, categoryId });

  const { data, error } = await supabase
    .from("transactions")
    .update({ category_id: categoryId, category_source: "manual" })
    .eq("merchant", merchant)
    .is("category_id", null)
    .select("id");
  if (error) throw new Error(error.message);
  await refreshDerived(supabase);
  revalidatePath("/transactions");
  revalidatePath("/");
  return data?.length ?? 0;
}

const TRANSFER_FLOWS: readonly Flow[] = ["transfer", "card_payment", "invest_in", "invest_out"];

/**
 * Sets how a transaction counts ("Counts as"), or with `flow: null` hands
 * it back to automatic classification. A hand-set flow is never changed by
 * syncs. Saying one leg of a matched transfer is something else releases
 * the other leg too, as plain spending/income/refund, so the pair can't
 * re-form on the next sync.
 */
export async function setFlow(transactionId: string, flow: Flow | null) {
  const supabase = await createSignedInClient();
  const { data: t } = await supabase.from("transactions").select("id, transfer_partner_id").eq("id", transactionId).maybeSingle();
  if (!t) throw new Error("Transaction not found");

  const { error } = await supabase
    .from("transactions")
    .update(flow === null ? { flow_source: "auto" } : { flow, flow_source: "manual", flow_review: false })
    .eq("id", transactionId);
  if (error) throw new Error(error.message);

  if (flow !== null && !TRANSFER_FLOWS.includes(flow) && t.transfer_partner_id) {
    const { data: partner } = await supabase
      .from("transactions")
      .select("id, amount, account:accounts(type)")
      .eq("id", t.transfer_partner_id)
      .maybeSingle();
    if (partner) {
      const account = Array.isArray(partner.account) ? partner.account[0] : partner.account;
      const partnerFlow: Flow = partner.amount < 0 ? "spend" : account?.type === "credit_card" ? "refund" : "income";
      await supabase.from("transactions").update({ flow: partnerFlow, flow_source: "manual", flow_review: false }).eq("id", partner.id);
    }
  }

  await refreshDerived(supabase);
  revalidatePath("/transactions");
  revalidatePath("/");
  revalidatePath("/insights");
  revalidatePath("/budget");
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Overrides which month/date a transaction counts toward for reporting
 * (Overview, Insights, Budget, Goals) — posted_date itself is never
 * touched, so the ledger stays exactly what the bank/card statement says.
 * `effectiveDate: null` clears the override back to "just use posted_date."
 * Revalidates every page that reads reportDate()-bucketed figures, not
 * just Transactions.
 */
export async function setTransactionEffectiveDate(transactionId: string, effectiveDate: string | null) {
  if (effectiveDate !== null && !DATE_RE.test(effectiveDate)) {
    throw new Error("Invalid date");
  }
  const supabase = await createSignedInClient();
  const { error } = await supabase.from("transactions").update({ effective_date: effectiveDate }).eq("id", transactionId);
  if (error) throw new Error(error.message);
  await refreshDerived(supabase);
  revalidatePath("/transactions");
  revalidatePath("/");
  revalidatePath("/insights");
  revalidatePath("/budget");
  revalidatePath("/goals");
}

/**
 * Undoes a confirmed Splitwise match. Both the expense-match and payment-
 * match RPCs write their confirmed suggestion against the bank-side
 * transaction, so one lookup covers "linked" (Splitwise covered) and
 * "settled" (Settle-up) rows alike. reject_splitwise_match() itself resets
 * the transaction's category/link and flips the suggestion to 'rejected' —
 * a tombstone so the next sync doesn't immediately re-propose the same pair.
 */
export async function unlinkSplitwiseMatch(transactionId: string) {
  const supabase = await createSignedInClient();
  const { data: suggestion } = await supabase
    .from("splitwise_match_suggestions")
    .select("id")
    .eq("transaction_id", transactionId)
    .eq("status", "confirmed")
    .maybeSingle();

  if (suggestion) {
    const { error } = await supabase.rpc("reject_splitwise_match", { p_suggestion_id: suggestion.id });
    if (error) throw new Error(error.message);
  }
  await refreshDerived(supabase);

  revalidatePath("/transactions");
  revalidatePath("/reconcile");
  revalidatePath("/");
}

/**
 * Teaches (or changes) the Inkline category a Splitwise subcategory maps to
 * going forward, optionally re-categorizing existing rows still on the old
 * mapping. Returns the retroactive-update count for the "applied to N rows"
 * confirmation, same pattern renameAndCategorize already uses.
 */
export async function setSplitwiseCategoryMapping(splitwiseCategoryName: string, categoryId: string): Promise<number> {
  const supabase = await createSignedInClient();
  const { data, error } = await supabase.rpc("set_splitwise_category_mapping", {
    p_splitwise_category_name: splitwiseCategoryName,
    p_category_id: categoryId,
  });
  if (error) throw new Error(error.message);

  revalidatePath("/transactions");
  revalidatePath("/");
  return data ?? 0;
}

export type SplitwiseRowDetail =
  | { kind: "materialized"; splitwiseCategoryName: string | null; cost: number | null }
  | { kind: "linked"; merchant: string; posted_date: string; amount: number; splitwise_total: number | null }
  | { kind: "settled"; splitwise_description: string; splitwise_date: string; counterparty: string | null }
  | null;

/**
 * Lazy detail lookup for the Splitwise column's expanded panel — called on
 * first expand rather than eagerly joined into the main (up to 1000-row)
 * transactions query, since only a handful of rows are ever expanded.
 */
export async function fetchSplitwiseRowDetail(transactionId: string): Promise<SplitwiseRowDetail> {
  const supabase = await createSignedInClient();
  const { data: t } = await supabase
    .from("transactions")
    .select("id, source, source_ref, linked_transaction_id")
    .eq("id", transactionId)
    .maybeSingle();
  if (!t) return null;

  if (t.source === "splitwise" && t.source_ref) {
    const { data: entry } = await supabase
      .from("splitwise_entries")
      .select("category_name, cost")
      .eq("splitwise_id", Number(t.source_ref))
      .maybeSingle();
    return { kind: "materialized", splitwiseCategoryName: entry?.category_name ?? null, cost: entry?.cost ?? null };
  }

  if (t.linked_transaction_id) {
    const { data: linked } = await supabase
      .from("transactions")
      .select("merchant, posted_date, amount, splitwise_total")
      .eq("id", t.linked_transaction_id)
      .maybeSingle();
    if (linked) return { kind: "linked", ...linked };
  }

  // Covers real Settle-up rows AND confirmed expense matches that have no
  // materialized counterpart to link to (money fronted that's fully owed
  // back, e.g. a loan) — not gated on category name, since that's whatever
  // you manually set it to.
  const { data: suggestion } = await supabase
    .from("splitwise_match_suggestions")
    .select("splitwise_description, splitwise_date, counterparty")
    .eq("transaction_id", transactionId)
    .eq("status", "confirmed")
    .maybeSingle();
  if (suggestion) return { kind: "settled", ...suggestion };

  return null;
}

/**
 * Marks an existing expense (SimpleFIN/CSV-synced or otherwise) as split
 * with other people — reuses the same two-row pattern Splitwise
 * reconciliation already uses (see mark_transaction_split() SQL), so the
 * original row's `amount` is never mutated and stays safe across future
 * syncs. Works regardless of whether Splitwise is connected — gated only
 * on this specific transaction not already being linked to something else.
 */
export async function markTransactionSplit(transactionId: string, shareAmount: number, categoryId: string | null): Promise<string> {
  const supabase = await createSignedInClient();
  const { data, error } = await supabase.rpc("mark_transaction_split", {
    p_transaction_id: transactionId,
    p_share_amount: shareAmount,
    p_category_id: categoryId,
  });
  if (error) throw new Error(error.message);
  await refreshDerived(supabase);
  revalidatePath("/transactions");
  revalidatePath("/");
  return data;
}

/**
 * Re-edits an active split's share amount/category. `transactionId` is the
 * net-share row's OWN id — the one still visible in the list — not the
 * (now-hidden) original row's; the share row already carries everything
 * needed to render its own edit panel (its current amount, category, and
 * `split_total_amount`), so there's no detail to fetch first.
 */
export async function updateTransactionSplit(transactionId: string, shareAmount: number, categoryId: string | null): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase.rpc("update_transaction_split", {
    p_transaction_id: transactionId,
    p_share_amount: shareAmount,
    p_category_id: categoryId,
  });
  if (error) throw new Error(error.message);
  await refreshDerived(supabase);
  revalidatePath("/transactions");
  revalidatePath("/");
}

/**
 * Undoes a split, addressed by the net-share row's own id. If an original
 * bank-synced row supersedes it, that row's category/link are restored and
 * the share row is deleted; a from-scratch manual split (no original row
 * to fall back to) just stops being flagged as a split instead.
 */
export async function removeTransactionSplit(transactionId: string): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase.rpc("remove_transaction_split", { p_transaction_id: transactionId });
  if (error) throw new Error(error.message);
  await refreshDerived(supabase);
  revalidatePath("/transactions");
  revalidatePath("/");
}

/**
 * General-purpose manual transaction entry. Account, transfer, and split
 * are independent choices from the caller's point of view — `accountId`
 * is null exactly when the form's account picker was set to "Someone else
 * paid" (a deliberate choice made client-side, not inferred here from
 * `isSplit`), so you can just as easily pay from your own account AND
 * split it (only part of it is really yours) as have no account at all.
 * source='manual' was defined in the schema from the start but never
 * actually used anywhere until now.
 */
export async function addManualTransaction(input: {
  postedDate: string;
  merchant: string;
  categoryId: string | null;
  isIncome: boolean;
  isTransfer: boolean;
  isSplit: boolean;
  accountId: string | null;
  amount: number;
  splitTotalAmount: number | null;
}): Promise<void> {
  const supabase = await createSignedInClient();
  const merchant = input.merchant.trim();
  if (!merchant) throw new Error("Name is required");
  if (!(input.amount > 0)) throw new Error("Amount must be greater than 0");
  if (input.isTransfer && input.accountId == null) throw new Error("Transfers need an account");
  if (input.isTransfer && input.isSplit) throw new Error("A transaction can't be both a transfer and a split expense");
  if (input.isIncome && input.isSplit) throw new Error("Split expenses must be an expense, not income");

  const categoryId = input.isTransfer ? null : input.categoryId;

  const { error } = await supabase.from("transactions").insert({
    posted_date: input.postedDate,
    merchant,
    account_id: input.accountId,
    amount: input.isIncome ? Math.abs(input.amount) : -Math.abs(input.amount),
    category_id: categoryId,
    category_source: "manual",
    source: "manual",
    split_total_amount: input.splitTotalAmount,
    ...(input.isTransfer ? { flow: "transfer", flow_source: "manual" } : {}),
  });
  if (error) throw new Error(error.message);
  await refreshDerived(supabase);

  revalidatePath("/transactions");
  revalidatePath("/");
}

/**
 * Marks a transaction to count toward `months` worth of budget totals
 * instead of just the one month it posted in — an insurance payment
 * covering six months, say. The real transaction (amount, date, account, category)
 * is never touched; only buildExpenseCategoryBudgets() (via
 * applyAmortizations() in budget-totals.ts) reads this when computing
 * budget actuals/suggestions. Net worth, cash flow, Splitwise, and
 * category trends all keep seeing the real transaction untouched.
 */
export async function amortizeTransaction(transactionId: string, months: number): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase
    .from("transaction_amortizations")
    .upsert({ transaction_id: transactionId, months }, { onConflict: "transaction_id" });
  if (error) throw new Error(error.message);

  revalidatePath("/transactions");
  revalidatePath("/");
  revalidatePath("/budget");
}

export async function removeAmortization(transactionId: string): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase.from("transaction_amortizations").delete().eq("transaction_id", transactionId);
  if (error) throw new Error(error.message);

  revalidatePath("/transactions");
  revalidatePath("/");
  revalidatePath("/budget");
}
