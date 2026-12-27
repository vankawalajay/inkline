"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { loadDrilldown } from "@/app/(dashboard)/drilldown-actions";
import {
  bulkApplyCategoryByMerchant,
  countUncategorizedByMerchant,
  updateTransactionCategory,
} from "@/app/(dashboard)/transactions/actions";
import type { DrillFilter, DrillResult, DrillRow } from "@/lib/drilldown";
import { formatUsd } from "@/lib/format";
import { Select } from "@/components/ui/select";

type CategoryOption = DrillResult["allCategories"][number];

// Same rule as the Transactions table: transfer-kind categories are set by
// automated flows, except these two, which people pick by hand.
const HAND_PICKED_TRANSFER_CATEGORIES = new Set(["Reimbursement", "Splitwise covered"]);
function pickable(categories: CategoryOption[], currentId: string | null): CategoryOption[] {
  return categories.filter((c) => c.kind !== "transfer" || HAND_PICKED_TRANSFER_CATEGORIES.has(c.name) || c.id === currentId);
}

/**
 * One transaction in the popup, with its category editable in place —
 * same save as the Transactions page (it also teaches the merchant rule),
 * and the same offer to file the merchant's other uncategorized rows.
 */
function DrillRowView({ row, categories, onChanged }: { row: DrillRow; categories: CategoryOption[]; onChanged: () => void }) {
  const [categoryId, setCategoryId] = useState(row.categoryId);
  const [pending, startTransition] = useTransition();
  const [bulk, setBulk] = useState<{ count: number; categoryId: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const current = categories.find((c) => c.id === categoryId) ?? null;

  function change(value: string) {
    const next = value || null;
    setCategoryId(next);
    setBulk(null);
    setMessage(null);
    startTransition(async () => {
      try {
        await updateTransactionCategory(row.id, next);
        onChanged();
        if (next) {
          const count = await countUncategorizedByMerchant(row.merchant, row.id);
          if (count > 0) setBulk({ count, categoryId: next });
        }
      } catch {
        setCategoryId(row.categoryId);
        setMessage("Couldn't save that category.");
      }
    });
  }

  function applyBulk() {
    if (!bulk) return;
    startTransition(async () => {
      const n = await bulkApplyCategoryByMerchant(row.merchant, bulk.categoryId);
      setBulk(null);
      setMessage(`Applied to ${n} more`);
      onChanged();
    });
  }

  return (
    <div className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-start gap-x-3 py-2 border-b border-line last:border-b-0">
      <span className="text-cap text-muted tabular-nums pt-0.5">{dayLabel(row.date)}</span>
      <div className="min-w-0">
        <div className="text-2nd font-semibold truncate">{row.name}</div>
        <div className="flex items-center gap-1.5 min-w-0">
          <Select
            value={categoryId ?? ""}
            disabled={pending}
            onChange={(e) => change(e.target.value)}
            variant="quiet"
            className="w-auto max-w-full -ml-1.5 text-cap"
            style={{ color: current ? `var(--cat-${current.colorSlot})` : "var(--muted)" }}
            aria-label={`Category for ${row.name}`}
          >
            <option value="">Uncategorized</option>
            {pickable(categories, categoryId).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          {row.account && <span className="text-cap text-muted truncate">· {row.account}</span>}
        </div>
        {bulk && (
          <div className="flex flex-wrap items-baseline gap-x-2 text-cap mt-0.5">
            <button type="button" onClick={applyBulk} disabled={pending} className="text-accent font-semibold underline text-left">
              Apply to {bulk.count} more &ldquo;{row.merchant}&rdquo;?
            </button>
            <button type="button" onClick={() => setBulk(null)} disabled={pending} className="text-muted underline decoration-dotted">
              Not now
            </button>
          </div>
        )}
        {message && <div className="text-cap text-muted mt-0.5">{message}</div>}
      </div>
      <span className="font-mono text-2nd tabular-nums text-right pt-0.5">{formatUsd(row.amount, { cents: true })}</span>
    </div>
  );
}

// "Show me the transactions behind this number": any chart bar, category
// row or tile can open one shared popup listing them. The provider sits in
// the dashboard layout; client charts call useDrilldown(), server-rendered
// rows wrap themselves in <DrillTrigger>.

const DrillContext = createContext<((filter: DrillFilter) => void) | null>(null);

/** Opens the drill-down popup; a no-op outside the dashboard. */
export function useDrilldown(): (filter: DrillFilter) => void {
  return useContext(DrillContext) ?? (() => {});
}

/** A button around anything server-rendered that should open a drill-down. */
export function DrillTrigger({ filter, className = "", children }: { filter: DrillFilter; className?: string; children: ReactNode }) {
  const open = useDrilldown();
  return (
    <button type="button" onClick={() => open(filter)} className={`text-left cursor-pointer ${className}`} title="See these transactions">
      {children}
    </button>
  );
}

function dayLabel(date: string): string {
  return new Date(date + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function dayBefore(date: string): string {
  const d = new Date(date + "T00:00:00");
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function rangeText(from: string, to: string): string {
  const last = dayBefore(to);
  return from === last ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(last)}`;
}

export function DrilldownProvider({ children }: { children: ReactNode }) {
  const [filter, setFilter] = useState<DrillFilter | null>(null);
  const [result, setResult] = useState<DrillResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  // A category changed in the popup: the page behind it is stale until it
  // re-renders, so refresh it when the popup closes.
  const dirty = useRef(false);
  const router = useRouter();

  const open = useCallback((f: DrillFilter) => {
    const id = ++requestId.current;
    setFilter(f);
    setResult(null);
    setError(null);
    loadDrilldown(f)
      .then((r) => {
        if (id !== requestId.current) return;
        if ("error" in r) setError(r.error);
        else setResult(r);
      })
      .catch(() => id === requestId.current && setError("Couldn't load these transactions."));
  }, []);

  const close = useCallback(() => {
    requestId.current++;
    setFilter(null);
    if (dirty.current) {
      dirty.current = false;
      router.refresh();
    }
  }, [router]);

  useEffect(() => {
    if (!filter) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [filter, close]);

  // "Open in Transactions": the same dates (that page's end date is
  // inclusive and by posted date), plus the category or merchant search.
  const href = (() => {
    if (!filter) return "/transactions";
    const p = new URLSearchParams({ from: filter.from, to: dayBefore(filter.to) });
    if (filter.categories?.length === 1) {
      if (filter.categories[0] === "Uncategorized") p.set("category", "uncategorized");
      else if (result?.categoryId) p.set("category", result.categoryId);
    }
    if (filter.merchant) p.set("q", filter.merchant);
    return `/transactions?${p.toString()}`;
  })();

  return (
    <DrillContext.Provider value={open}>
      {children}
      {/* Portalled to <body>: inside the page container it would sit under
          the fixed sidebar, nav and AI button. */}
      {filter &&
        createPortal(
        <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center" role="presentation">
          <div className="absolute inset-0 bg-ink/30" onClick={close} aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={filter.title}
            className="relative w-full md:max-w-xl max-h-[85vh] md:max-h-[80vh] bg-surface border border-line rounded-t-2xl md:rounded-2xl shadow-[var(--shadow-card)] flex flex-col overflow-hidden"
          >
            <div className="px-4 md:px-5 pt-4 pb-3 border-b border-line shrink-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-[var(--font-display)] text-title font-semibold truncate">{filter.title}</div>
                  <div className="text-2nd text-muted mt-0.5">
                    {rangeText(filter.from, filter.to)}
                    {result && (
                      <>
                        {" · "}
                        {result.rows.length} transaction{result.rows.length === 1 ? "" : "s"} ·{" "}
                        <span className="font-mono tabular-nums text-ink">{formatUsd(result.total, { cents: true })}</span>
                      </>
                    )}
                  </div>
                  {filter.note && <div className="text-cap text-ink-secondary mt-1">{filter.note}</div>}
                </div>
                <button
                  ref={closeRef}
                  type="button"
                  onClick={close}
                  aria-label="Close"
                  className="shrink-0 w-8 h-8 -mr-1.5 rounded-lg flex items-center justify-center text-muted hover:text-ink hover:bg-surface-hover"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1 px-4 md:px-5">
              {error && <p className="py-6 text-2nd text-critical">{error}</p>}
              {!error && !result && <p className="py-6 text-2nd text-muted">Loading…</p>}
              {result && result.rows.length === 0 && <p className="py-6 text-2nd text-muted">No transactions here.</p>}
              {result &&
                result.rows.map((r) => (
                  <DrillRowView key={r.id} row={r} categories={result.allCategories} onChanged={() => (dirty.current = true)} />
                ))}
            </div>

            <div className="px-4 md:px-5 py-3 border-t border-line shrink-0 flex justify-end">
              <Link href={href} onClick={close} className="text-2nd font-semibold text-accent hover:underline">
                Open in Transactions →
              </Link>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </DrillContext.Provider>
  );
}
