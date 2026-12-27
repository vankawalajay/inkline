"use client";

import { useState, useTransition } from "react";
import { addTransactionToTrip, dismissTripSuggestion } from "@/app/(dashboard)/trips/actions";
import { formatMoney } from "@/lib/trips";
import { Card } from "@/components/ui/card";

export interface TripSuggestion {
  id: string;
  date: string;
  name: string;
  amount: number;
  categoryName: string | null;
  accountName: string | null;
  group: "before" | "after" | "reimbursement";
}

const GROUPS: { key: TripSuggestion["group"]; title: string; hint: string }[] = [
  { key: "before", title: "Booked before the trip?", hint: "Flights, stays and travel charges from the 60 days before it started." },
  { key: "after", title: "Posted after you got back?", hint: "Card charges often post a few days late." },
  { key: "reimbursement", title: "Reimbursement received?", hint: "Deposits that look like expense reimbursements since the trip started." },
];

function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function TripSuggestions({ tripId, suggestions }: { tripId: string; suggestions: TripSuggestion[] }) {
  const groups = GROUPS.map((g) => ({ ...g, items: suggestions.filter((s) => s.group === g.key).slice(0, 12) })).filter(
    (g) => g.items.length > 0,
  );
  if (groups.length === 0) return null;

  return (
    <Card>
      <h2 className="text-[15px] font-semibold">Might belong to this trip</h2>
      <div className="flex flex-col gap-4 mt-2">
        {groups.map((g) => (
          <div key={g.key}>
            <div className="text-2nd font-semibold text-ink-secondary">{g.title}</div>
            <div className="text-cap text-muted mb-1">{g.hint}</div>
            {g.items.map((s) => (
              <SuggestionRow key={s.id} suggestion={s} tripId={tripId} />
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}

function SuggestionRow({ suggestion: s, tripId }: { suggestion: TripSuggestion; tripId: string }) {
  const [pending, startTransition] = useTransition();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;

  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 border-t border-line first:border-t-0 ${pending ? "opacity-50" : ""}`}>
      <div className="text-2nd text-ink-secondary w-12 shrink-0">{shortDate(s.date)}</div>
      <div className="min-w-0 flex-1">
        <div className="text-2nd font-semibold truncate">{s.name}</div>
        <div className="text-cap text-muted truncate">{[s.categoryName ?? "Uncategorized", s.accountName].filter(Boolean).join(" · ")}</div>
      </div>
      <div className={`text-2nd font-mono tabular-nums shrink-0 ${s.amount > 0 ? "text-good" : ""}`}>
        {s.amount > 0 ? "+" : ""}
        {formatMoney(Math.abs(s.amount), true)}
      </div>
      <div className="flex items-center justify-end gap-1.5 shrink-0 w-full sm:w-auto">
        <button
          onClick={() => startTransition(async () => {
            await addTransactionToTrip(tripId, s.id);
            setHidden(true);
          })}
          disabled={pending}
          className="text-[12px] font-semibold text-accent border border-accent rounded-lg px-2 py-1 bg-[var(--accent-soft)] disabled:opacity-40"
        >
          Add
        </button>
        <button
          onClick={() => startTransition(async () => {
            await dismissTripSuggestion(tripId, s.id);
            setHidden(true);
          })}
          disabled={pending}
          className="text-[12px] text-muted hover:text-ink px-1.5 py-1 disabled:opacity-40"
          aria-label={`Not related: ${s.name}`}
        >
          Not related
        </button>
      </div>
    </div>
  );
}
