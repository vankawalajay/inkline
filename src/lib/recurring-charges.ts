import { one } from "@/lib/tx-helpers";

export interface RecurringCharge {
  name: string;
  accountName: string;
  cadence: "Monthly" | "Weekly" | "Irregular";
  count: number;
  lastAmount: number;
  avgAmount: number;
  categoryName: string | null;
}

interface RecurringInputTx {
  posted_date: string;
  amount: number;
  merchant: string;
  display_name: string | null;
  account_id: string | null;
  category?: { name: string } | { name: string }[] | null;
  account?: { name: string } | { name: string }[] | null;
}

// Groups by (merchant, account, display_name) so two different
// subscriptions on the same raw merchant (e.g. Apple) don't get lumped
// together, then classifies by the gap between occurrences. Shared by the
// Insights recurring-charges list and the spending-analysis route so
// subscription detection isn't implemented twice.
export function detectRecurringCharges(transactions: RecurringInputTx[]): RecurringCharge[] {
  interface Group {
    name: string;
    accountName: string;
    categoryName: string | null;
    dates: Date[];
    amounts: number[];
  }
  const groups = new Map<string, Group>();
  for (const t of transactions) {
    if (t.amount >= 0) continue;
    const account = one(t.account);
    const cat = one(t.category);
    if (!cat?.name) continue;
    const name = t.display_name ?? t.merchant;
    const key = `${t.merchant}|${t.account_id}|${t.display_name ?? ""}`;
    const g = groups.get(key) ?? { name, accountName: account?.name ?? "—", categoryName: cat?.name ?? null, dates: [], amounts: [] };
    g.dates.push(new Date(t.posted_date));
    g.amounts.push(Math.abs(t.amount));
    groups.set(key, g);
  }

  const recurringCharges: RecurringCharge[] = [];
  for (const g of groups.values()) {
    if (g.dates.length < 2) continue;
    g.dates.sort((a, b) => a.getTime() - b.getTime());
    const gaps: number[] = [];
    for (let i = 1; i < g.dates.length; i++) {
      gaps.push((g.dates[i].getTime() - g.dates[i - 1].getTime()) / 86400000);
    }
    const avgGap = gaps.reduce((s, x) => s + x, 0) / gaps.length;
    const cadence: RecurringCharge["cadence"] = avgGap >= 20 && avgGap <= 40 ? "Monthly" : avgGap >= 5 && avgGap <= 9 ? "Weekly" : "Irregular";
    recurringCharges.push({
      name: g.name,
      accountName: g.accountName,
      cadence,
      count: g.dates.length,
      lastAmount: g.amounts[g.amounts.length - 1],
      avgAmount: g.amounts.reduce((s, x) => s + x, 0) / g.amounts.length,
      categoryName: g.categoryName,
    });
  }
  recurringCharges.sort((a, b) => {
    if (a.cadence === "Monthly" && b.cadence !== "Monthly") return -1;
    if (b.cadence === "Monthly" && a.cadence !== "Monthly") return 1;
    return b.avgAmount - a.avgAmount;
  });
  return recurringCharges;
}
