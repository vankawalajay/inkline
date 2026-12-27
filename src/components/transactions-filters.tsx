"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Select } from "@/components/ui/select";
import { DateInput } from "@/components/ui/date-input";
import { buildSearchParams } from "@/lib/query-string";
import type { AccountType } from "@/lib/database.types";
import { ACCOUNT_TYPE_LABELS } from "@/lib/account-types";

interface CategoryOption {
  id: string;
  name: string;
}

interface AccountOption {
  id: string;
  name: string;
  type: AccountType;
}

// What a row counts as, not which account it's in — see p_view in
// filter_transactions_v2 (supabase/migrations/20261216000000_transactions_views.sql).
const VIEWS: { value: string; label: string; title: string }[] = [
  { value: "all", label: "All", title: "Every real event, one row each" },
  { value: "spending", label: "Spending", title: "Purchases and refunds, including your share of shared bills" },
  { value: "income", label: "Income", title: "Money you earned" },
  { value: "moved", label: "Moved", title: "Transfers between your accounts and card payments — never spending or income" },
  { value: "investing", label: "Investing", title: "Money into or out of investment accounts, and activity inside them" },
  { value: "shared", label: "Shared", title: "Splitwise shares, splits, settle-ups and money lent or paid back" },
  { value: "review", label: "Needs review", title: "Uncategorized spending, possible transfers with more than one match, and Splitwise matches to confirm" },
];

const FILTER_KEYS = ["q", "category", "account", "type", "view", "inv", "from", "to"];
const PANEL_KEYS = ["category", "account", "type", "from", "to"];

export function TransactionsFilters({
  categories,
  accounts,
  hiddenInvestmentCount,
}: {
  categories: CategoryOption[];
  accounts: AccountOption[];
  /** Rows inside investment accounts left out of this result (0 when they're shown). */
  hiddenInvestmentCount: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();

  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function navigate(updates: Record<string, string | null>) {
    const qs = buildSearchParams(searchParams, { ...updates, page: null });
    startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname));
  }

  function handleSearchChange(value: string) {
    setSearch(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => navigate({ q: value || null }), 350);
  }

  function clearAll() {
    setSearch("");
    startTransition(() => router.push(pathname));
  }

  const hasFilters = FILTER_KEYS.some((k) => searchParams.get(k));
  const activeCount = PANEL_KEYS.filter((k) => searchParams.get(k)).length;
  const [open, setOpen] = useState(activeCount > 0);
  const view = searchParams.get("view") ?? "all";
  const showingInvestment = searchParams.get("inv") === "1";

  return (
    <div className="flex flex-col gap-2.5">
    <div className="flex items-center gap-2 flex-wrap">
      <div role="group" aria-label="Show" className="flex gap-1.5 overflow-x-auto -mx-4 px-4 md:mx-0 md:px-0 md:flex-wrap pb-0.5">
        {VIEWS.map((v) => {
          const on = view === v.value;
          return (
            <button
              key={v.value}
              type="button"
              aria-pressed={on}
              title={v.title}
              onClick={() => navigate({ view: v.value === "all" ? null : v.value })}
              className={`shrink-0 rounded-full border px-3 py-1 text-2nd font-semibold whitespace-nowrap ${
                on ? "border-accent bg-accent text-paper" : "border-line bg-surface text-ink-secondary hover:bg-surface-hover"
              }`}
            >
              {v.label}
            </button>
          );
        })}
      </div>
      {(hiddenInvestmentCount > 0 || showingInvestment) && (
        <button
          type="button"
          aria-pressed={showingInvestment}
          onClick={() => navigate({ inv: showingInvestment ? null : "1" })}
          title="Buys, sells and dividends inside brokerage and retirement accounts. They never count as spending or income."
          className="text-2nd text-accent font-semibold underline decoration-dotted"
        >
          {showingInvestment
            ? "Hide investment-account activity"
            : `Show ${hiddenInvestmentCount.toLocaleString()} investment-account row${hiddenInvestmentCount === 1 ? "" : "s"}`}
        </button>
      )}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="text"
        placeholder="Search merchant…"
        value={search}
        onChange={(e) => handleSearchChange(e.target.value)}
        className="rounded-xl border border-line bg-surface px-3 py-2 text-[14px] outline-none focus:border-accent flex-1 min-w-0 lg:flex-none lg:w-[200px]"
      />
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`lg:hidden shrink-0 rounded-xl border px-3 py-2 text-[14px] font-semibold ${
          activeCount > 0 ? "border-accent text-accent bg-[var(--accent-soft)]" : "border-line bg-surface text-ink-secondary"
        }`}
      >
        Filters{activeCount > 0 ? ` · ${activeCount}` : ""}
      </button>

      {/* Below lg the filters fold behind the button; at lg they sit inline with search. */}
      <div className={`${open ? "flex" : "hidden"} lg:contents w-full flex-wrap items-center gap-2`}>
      <Select
        value={searchParams.get("category") ?? ""}
        onChange={(e) => navigate({ category: e.target.value || null })}
        className="w-auto"
      >
        <option value="">All categories</option>
        <option value="uncategorized">Uncategorized</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>

      <Select
        value={searchParams.get("account") ?? ""}
        onChange={(e) => navigate({ account: e.target.value || null })}
        className="w-auto"
      >
        <option value="">All accounts</option>
        <option value="splitwise">Splitwise</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </Select>

      <Select
        value={searchParams.get("type") ?? ""}
        onChange={(e) => navigate({ type: e.target.value || null })}
        className="w-auto"
      >
        <option value="">All account types</option>
        {Object.entries(ACCOUNT_TYPE_LABELS).map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </Select>

      <div className="flex items-center gap-1.5">
        <DateInput value={searchParams.get("from") ?? ""} onChange={(e) => navigate({ from: e.target.value || null })} />
        <span className="text-muted text-[12px]">to</span>
        <DateInput value={searchParams.get("to") ?? ""} onChange={(e) => navigate({ to: e.target.value || null })} />
      </div>
      </div>

      {hasFilters && (
        <button onClick={clearAll} className="text-[12px] text-accent font-semibold underline">
          Clear filters
        </button>
      )}
    </div>
    </div>
  );
}
