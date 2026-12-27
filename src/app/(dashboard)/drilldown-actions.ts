"use server";

import { createSignedInClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/paginate";
import { cashAmount, incomeAmount, one, reportDate, spendAmount } from "@/lib/tx-helpers";
import type { DrillFilter, DrillResult, DrillRow } from "@/lib/drilldown";

function shiftDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00");
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The transactions behind one number on a chart or tile. Rows are read with
 * the same helpers the charts use, so the list adds up to the figure that
 * was clicked (see DrillKind). RLS scopes everything to the signed-in user.
 */
export async function loadDrilldown(filter: DrillFilter): Promise<DrillResult | { error: string }> {
  if (!DATE_RE.test(filter.from) || !DATE_RE.test(filter.to) || filter.from >= filter.to) return { error: "Bad date range" };
  const supabase = await createSignedInClient();

  const byPosted = filter.kind === "cash_in" || filter.kind === "cash_out";
  // Report date (effective date, else posted) can sit a little off the
  // posted date, so fetch a margin either side and filter exactly below.
  const fetchFrom = byPosted ? filter.from : shiftDays(filter.from, -45);
  const fetchTo = byPosted ? filter.to : shiftDays(filter.to, 45);

  const [rows, amortized, categories] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select(
          "id, posted_date, effective_date, amount, merchant, display_name, source, flow, flow_reason, is_reimbursable, category:categories(id, name, color_slot), account:accounts(name)",
        )
        .gte("posted_date", fetchFrom)
        .lt("posted_date", fetchTo)
        .order("posted_date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    filter.excludeSpread ? supabase.from("transaction_amortizations").select("transaction_id") : Promise.resolve({ data: [] }),
    supabase.from("categories").select("id, name, color_slot, kind").order("name"),
  ]);

  const spreadIds = new Set((amortized.data ?? []).map((a) => a.transaction_id));
  const wanted = filter.categories ? new Set(filter.categories) : null;

  const out: DrillRow[] = [];
  for (const t of rows) {
    const date = byPosted ? t.posted_date : reportDate(t);
    if (date < filter.from || date >= filter.to) continue;
    if (spreadIds.has(t.id)) continue;
    const cat = one(t.category);
    const catName = cat?.name ?? "Uncategorized";
    if (wanted && !wanted.has(catName)) continue;
    const name = t.display_name ?? t.merchant;
    if (filter.merchant != null && name !== filter.merchant) continue;

    let amount = 0;
    if (filter.kind === "spend") amount = spendAmount(t);
    else if (filter.kind === "income") amount = incomeAmount(t);
    else {
      const c = cashAmount(t);
      amount = filter.kind === "cash_in" ? (c > 0 ? c : 0) : c < 0 ? -c : 0;
    }
    if (amount === 0) continue;

    out.push({
      id: t.id,
      date,
      name,
      merchant: t.merchant,
      categoryId: cat?.id ?? null,
      category: cat?.name ?? null,
      colorSlot: cat?.color_slot ?? null,
      account: one(t.account)?.name ?? null,
      amount,
    });
  }
  out.sort((a, b) => (a.date === b.date ? b.amount - a.amount : b.date.localeCompare(a.date)));

  return {
    rows: out,
    total: out.reduce((s, r) => s + r.amount, 0),
    categoryId:
      filter.categories?.length === 1 ? ((categories.data ?? []).find((c) => c.name === filter.categories![0])?.id ?? null) : null,
    allCategories: (categories.data ?? []).map((c) => ({ id: c.id, name: c.name, colorSlot: c.color_slot, kind: c.kind })),
  };
}
