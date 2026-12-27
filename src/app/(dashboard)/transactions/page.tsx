import { createClient } from "@/lib/supabase/server";
import {
  TransactionsTable,
  type CoveredCharge,
  type PartnerLeg,
  type PendingSuggestion,
} from "@/components/transactions-table";
import { TransactionsFilters } from "@/components/transactions-filters";
import { AddTransactionForm } from "@/components/add-transaction-form";
import { ImportStatementToggle } from "@/components/import-statement-toggle";
import { Pagination } from "@/components/ui/pagination";
import { Card } from "@/components/ui/card";
import { getCronRunTimes } from "@/lib/cron-runs";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { PageActions } from "@/components/page-actions";
import { ConnectionsStatus } from "@/components/connections-status";
import Link from "next/link";
import { InfoTip } from "@/components/ui/info-tip";
import { formatUsd } from "@/lib/format";

const PAGE_SIZE = 50;

const VIEWS = ["all", "spending", "income", "moved", "investing", "shared", "review"] as const;

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();

  const page = Math.max(1, parseInt(first(sp.page), 10) || 1);
  const q = first(sp.q);
  const categoryParam = first(sp.category);
  const accountParam = first(sp.account);
  const accountType = first(sp.type);
  const viewParam = first(sp.view);
  const view = (VIEWS as readonly string[]).includes(viewParam) ? viewParam : "all";
  const showInvestment = first(sp.inv) === "1";
  const dateFrom = first(sp.from);
  const dateTo = first(sp.to);

  const [{ data: categories }, { data: accounts }, { data: trips }, cronRuns] = await Promise.all([
    supabase.from("categories").select("id, name, color_slot, kind").order("name"),
    supabase.from("accounts").select("id, name, type").eq("is_active", true).order("name"),
    supabase.from("trips").select("id, name, start_date, end_date, kind").order("start_date", { ascending: false }),
    getCronRunTimes(supabase),
  ]);

  const filterArgs = {
    p_search: q || null,
    p_category_id: categoryParam && categoryParam !== "uncategorized" ? categoryParam : null,
    p_uncategorized: categoryParam === "uncategorized",
    p_account_id: accountParam && accountParam !== "splitwise" ? accountParam : null,
    p_splitwise_only: accountParam === "splitwise",
    p_account_type: accountType || null,
    p_view: view,
    p_show_investment: showInvestment,
    p_date_from: dateFrom || null,
    p_date_to: dateTo || null,
  };
  // Totals for everything filtered, not just this page. A database without
  // filter_transactions_totals yet just gets no totals line.
  const [{ data: filtered }, { data: totalsRows, error: totalsError }] = await Promise.all([
    supabase.rpc("filter_transactions_v2", { ...filterArgs, p_limit: PAGE_SIZE, p_offset: (page - 1) * PAGE_SIZE }),
    supabase.rpc("filter_transactions_totals", filterArgs),
  ]);
  const totals = !totalsError && totalsRows?.[0] ? totalsRows[0] : null;

  // An empty page comes back as one row with a null id, carrying only the
  // hidden investment count.
  const ids = (filtered ?? []).flatMap((r) => (r.id ? [r.id] : []));
  const totalCount = ids.length ? (filtered?.[0]?.total_count ?? 0) : 0;
  const hiddenInvestmentCount = filtered?.[0]?.hidden_investment_count ?? 0;

  // filter_transactions_v2 decides which ids, in which order — .in() doesn't
  // preserve that order, so the joined rows are re-sorted to match it below.
  const { data: rows } = ids.length
    ? await supabase
        .from("transactions")
        .select(
          "id, posted_date, effective_date, merchant, display_name, amount, account_id, source, flow, flow_source, flow_reason, flow_review, transfer_partner_id, is_pending, is_reimbursable, category_id, linked_transaction_id, splitwise_total, split_total_amount, note, category:categories(id, name, color_slot), account:accounts(name, type), amortization:transaction_amortizations(months), trip_links:trip_transactions(trip_id, status)",
        )
        .in("id", ids)
    : { data: [] };

  const orderIndex = new Map(ids.map((id, i) => [id, i]));
  const transactions = (rows ?? []).slice().sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));

  // The rows the server folded away, for the visible page only: the other
  // leg of each transfer, the card charge behind each share row, and any
  // Splitwise match still waiting for a yes/no.
  const partnerIds = transactions.flatMap((t) => (t.transfer_partner_id ? [t.transfer_partner_id] : []));
  const [{ data: partnerRows }, { data: coveredRows }, { data: suggestionRows }] = ids.length
    ? await Promise.all([
        partnerIds.length
          ? supabase.from("transactions").select("id, posted_date, amount, flow, account:accounts(name, type)").in("id", partnerIds)
          : Promise.resolve({ data: [] }),
        supabase
          .from("transactions")
          .select("id, posted_date, amount, merchant, linked_transaction_id, account:accounts(name)")
          .eq("flow", "covered")
          .in("linked_transaction_id", ids),
        supabase
          .from("splitwise_match_suggestions")
          .select("id, transaction_id, splitwise_id, splitwise_description, splitwise_date, counterparty, splitwise_amount, match_type, score")
          .eq("status", "pending")
          .in("transaction_id", ids)
          .order("score", { ascending: false, nullsFirst: false }),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];

  const partners: Record<string, PartnerLeg> = {};
  for (const p of partnerRows ?? []) partners[p.id] = p;
  const covered: Record<string, CoveredCharge> = {};
  for (const c of coveredRows ?? []) if (c.linked_transaction_id && !covered[c.linked_transaction_id]) covered[c.linked_transaction_id] = c;
  // Only suggestions you could still act on (same rule as the "review" view
  // in filter_transactions_v2): not on a charge a share already covers, not
  // on a row with a confirmed match, not for a Splitwise entry already
  // confirmed against another row — confirming those would double-link.
  const pendingRows = suggestionRows ?? [];
  const { data: confirmedRows } = pendingRows.length
    ? await supabase
        .from("splitwise_match_suggestions")
        .select("transaction_id, splitwise_id")
        .eq("status", "confirmed")
        .or(
          `transaction_id.in.(${pendingRows.map((s) => s.transaction_id).join(",")}),splitwise_id.in.(${pendingRows.map((s) => s.splitwise_id).join(",")})`,
        )
    : { data: [] };
  const confirmedTx = new Set((confirmedRows ?? []).map((c) => c.transaction_id));
  const confirmedEntries = new Set((confirmedRows ?? []).map((c) => c.splitwise_id));
  const linkedIds = new Set(transactions.filter((t) => t.linked_transaction_id).map((t) => t.id));
  // Best-scored first, so the first one seen per transaction is the one shown.
  const suggestions: Record<string, PendingSuggestion> = {};
  for (const s of pendingRows) {
    if (suggestions[s.transaction_id] || linkedIds.has(s.transaction_id)) continue;
    if (confirmedTx.has(s.transaction_id) || confirmedEntries.has(s.splitwise_id)) continue;
    suggestions[s.transaction_id] = s;
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <>
      <header className="flex items-start justify-between gap-3 px-4 md:px-8 pt-6">
        <div>
          <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">Transactions</h1>
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[14px] text-ink-secondary mt-1 max-w-2xl tabular-nums">
            <span className="font-[var(--font-display)] italic text-muted">
              {totalCount.toLocaleString()} {totalCount === 1 ? "transaction" : "transactions"}
              <InfoTip label="About this list" className="ml-1">
                One row per real event: a transfer shows both sides, a shared bill shows your share. Categorize one and
                apply it to every matching merchant at once. Out is spending net of refunds and In is income, across every
                page of the filtered list; transfers, card payments and investing aren&rsquo;t in either.
              </InfoTip>
            </span>
            {totals && (Number(totals.spent) !== 0 || Number(totals.income) !== 0) && (
              <>
                {Number(totals.spent) !== 0 && (
                  <span>
                    Out <b className="text-ink">{formatUsd(Number(totals.spent))}</b>
                  </span>
                )}
                {Number(totals.income) !== 0 && (
                  <span>
                    In <b className="text-ink">{formatUsd(Number(totals.income))}</b>
                  </span>
                )}
                {Number(totals.spent) !== 0 && Number(totals.income) !== 0 && (
                  <span>
                    Net{" "}
                    <b className={Number(totals.income) - Number(totals.spent) < 0 ? "text-critical" : "text-good"}>
                      {formatUsd(Number(totals.income) - Number(totals.spent), { sign: true })}
                    </b>
                  </span>
                )}
              </>
            )}
          </p>
          <p className="text-cap text-muted mt-1">Data last synced {formatRelativeTime(cronRuns.daily_accounts)}</p>
        </div>
        <PageActions status={<ConnectionsStatus />}>
          <Link href="/settings" className="rounded-xl bg-accent text-paper text-[14px] font-semibold px-4 py-2 text-center">
            Manage accounts
          </Link>
        </PageActions>
      </header>

      <main className="px-4 md:px-8 pb-10 pt-5 flex flex-col gap-4">
          {/* Side by side while closed; either opens as a full-width card. */}
          <div className="flex flex-wrap gap-2 items-start">
            <AddTransactionForm categories={categories ?? []} accounts={accounts ?? []} />
            <ImportStatementToggle />
          </div>

          <TransactionsFilters
            categories={categories ?? []}
            accounts={accounts ?? []}
            hiddenInvestmentCount={Number(hiddenInvestmentCount)}
          />

          <Card>
            <TransactionsTable
              // A new filter or page starts fresh (drops rows pinned for a pending "apply to N more?").
              key={[q, categoryParam, accountParam, accountType, view, showInvestment, dateFrom, dateTo, page].join("|")}
              transactions={transactions}
              categories={categories ?? []}
              trips={trips ?? []}
              partners={partners}
              covered={covered}
              suggestions={suggestions}
            />
          </Card>

          <Pagination page={page} totalPages={totalPages} totalCount={totalCount} pageSize={PAGE_SIZE} />
      </main>
    </>
  );
}
