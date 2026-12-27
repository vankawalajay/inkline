"use client";

import { useState, useTransition } from "react";
import { addManualTransaction } from "@/app/(dashboard)/transactions/actions";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { DateInput } from "@/components/ui/date-input";
import { NumberInput } from "@/components/ui/number-input";
import { SplitAmountFields } from "@/components/split-amount-fields";

interface Category {
  id: string;
  name: string;
  kind?: string;
}

interface Account {
  id: string;
  name: string;
}

// Categories only say what money was for (spending or income kinds);
// transfer/investment-kind ones no longer exist, but filter defensively.
function classifiable(categories: Category[]): Category[] {
  return categories.filter((c) => c.kind !== "transfer" && c.kind !== "investment");
}

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const TEXT_INPUT_CLASS = "w-full rounded-xl border border-line bg-paper px-3 py-2 text-[14px]";
const PILL_CLASS = (active: boolean) =>
  `text-2nd font-semibold px-3 py-1.5 rounded-xl border transition-colors ${
    active ? "border-accent text-accent bg-[var(--accent-soft)]" : "border-line-strong text-ink-secondary hover:text-ink hover:border-accent"
  }`;

// Sentinel account-picker value for "this never hit any of my accounts —
// someone else paid" — folded into the same dropdown as real accounts
// instead of a separate checkbox, since "which account" and "no account at
// all" are really the same question with one extra answer.
const NO_ACCOUNT_VALUE = "__someone_else__";

/**
 * General-purpose manual transaction entry. Account, Transfer, and Split
 * are three independent choices, not a single branching path — you can
 * pay from your own account AND split it (only part is really yours), or
 * have no account at all because someone else paid the whole thing.
 * Collapsed by default (Transactions is a browsing-heavy page); no modal/
 * dialog primitive exists anywhere in this codebase, so this follows the
 * same "inline Card section" convention as "Add an account" in Settings.
 */
export function AddTransactionForm({ categories, accounts }: { categories: Category[]; accounts: Account[] }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [postedDate, setPostedDate] = useState(() => dateStr(new Date()));
  const [merchant, setMerchant] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [isIncome, setIsIncome] = useState(false);
  const [isTransfer, setIsTransfer] = useState(false);
  const [isSplit, setIsSplit] = useState(false);
  const [accountSelection, setAccountSelection] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [totalInput, setTotalInput] = useState("");
  const [share, setShare] = useState<number | null>(null);

  const noAccount = accountSelection === NO_ACCOUNT_VALUE;

  function reset() {
    setPostedDate(dateStr(new Date()));
    setMerchant("");
    setCategoryId("");
    setIsIncome(false);
    setIsTransfer(false);
    setIsSplit(false);
    setAccountSelection("");
    setAmountInput("");
    setTotalInput("");
    setShare(null);
    setError(null);
  }

  function handleIncomeToggle(income: boolean) {
    setIsIncome(income);
    if (income) {
      setIsSplit(false); // split scope is expenses only
      if (noAccount) setAccountSelection(""); // "someone else paid" is an expense concept
    }
  }

  function handleTransferToggle() {
    setIsTransfer((v) => {
      const next = !v;
      if (next) setIsSplit(false); // mutually exclusive — a transfer isn't a shared expense
      return next;
    });
  }

  function handleSplitToggle() {
    setIsSplit((v) => {
      const next = !v;
      if (next) setIsTransfer(false);
      return next;
    });
  }

  function handleAccountChange(value: string) {
    setAccountSelection(value);
    if (value === NO_ACCOUNT_VALUE) setIsTransfer(false); // a transfer needs a real account of yours
  }

  function handleSubmit() {
    setError(null);
    if (!merchant.trim()) return setError("Name is required");
    if (!accountSelection) return setError('Pick an account, or choose "Someone else paid"');

    const amount = isSplit ? share : Number(amountInput);
    if (!amount || amount <= 0) return setError("Enter a valid amount");

    startTransition(async () => {
      try {
        await addManualTransaction({
          postedDate,
          merchant,
          categoryId: categoryId || null,
          isIncome,
          isTransfer,
          isSplit,
          accountId: noAccount ? null : accountSelection,
          amount,
          splitTotalAmount: isSplit && Number(totalInput) > 0 ? Number(totalInput) : null,
        });
        reset();
        setOpen(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to add transaction");
      }
    });
  }

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)} className="w-fit">
        + Add transaction
      </Button>
    );
  }

  return (
    <Card className="basis-full">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-[15px] font-semibold">Add transaction</h3>
        <button onClick={() => setOpen(false)} className="text-2nd text-muted hover:text-ink">
          Cancel
        </button>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <DateInput value={postedDate} onChange={(e) => setPostedDate(e.target.value)} className="sm:w-40" />
          <input
            placeholder="Name, e.g. Dinner at Origin Kitchen"
            value={merchant}
            onChange={(e) => setMerchant(e.target.value)}
            className={`${TEXT_INPUT_CLASS} sm:flex-1`}
          />
          <Select value={categoryId} disabled={isTransfer} onChange={(e) => setCategoryId(e.target.value)} className="sm:w-48">
            <option value="">Uncategorized</option>
            {classifiable(categories).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        {isTransfer && <div className="text-cap text-muted -mt-1.5">Transfers don&rsquo;t need a category</div>}

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 bg-paper border border-line rounded-xl p-0.5 w-fit">
            {(["Expense", "Income"] as const).map((label) => {
              const income = label === "Income";
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => handleIncomeToggle(income)}
                  className={`px-3 py-1.5 rounded-lg text-2nd font-semibold transition-colors ${
                    income === isIncome ? "bg-[var(--accent-soft)] text-accent" : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button type="button" onClick={handleTransferToggle} disabled={noAccount} className={`${PILL_CLASS(isTransfer)} disabled:opacity-40`}>
            Transfer
          </button>
          {!isIncome && (
            <button type="button" onClick={handleSplitToggle} className={PILL_CLASS(isSplit)}>
              Split
            </button>
          )}
        </div>

        <Select value={accountSelection} onChange={(e) => handleAccountChange(e.target.value)} className="sm:w-56">
          <option value="" disabled>
            Pick an account…
          </option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
          {!isIncome && <option value={NO_ACCOUNT_VALUE}>Someone else paid</option>}
        </Select>

        {!isSplit ? (
          <NumberInput min={0} step={0.01} placeholder="Amount, e.g. 42.50" value={amountInput} onChange={setAmountInput} className="sm:w-44" />
        ) : (
          <div className="flex flex-col gap-2.5 border border-line rounded-xl p-3 bg-paper">
            <label className="flex items-center gap-1.5 text-2nd text-ink-secondary w-fit">
              Total amount $ <span className="text-muted">(optional)</span>
              <NumberInput min={0} step={0.01} placeholder="90.00" value={totalInput} onChange={setTotalInput} className="w-28" />
            </label>
            <SplitAmountFields totalAmount={Number(totalInput) || 0} onShareChange={setShare} />
          </div>
        )}

        {error && <div className="text-2nd text-critical">{error}</div>}

        <Button variant="primary" onClick={handleSubmit} disabled={pending} className="w-fit">
          {pending ? "Adding…" : "Add transaction"}
        </Button>
      </div>
    </Card>
  );
}
