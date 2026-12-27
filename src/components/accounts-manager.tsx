"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import type { AccountCurrency, AccountType } from "@/lib/database.types";
import { ACCOUNT_TYPE_LABELS as TYPE_LABELS } from "@/lib/account-types";
import { FxRateSyncButton } from "@/components/fx-rate-sync-button";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { getCronRunTimes, type CronJob } from "@/lib/cron-runs";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { formatUsd } from "@/lib/format";
import { CURRENCIES, currencySymbol, formatNative, fxPair, HOME_CURRENCY } from "@/lib/currencies";

interface AccountRow {
  id: string;
  name: string;
  institution: string | null;
  type: AccountType;
  sync_mode: "auto" | "manual";
  balance: number | null;
  balance_updated_at: string | null;
  currency: AccountCurrency;
  native_balance: number | null;
  is_active: boolean;
  sync_error: string | null;
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function latestOf(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/** What the balance box starts with: the account's own currency, not its USD conversion. */
function ownBalance(account: AccountRow): string {
  const value = account.currency === HOME_CURRENCY ? account.balance : account.native_balance;
  return value != null ? String(value) : "";
}

function CurrencySelect({ value, onChange }: { value: AccountCurrency; onChange: (code: AccountCurrency) => void }) {
  return (
    <Select aria-label="Currency" value={value} onChange={(e) => onChange(e.target.value)} className="w-auto">
      {CURRENCIES.map((c) => (
        <option key={c.code} value={c.code}>
          {c.code}
        </option>
      ))}
    </Select>
  );
}

function AccountRowView({
  account,
  lastActivity,
  fxRates,
  onChanged,
}: {
  account: AccountRow;
  lastActivity: string | null;
  /** Units of each currency per 1 USD, for the ones synced so far. */
  fxRates: Record<string, number>;
  onChanged: () => void;
}) {
  const supabase = createClient();
  const [editing, setEditing] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nameInput, setNameInput] = useState(account.name);
  const [typeInput, setTypeInput] = useState<AccountType>(account.type);
  const [currencyInput, setCurrencyInput] = useState<AccountCurrency>(account.currency);
  const [balanceInput, setBalanceInput] = useState(ownBalance(account));
  const isForeign = account.currency !== HOME_CURRENCY;
  const inputRate = fxRates[currencyInput];

  function startEdit() {
    setNameInput(account.name);
    setTypeInput(account.type);
    setCurrencyInput(account.currency);
    setBalanceInput(ownBalance(account));
    setEditing(true);
  }

  async function handleSave() {
    if (!nameInput.trim()) return;
    const update: {
      name: string;
      type: AccountType;
      currency?: AccountCurrency;
      native_balance?: number | null;
      balance?: number | null;
      balance_updated_at?: string;
    } = { name: nameInput.trim(), type: typeInput };

    if (account.sync_mode === "manual") {
      const raw = balanceInput.trim();
      const value = raw === "" ? null : parseFloat(raw.replace(/[^\d.-]/g, ""));
      if (value !== null && Number.isNaN(value)) return;

      if (currencyInput !== HOME_CURRENCY) {
        // With no rate yet the USD figure stays empty until the next rate sync fills it in.
        update.currency = currencyInput;
        update.native_balance = value;
        update.balance = value != null && inputRate ? value / inputRate : null;
      } else {
        update.currency = HOME_CURRENCY;
        update.native_balance = null;
        update.balance = value;
      }
      update.balance_updated_at = new Date().toISOString();
    }

    setSaving(true);
    await supabase.from("accounts").update(update).eq("id", account.id);
    setSaving(false);
    setEditing(false);
    onChanged();
  }

  async function handleDeleteConfirm() {
    setSaving(true);
    await supabase.from("accounts").update({ is_active: false }).eq("id", account.id);
    setSaving(false);
    onChanged();
  }

  async function handleRestore() {
    setSaving(true);
    await supabase.from("accounts").update({ is_active: true }).eq("id", account.id);
    setSaving(false);
    onChanged();
  }

  if (editing) {
    return (
      <div className="flex flex-wrap items-center gap-2 py-2.5 border-t border-line first:border-t-0">
        <input
          autoFocus
          value={nameInput}
          onChange={(e) => setNameInput(e.target.value)}
          className="rounded-xl border border-line bg-paper px-2.5 py-1.5 text-[14px] w-40"
        />
        <Select value={typeInput} onChange={(e) => setTypeInput(e.target.value as AccountType)} className="w-auto">
          {Object.entries(TYPE_LABELS).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </Select>
        {account.sync_mode === "manual" && (
          <>
            <CurrencySelect value={currencyInput} onChange={setCurrencyInput} />
            <div className="flex items-center gap-1">
              <span className="text-[14px] text-muted">{currencySymbol(currencyInput)}</span>
              <input
                type="text"
                inputMode="decimal"
                value={balanceInput}
                onChange={(e) => setBalanceInput(e.target.value)}
                className="rounded-xl border border-line bg-paper px-2.5 py-1.5 text-[14px] w-28"
              />
            </div>
            {currencyInput !== HOME_CURRENCY && !inputRate && (
              <span className="text-cap text-muted">Counts toward your totals after the next exchange-rate sync</span>
            )}
          </>
        )}
        <button
          onClick={handleSave}
          disabled={saving || !nameInput.trim()}
          className="text-[12px] text-accent font-semibold disabled:opacity-40"
        >
          Save
        </button>
        <button onClick={() => setEditing(false)} className="text-[12px] text-muted">
          Cancel
        </button>
      </div>
    );
  }

  const balanceDisplay =
    isForeign ? (
      account.native_balance != null ? (
        <>
          {formatNative(account.native_balance, account.currency)}
          {account.balance != null && <span className="text-muted text-[12px]"> &asymp; {formatUsd(account.balance)}</span>}
        </>
      ) : (
        "—"
      )
    ) : account.balance != null ? (
      formatUsd(account.balance, { cents: true })
    ) : (
      "—"
    );

  const actions = account.is_active ? (
    <div className="flex items-center gap-2 justify-end flex-wrap">
      <button onClick={startEdit} className="text-[12px] text-accent font-semibold">
        Edit
      </button>
      {account.sync_mode === "manual" &&
        (deleteConfirm ? (
          <>
            <span className="text-cap text-critical">Delete? History stays.</span>
            <button onClick={handleDeleteConfirm} disabled={saving} className="text-[12px] font-semibold text-critical">
              Confirm
            </button>
            <button onClick={() => setDeleteConfirm(false)} className="text-[12px] text-muted">
              Cancel
            </button>
          </>
        ) : (
          <button onClick={() => setDeleteConfirm(true)} className="text-[12px] text-critical font-semibold">
            Delete
          </button>
        ))}
    </div>
  ) : (
    <button onClick={handleRestore} disabled={saving} className="text-[12px] text-accent font-semibold justify-self-end">
      Restore
    </button>
  );

  const activityLine = lastActivity ? `${account.sync_mode === "auto" ? "Synced" : "Updated"} ${fmtDate(lastActivity)}` : "No activity yet";

  return (
    <>
      <div
        className={`hidden @3xl:grid grid-cols-[200px_92px_64px_44px_1fr_100px_minmax(150px,auto)] items-center gap-2.5 py-2.5 border-t border-line first:border-t-0 ${!account.is_active ? "opacity-50" : ""}`}
      >
        <div className="min-w-0">
          <div className="text-[14px] font-semibold truncate">{account.name}</div>
          {account.institution && <div className="text-cap text-muted truncate">{account.institution}</div>}
          {account.sync_error && <div className="text-cap text-critical mt-0.5">{account.sync_error}</div>}
        </div>
        <span className="text-cap px-1.5 py-0.5 rounded-md border border-line text-ink-secondary w-fit">{TYPE_LABELS[account.type]}</span>
        <span
          className={`text-cap px-1.5 py-0.5 rounded-md border w-fit ${
            account.sync_error
              ? "border-critical text-critical bg-[var(--critical-soft)]"
              : account.sync_mode === "auto"
                ? "border-accent text-accent bg-[var(--accent-soft)]"
                : "border-line text-ink-secondary"
          }`}
        >
          {account.sync_error ? "Needs attention" : account.sync_mode === "auto" ? "Auto" : "Manual"}
        </span>
        {isForeign ? (
          <span className="text-cap px-1.5 py-0.5 rounded-md border border-line text-ink-secondary w-fit">{account.currency}</span>
        ) : (
          <span />
        )}

        <div className="text-right text-[14px] tabular-nums">{balanceDisplay}</div>

        <div className="text-cap text-muted text-right">{activityLine}</div>

        {actions}
      </div>

      {/* Mobile card — same data/logic as the desktop row above (balanceDisplay,
          actions, activityLine), stacked instead of squeezed into fixed-width
          columns that would force horizontal scroll on a phone. */}
      <div className={`@3xl:hidden flex items-start justify-between gap-3 py-3 border-t border-line first:border-t-0 ${!account.is_active ? "opacity-50" : ""}`}>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold truncate">{account.name}</div>
          {account.institution && <div className="text-cap text-muted truncate">{account.institution}</div>}
          {account.sync_error && <div className="text-cap text-critical mt-0.5">{account.sync_error}</div>}
          <div className="flex items-center flex-wrap gap-1.5 mt-1.5">
            <span className="text-[11px] px-1.5 py-0.5 rounded-md border border-line text-ink-secondary">{TYPE_LABELS[account.type]}</span>
            <span
              className={`text-[11px] px-1.5 py-0.5 rounded-md border ${
                account.sync_error
                  ? "border-critical text-critical bg-[var(--critical-soft)]"
                  : account.sync_mode === "auto"
                    ? "border-accent text-accent bg-[var(--accent-soft)]"
                    : "border-line text-ink-secondary"
              }`}
            >
              {account.sync_error ? "Needs attention" : account.sync_mode === "auto" ? "Auto" : "Manual"}
            </span>
            {isForeign && (
              <span className="text-[11px] px-1.5 py-0.5 rounded-md border border-line text-ink-secondary">{account.currency}</span>
            )}
          </div>
          <div className="text-cap text-muted mt-1.5">{activityLine}</div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[14px] tabular-nums font-semibold">{balanceDisplay}</div>
          <div className="mt-1.5">{actions}</div>
        </div>
      </div>
    </>
  );
}

export function AccountsManager() {
  const supabase = createClient();
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [lastTxByAccount, setLastTxByAccount] = useState<Record<string, string>>({});
  const [showClosed, setShowClosed] = useState(false);
  const [fxRates, setFxRates] = useState<Record<string, number>>({});
  const [cronRuns, setCronRuns] = useState<Record<CronJob, string | null> | null>(null);

  const [newAccountName, setNewAccountName] = useState("");
  const [newAccountType, setNewAccountType] = useState<AccountType>("checking");
  const [newAccountCurrency, setNewAccountCurrency] = useState<AccountCurrency>("USD");

  function loadAccounts() {
    return supabase
      .from("accounts")
      .select("id, name, institution, type, sync_mode, balance, balance_updated_at, currency, native_balance, is_active, sync_error")
      .order("name")
      .then(({ data }) => {
        if (!data) return;
        setAccounts(data);
        void loadFxRates(data);
      });
  }

  // Supabase's query builder has no GROUP BY MAX — fetch the most recent
  // rows once and reduce client-side (since ordered desc, the first row
  // seen per account_id is its max). Cheap at this app's transaction
  // volume; a per-account count of accounts is small regardless.
  function loadLastTransactionDates() {
    return supabase
      .from("transactions")
      .select("account_id, created_at")
      .order("created_at", { ascending: false })
      .limit(5000)
      .then(({ data }) => {
        const map: Record<string, string> = {};
        for (const t of data ?? []) {
          if (t.account_id && !map[t.account_id]) map[t.account_id] = t.created_at;
        }
        setLastTxByAccount(map);
      });
  }

  async function loadFxRates(rows: AccountRow[]) {
    const currencies = [...new Set(rows.map((a) => a.currency))].filter((c) => c !== HOME_CURRENCY);
    const latest = await Promise.all(
      currencies.map(async (code) => {
        const { data } = await supabase
          .from("fx_rates")
          .select("rate")
          .eq("pair", fxPair(code))
          .order("rate_date", { ascending: false })
          .limit(1)
          .maybeSingle();
        return [code, data?.rate ?? null] as const;
      }),
    );
    setFxRates(Object.fromEntries(latest.filter((r): r is readonly [string, number] => r[1] != null)));
  }

  function reload() {
    loadAccounts();
    loadLastTransactionDates();
  }

  useEffect(() => {
    reload();
    getCronRunTimes(supabase).then(setCronRuns);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  const visibleAccounts = accounts.filter((a) => a.is_active || showClosed);

  async function handleAddAccount() {
    if (!newAccountName.trim()) return;
    const { data, error } = await supabase
      .from("accounts")
      .insert({ name: newAccountName.trim(), type: newAccountType, sync_mode: "manual", currency: newAccountCurrency })
      .select("id, name, institution, type, sync_mode, balance, balance_updated_at, currency, native_balance, is_active, sync_error")
      .single();
    if (!error && data) {
      setAccounts((prev) => [...prev, data]);
      void refreshAllPages();
      setNewAccountName("");
      setNewAccountCurrency("USD");
    }
  }

  return (
    <section className="flex flex-col gap-5">
      <div>
        <h2 className="font-[var(--font-display)] text-[20px] font-semibold tracking-tight">Accounts</h2>
        <p className="font-[var(--font-display)] italic text-muted text-2nd mt-0.5 max-w-2xl">
          Every connected and manual account, its currency and type, and when it last had activity. Import a
          statement from the Transactions page.
        </p>
        <p className="text-cap text-muted mt-1">Balances last synced {formatRelativeTime(cronRuns?.daily_accounts ?? null)}</p>
      </div>

      <Card className="@container">
        <div className="flex flex-col gap-2 pb-4 mb-4 border-b border-line">
          <h3 className="text-2nd font-semibold text-ink-secondary">Add an account</h3>
          <div className="flex flex-col sm:flex-row gap-2">
            {/* Not a login field: without these, browsers autofill the signed-in email here. */}
            <input
              name="inkline-new-account-name"
              type="text"
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              placeholder="New account, e.g. Apple Savings"
              value={newAccountName}
              onChange={(e) => setNewAccountName(e.target.value)}
              className="w-full sm:flex-1 rounded-xl border border-line bg-paper px-3 py-2 text-[14px]"
            />
            <div className="flex gap-2">
              <Select value={newAccountType} onChange={(e) => setNewAccountType(e.target.value as AccountType)} className="flex-1 sm:w-auto">
                {Object.entries(TYPE_LABELS).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </Select>
              <CurrencySelect value={newAccountCurrency} onChange={setNewAccountCurrency} />
            </div>
            <Button variant="primary" onClick={handleAddAccount} className="w-full sm:w-auto shrink-0">
              Add
            </Button>
          </div>
        </div>

        <div className="flex items-start justify-between gap-4 mb-1 flex-wrap">
          <h3 className="font-[var(--font-display)] text-[16.5px] font-semibold">Your accounts</h3>
          <div className="flex items-center gap-3 flex-wrap">
            {accounts.some((a) => a.currency !== HOME_CURRENCY) && (
              <div className="flex flex-col items-end gap-0.5">
                <FxRateSyncButton />
                <span className="text-cap text-muted">FX rate synced {formatRelativeTime(cronRuns?.weekly_fx ?? null)}</span>
              </div>
            )}
            <label className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
              <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
              Show closed accounts
            </label>
          </div>
        </div>
        {Object.keys(fxRates).length > 0 && (
          <p className="text-[12px] text-muted mb-2">
            1 USD = {Object.entries(fxRates).map(([code, rate]) => formatNative(rate, code)).join(" · ")}
          </p>
        )}

        {visibleAccounts.length > 0 && (
          <div className="hidden @3xl:grid grid-cols-[200px_92px_64px_44px_1fr_100px_minmax(150px,auto)] items-center gap-2.5 font-[var(--font-display)] italic text-[12px] text-muted pb-1.5 border-b border-line">
            <span>Name</span>
            <span>Type</span>
            <span>Sync</span>
            <span />
            <span className="text-right">Balance</span>
            <span className="text-right">Activity</span>
            <span />
          </div>
        )}

        <div className="flex flex-col">
          {visibleAccounts.map((a) => (
            <AccountRowView
              key={a.id}
              account={a}
              lastActivity={latestOf(a.balance_updated_at, lastTxByAccount[a.id] ?? null)}
              fxRates={fxRates}
              onChanged={() => {
                reload();
                void refreshAllPages();
              }}
            />
          ))}
          {visibleAccounts.length === 0 && <p className="text-[14px] text-muted py-3">No accounts yet. Add one above.</p>}
        </div>
      </Card>
    </section>
  );
}
