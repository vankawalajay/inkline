"use client";

import { useState, useTransition } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { removeTransactionFromTrip, setTripItemReimbursable } from "@/app/(dashboard)/trips/actions";
import { formatMoney, type BucketSummary, type TripItem } from "@/lib/trips";
import { Card } from "@/components/ui/card";

function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function TripBreakdown({
  tripId,
  isBusiness,
  spent,
  buckets,
  moneyBack,
}: {
  tripId: string;
  isBusiness: boolean;
  spent: number;
  buckets: BucketSummary[];
  moneyBack: TripItem[];
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());

  function toggle(bucket: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(bucket)) next.delete(bucket);
      else next.add(bucket);
      return next;
    });
  }

  return (
    <Card>
      <div className="flex items-baseline justify-between gap-3 mb-1">
        <h2 className="text-[15px] font-semibold">Where the money went</h2>
        <button
          onClick={() => setOpen(open.size === buckets.length ? new Set() : new Set(buckets.map((b) => b.bucket)))}
          className="text-2nd text-muted hover:text-ink"
        >
          {open.size === buckets.length && buckets.length > 0 ? "Collapse all" : "Expand all"}
        </button>
      </div>

      {buckets.length === 0 && (
        <p className="text-2nd text-ink-secondary py-2">
          Nothing on this trip yet. Charges in food, transport, shopping, travel and entertainment categories inside the
          trip dates attach on their own; anything else can be added from the Transactions page.
        </p>
      )}

      <div className="flex flex-col">
        {buckets.map((b) => {
          const isOpen = open.has(b.bucket);
          const pct = spent > 0 ? Math.round((b.total / spent) * 100) : 0;
          return (
            <div key={b.bucket} className="border-t border-line first:border-t-0">
              <button
                onClick={() => toggle(b.bucket)}
                aria-expanded={isOpen}
                className="w-full flex items-center gap-2 py-2.5 text-left hover:bg-surface-hover rounded-lg px-1 -mx-1"
              >
                {isOpen ? <ChevronDown size={15} className="text-muted shrink-0" /> : <ChevronRight size={15} className="text-muted shrink-0" />}
                <span className="text-[14px] font-semibold flex-1">{b.bucket}</span>
                <span className="text-2nd text-muted tabular-nums">
                  {b.count} · {pct}%
                </span>
                <span className="text-[14px] font-semibold tabular-nums w-24 text-right">{formatMoney(b.total)}</span>
              </button>
              {isOpen && (
                <div className="pl-6 pb-2 flex flex-col">
                  {b.items.map((i) => (
                    <ItemRow key={i.txId} item={i} tripId={tripId} isBusiness={isBusiness} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {moneyBack.length > 0 && (
        <div className="mt-3 pt-3 border-t border-line">
          <h3 className="text-2nd font-semibold text-ink-secondary mb-1">Money back</h3>
          {moneyBack.map((i) => (
            <ItemRow key={i.txId} item={i} tripId={tripId} isBusiness={false} />
          ))}
        </div>
      )}
    </Card>
  );
}

function ItemRow({ item, tripId, isBusiness }: { item: TripItem; tripId: string; isBusiness: boolean }) {
  const [pending, startTransition] = useTransition();
  const shared = item.fullCost != null && item.fullCost > Math.abs(item.amount);
  const meta = [item.categoryName ?? "Uncategorized", item.viaSplitwise ? "Splitwise" : item.accountName, item.source === "auto" ? "matched by date" : "added by you"]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={`flex items-start gap-3 py-2 border-t border-line first:border-t-0 ${pending ? "opacity-50" : ""}`}>
      <div className="text-2nd text-ink-secondary w-12 shrink-0 pt-px">{shortDate(item.date)}</div>
      <div className="min-w-0 flex-1">
        <div className="text-2nd font-semibold truncate">{item.name}</div>
        <div className="text-cap text-muted">{meta}</div>
        <div className="flex items-center gap-3 mt-1">
          {isBusiness && item.amount < 0 && (
            <label className="flex items-center gap-1.5 text-cap text-ink-secondary">
              <input
                type="checkbox"
                checked={item.reimbursable}
                disabled={pending}
                onChange={(e) => startTransition(() => setTripItemReimbursable(tripId, item.linkTxId, e.target.checked))}
              />
              Reimbursable
            </label>
          )}
          <button
            onClick={() => startTransition(() => removeTransactionFromTrip(tripId, item.linkTxId))}
            disabled={pending}
            className="text-cap text-muted hover:text-critical underline decoration-dotted"
          >
            Not part of this trip
          </button>
        </div>
      </div>
      <div className="text-right shrink-0">
        <div className={`text-2nd font-mono tabular-nums ${item.amount > 0 ? "text-good" : ""}`}>
          {item.amount > 0 ? "+" : ""}
          {formatMoney(Math.abs(item.amount), true)}
        </div>
        {shared && <div className="text-cap text-muted tabular-nums">of {formatMoney(item.fullCost!, true)}</div>}
      </div>
    </div>
  );
}
