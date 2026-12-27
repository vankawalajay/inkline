"use client";

import { useState, useTransition } from "react";
import { confirmMatch, rejectMatch } from "@/app/(dashboard)/reconcile/actions";
import { one } from "@/lib/tx-helpers";
import { formatUsd } from "@/lib/format";

interface Account {
  name: string;
}

interface TransactionRef {
  id: string;
  posted_date: string;
  merchant: string;
  display_name: string | null;
  amount: number;
  note: string | null;
  account: Account | Account[] | null;
}

interface Entry {
  splitwise_id: number;
  my_paid_share: number;
  my_owed_share: number;
  cost: number;
  is_refund: boolean | null;
}

interface Suggestion {
  id: string;
  match_type: "expense" | "payment";
  splitwise_id: number;
  splitwise_description: string;
  splitwise_amount: number;
  splitwise_date: string;
  counterparty: string | null;
  score: number | null;
  status: string;
  transaction: TransactionRef | TransactionRef[] | null;
  entry: Entry | null;
}

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function fmtMoney(n: number) {
  return formatUsd(Math.abs(n), { cents: true });
}

export function ReconcileQueue({ suggestions }: { suggestions: Suggestion[] }) {
  const expenses = suggestions.filter((s) => s.match_type === "expense");
  const payments = suggestions.filter((s) => s.match_type === "payment");

  if (suggestions.length === 0) {
    return (
      <div className="bg-surface border border-line rounded-2xl p-8 text-center text-muted text-[14px]">
        Nothing to review right now. Sync again after your next Splitwise activity.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {expenses.length > 0 && (
        <section>
          <h2 className="font-[var(--font-display)] italic text-[14px] text-ink-secondary mb-3">Expenses</h2>
          <div className="flex flex-col gap-3">
            {expenses.map((s) => (
              <MatchCard key={s.id} s={s} />
            ))}
          </div>
        </section>
      )}
      {payments.length > 0 && (
        <section>
          <h2 className="font-[var(--font-display)] italic text-[14px] text-ink-secondary mb-3">Settle-ups</h2>
          <div className="flex flex-col gap-3">
            {payments.map((s) => (
              <MatchCard key={s.id} s={s} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function MatchCard({ s }: { s: Suggestion }) {
  const [pending, startTransition] = useTransition();
  const [resolved, setResolved] = useState<"confirmed" | "rejected" | null>(null);
  const tx = one(s.transaction);
  const account = tx ? one(tx.account) : null;

  if (!tx) return null;

  function handleConfirm() {
    startTransition(async () => {
      await confirmMatch(s.id);
      setResolved("confirmed");
    });
  }

  function handleReject() {
    startTransition(async () => {
      await rejectMatch(s.id);
      setResolved("rejected");
    });
  }

  // A refund's own share is what you paid in Splitwise's swapped-role refund entry, not what you owe.
  const isRefund = s.entry?.is_refund === true;
  const owed = (isRefund ? s.entry?.my_paid_share : s.entry?.my_owed_share) ?? null;
  const effect =
    s.match_type === "expense"
      ? isRefund
        ? owed && owed > 0.01
          ? `This ${fmtMoney(tx.amount)} refund is mostly your friends' money; only ${fmtMoney(owed)}, your share, comes back off your spending.`
          : `This ${fmtMoney(tx.amount)} refund belongs to your friends — it doesn't count as income.`
        : owed && owed > 0.01
          ? `This ${fmtMoney(tx.amount)} charge stops counting as spend; ${fmtMoney(owed)} — your actual share — counts instead.`
          : `This ${fmtMoney(tx.amount)} charge is money owed back to you — it stops counting as spend entirely.`
      : `This ${fmtMoney(tx.amount)} Zelle settles a balance already recognized on Splitwise — it stops counting as spend or income, it's not new money.`;

  return (
    <div className={`bg-surface border border-line rounded-2xl p-4 ${resolved ? "opacity-50" : ""}`}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <div className="font-[var(--font-display)] italic text-[12px] text-muted mb-1">Bank</div>
          <div className="text-[12px] text-muted">
            {fmtDate(tx.posted_date)} · {account?.name ?? "—"}
          </div>
          <div className="font-semibold text-[14px]">{tx.display_name ?? tx.merchant}</div>
          <div className="font-mono text-[14px] tabular-nums">
            {tx.amount >= 0 ? "+" : "-"}
            {fmtMoney(tx.amount)}
          </div>
        </div>
        <div>
          <div className="font-[var(--font-display)] italic text-[12px] text-muted mb-1">Splitwise</div>
          <div className="text-[12px] text-muted">{fmtDate(s.splitwise_date)}</div>
          <div className="font-semibold text-[14px]">{s.splitwise_description}</div>
          <div className="text-[12px] text-muted">
            {s.match_type === "expense" && owed != null ? (
              <>
                your share <span className="font-mono tabular-nums">{fmtMoney(owed)}</span> of{" "}
                <span className="font-mono tabular-nums">{fmtMoney(s.entry?.cost ?? s.splitwise_amount)}</span>
              </>
            ) : (
              <span className="font-mono tabular-nums">{fmtMoney(s.splitwise_amount)}</span>
            )}
            {s.counterparty ? ` · ${s.counterparty}` : ""}
          </div>
        </div>
      </div>

      {resolved ? (
        <div className="mt-3 text-[12px] text-muted">{resolved === "confirmed" ? "Confirmed." : "Dismissed."}</div>
      ) : (
        <>
          <p className="mt-3 text-[12px] text-muted">Effect: {effect}</p>
          <div className="mt-2 flex items-center gap-2">
            <button
              onClick={handleConfirm}
              disabled={pending}
              className="text-2nd font-semibold text-accent border border-accent rounded-lg px-2.5 py-1 disabled:opacity-40"
            >
              Confirm
            </button>
            <button
              onClick={handleReject}
              disabled={pending}
              className="text-2nd text-muted border border-line rounded-lg px-2.5 py-1 disabled:opacity-40"
            >
              Not a match
            </button>
          </div>
        </>
      )}
    </div>
  );
}
