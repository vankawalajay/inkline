"use client";

import { useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  guessMapping,
  parseCsvFile,
  rowsToTransactions,
  stableRef,
  type ColumnMapping,
  type ImportedTransaction,
  type ParsedCsv,
} from "@/lib/csv-import";
import type { ParsedXlsx } from "@/lib/xlsx-import";
import type { Json } from "@/lib/database.types";
import { ACCOUNT_TYPE_LABELS } from "@/lib/account-types";
import { fetchAllRows } from "@/lib/paginate";
import {
  confidence,
  knownFormatFor,
  looksInr,
  merchantKey,
  rankAccounts,
  statementSignature,
  txKey,
  type AccountHistory,
  type AccountMatch,
  type AmountSign,
  type DetectAccount,
  type StatementKind,
  type StatementProfile,
} from "@/lib/statement-detect";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { formatUsd } from "@/lib/format";

const MAPPING_FIELDS: { key: keyof ColumnMapping; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "merchant", label: "Description" },
  { key: "amount", label: "Amount (one column)" },
  { key: "debit", label: "Debit (instead of Amount)" },
  { key: "credit", label: "Credit (instead of Amount)" },
];

interface PdfResult {
  transactions: { posted_date: string; merchant: string; amount: number }[];
  statementBalance: number | null;
  statementBalanceLabel: string | null;
  format: string;
}

interface LoadedFile {
  name: string;
  kind: StatementKind;
  sheetNames: string[];
  sheets: Record<string, ParsedCsv>;
  pdf: PdfResult | null;
}

const EMPTY_MAPPING: ColumnMapping = { date: null, merchant: null, amount: null, debit: null, credit: null };

function money(v: number): string {
  return formatUsd(v, { cents: true, sign: true });
}

function fmtDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function mappingComplete(m: ColumnMapping): boolean {
  return !!m.date && !!m.merchant && (!!m.amount || !!m.debit || !!m.credit);
}

function sheetOf(file: LoadedFile, sheet: string): ParsedCsv {
  return file.sheets[sheet] ?? { headers: [], rows: [] };
}

function signatureOf(file: LoadedFile, sheet: string): string {
  return file.pdf ? statementSignature("pdf", [file.pdf.format]) : statementSignature(file.kind, sheetOf(file, sheet).headers);
}

/**
 * One place to import any statement. Drop a file; it's read, matched to the
 * account it most likely belongs to (see statement-detect.ts), and shown as
 * a preview with that account picked. Nothing is saved until Import, and
 * the account (plus the columns and sign) can be changed first. Importing
 * remembers the file's layout for that account, so the next one is matched
 * straight away.
 */
export function StatementImport({
  onClose,
  onImported,
  className = "",
}: {
  onClose?: () => void;
  /** After a successful import, e.g. to refresh the transactions list. */
  onImported?: () => void;
  className?: string;
} = {}) {
  const supabase = useMemo(() => createClient(), []);
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<LoadedFile | null>(null);
  const [sheet, setSheet] = useState("");
  const [reading, setReading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [accounts, setAccounts] = useState<DetectAccount[]>([]);
  const [profiles, setProfiles] = useState<StatementProfile[]>([]);
  const [history, setHistory] = useState<Map<string, AccountHistory>>(new Map());
  const [ranked, setRanked] = useState<AccountMatch[]>([]);

  const [accountId, setAccountId] = useState("");
  const [pickedByUser, setPickedByUser] = useState(false);
  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING);
  const [amountSign, setAmountSign] = useState<AmountSign>("as-is");
  const [showColumns, setShowColumns] = useState(false);

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  function reset() {
    setFile(null);
    setSheet("");
    setRanked([]);
    setAccountId("");
    setPickedByUser(false);
    setMapping(EMPTY_MAPPING);
    setAmountSign("as-is");
    setShowColumns(false);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function readFile(f: File): Promise<LoadedFile> {
    if (/\.pdf$/i.test(f.name)) {
      const body = new FormData();
      body.append("file", f);
      const res = await fetch("/api/parse-pdf-statement", { method: "POST", body });
      const data = await res.json().catch(() => ({ error: "Couldn't read this PDF" }));
      if (!res.ok) throw new Error(data.error ?? "Couldn't read this PDF");
      return { name: f.name, kind: "pdf", sheetNames: [], sheets: {}, pdf: data as PdfResult };
    }
    if (/\.(xlsx|xls)$/i.test(f.name)) {
      const body = new FormData();
      body.append("file", f);
      const res = await fetch("/api/parse-xlsx-statement", { method: "POST", body });
      const data = await res.json().catch(() => ({ error: "Couldn't read this Excel file" }));
      if (!res.ok) throw new Error(data.error ?? "Couldn't read this Excel file");
      const parsed = data as ParsedXlsx;
      // Best sheet first, so it's the default below.
      const names = [parsed.bestSheetName, ...parsed.sheetNames.filter((n) => n !== parsed.bestSheetName)];
      return { name: f.name, kind: "xlsx", sheetNames: names, sheets: parsed.sheetsByName, pdf: null };
    }
    const parsed = await parseCsvFile(f);
    if (parsed.headers.length === 0) throw new Error("This file is empty.");
    return { name: f.name, kind: "csv", sheetNames: ["csv"], sheets: { csv: parsed }, pdf: null };
  }

  async function loadAccountsAndProfiles() {
    const [{ data: accts }, { data: profs }] = await Promise.all([
      supabase.from("accounts").select("id, name, institution, type, currency, sync_mode").eq("is_active", true).order("name"),
      supabase.from("statement_profiles").select("account_id, signature, kind, mapping, amount_sign, sheet_name, last_used_at"),
    ]);
    const a = (accts ?? []) as DetectAccount[];
    const p = (profs ?? []).map((r) => ({ ...r, mapping: r.mapping as unknown as ColumnMapping | null })) as StatementProfile[];
    setAccounts(a);
    setProfiles(p);
    return { accts: a, profs: p };
  }

  async function loadHistory(from: string, to: string): Promise<Map<string, AccountHistory>> {
    const rows = await fetchAllRows<{ account_id: string | null; posted_date: string; amount: number; merchant: string; source: string }>(
      (lo, hi) =>
        supabase
          .from("transactions")
          .select("account_id, posted_date, amount, merchant, source")
          .gte("posted_date", from)
          .lte("posted_date", to)
          .order("id")
          .range(lo, hi),
    );
    const map = new Map<string, AccountHistory>();
    for (const r of rows) {
      if (!r.account_id) continue;
      const h = map.get(r.account_id) ?? { keys: new Map(), merchants: new Set(), sources: new Set() };
      const k = txKey(r.posted_date, Number(r.amount));
      h.keys.set(k, (h.keys.get(k) ?? 0) + 1);
      const mk = merchantKey(r.merchant ?? "");
      if (mk) h.merchants.add(mk);
      h.sources.add(r.source);
      map.set(r.account_id, h);
    }
    setHistory(map);
    return map;
  }

  /** Reads the file's rows, matches them to accounts, and picks the likeliest one. */
  async function analyze(f: LoadedFile, sheetName: string, accts: DetectAccount[], profs: StatementProfile[]) {
    const { headers, rows } = sheetOf(f, sheetName);
    const signature = signatureOf(f, sheetName);
    const format = knownFormatFor(f.kind, f.pdf ? [f.pdf.format] : headers);
    const remembered = profs
      .filter((p) => p.signature === signature)
      .sort((a, b) => b.last_used_at.localeCompare(a.last_used_at))[0];
    const detectMapping = remembered?.mapping ?? guessMapping(headers);
    const candidates = f.pdf
      ? f.pdf.transactions
      : rowsToTransactions(rows, detectMapping, "detect", "as-is", f.kind === "xlsx" ? "xlsx" : "csv").transactions;

    const dates = candidates.map((t) => t.posted_date).sort();
    const today = new Date();
    const eighteenMonthsAgo = new Date(today.getFullYear(), today.getMonth() - 18, 1).toISOString().slice(0, 10);
    const from = dates[0] && dates[0] < eighteenMonthsAgo ? dates[0] : eighteenMonthsAgo;
    const to = dates[dates.length - 1] && dates[dates.length - 1] > today.toISOString().slice(0, 10) ? dates[dates.length - 1] : today.toISOString().slice(0, 10);
    const hist = await loadHistory(from, to);

    const result = rankAccounts(
      { kind: f.kind, signature, format, fileName: f.name, headers, rows, transactions: candidates, inr: looksInr(headers, rows) },
      accts,
      profs,
      hist,
    );
    setRanked(result);
    const pick = confidence(result) ? result[0] : null;
    setAccountId(pick?.account.id ?? "");
    setPickedByUser(false);
    setMapping(pick?.profile?.mapping ?? detectMapping);
    setAmountSign(pick?.amountSign ?? "as-is");
    setShowColumns(!f.pdf && !mappingComplete(pick?.profile?.mapping ?? detectMapping));
  }

  async function handleFile(f: File) {
    reset();
    setStatus(null);
    setReading(f.name);
    try {
      const loaded = await readFile(f);
      const { accts, profs } = await loadAccountsAndProfiles();
      const firstSheet = loaded.pdf ? "" : loaded.sheetNames[0];
      setFile(loaded);
      setSheet(firstSheet);
      await analyze(loaded, firstSheet, accts, profs);
    } catch (e) {
      setFile(null);
      setError(e instanceof Error ? e.message : "Couldn't read this file");
    } finally {
      setReading(null);
    }
  }

  async function handleSheetChange(name: string) {
    if (!file) return;
    setSheet(name);
    await analyze(file, name, accounts, profiles);
  }

  function handleAccountChange(id: string) {
    setAccountId(id);
    setPickedByUser(true);
    const match = ranked.find((m) => m.account.id === id);
    if (match?.profile?.mapping) setMapping(match.profile.mapping);
    if (match) setAmountSign(match.amountSign);
  }

  const chosen = ranked.find((m) => m.account.id === accountId) ?? null;
  const conf = confidence(ranked);
  const isAutoPick = !pickedByUser && !!chosen && chosen === ranked[0];

  // Every row the file holds for the chosen account, split into what's new
  // and what's already there (same date and amount, counted one-for-one so
  // two identical coffees on one day still import if only one exists).
  const preview = useMemo(() => {
    if (!file || !accountId) return null;
    let all: ImportedTransaction[];
    let skipped = 0;
    if (file.pdf) {
      all = file.pdf.transactions.map((t) => ({
        ...t,
        account_id: accountId,
        source: "pdf" as const,
        source_ref: stableRef(accountId, t.posted_date, t.merchant, t.amount.toFixed(2)),
      }));
    } else {
      const { rows } = sheetOf(file, sheet);
      const r = rowsToTransactions(rows, mapping, accountId, amountSign, file.kind === "xlsx" ? "xlsx" : "csv");
      all = r.transactions;
      skipped = r.skipped;
    }
    const left = new Map(history.get(accountId)?.keys ?? []);
    const fresh: ImportedTransaction[] = [];
    let already = 0;
    for (const t of all) {
      const k = txKey(t.posted_date, t.amount);
      const c = left.get(k) ?? 0;
      if (c > 0) {
        already++;
        left.set(k, c - 1);
      } else fresh.push(t);
    }
    const dates = all.map((t) => t.posted_date).sort();
    return { fresh, already, skipped, total: all.length, from: dates[0], to: dates[dates.length - 1] };
  }, [file, sheet, accountId, mapping, amountSign, history]);

  async function handleImport() {
    if (!file || !chosen || !preview) return;
    setBusy(true);
    setStatus(null);
    const accountName = chosen.account.name;

    let count = 0;
    if (preview.fresh.length > 0) {
      const res = await supabase
        .from("transactions")
        .upsert(preview.fresh, { onConflict: "owner_id,source,source_ref", ignoreDuplicates: true, count: "exact" });
      if (res.error) {
        setBusy(false);
        setStatus(`Import failed: ${res.error.message}`);
        return;
      }
      count = res.count ?? preview.fresh.length;
    }

    if (file.pdf?.statementBalance != null) {
      await supabase
        .from("accounts")
        .update({ balance: file.pdf.statementBalance, balance_updated_at: new Date().toISOString() })
        .eq("id", chosen.account.id);
    }

    // Remember this layout for this account, so the next file like it is
    // matched (and mapped) straight away.
    await supabase.from("statement_profiles").upsert(
      {
        account_id: chosen.account.id,
        signature: signatureOf(file, sheet),
        kind: file.kind,
        mapping: file.pdf ? null : (mapping as unknown as Json),
        amount_sign: amountSign,
        sheet_name: file.kind === "xlsx" ? sheet : null,
        last_used_at: new Date().toISOString(),
      },
      { onConflict: "owner_id,account_id,signature" },
    );

    // Same follow-up as every sync: Splitwise matching first (so the new,
    // uncategorized rows are still eligible), then categories, then flows.
    const { data: expenseMatches } = await supabase.rpc("suggest_splitwise_expense_matches");
    const { data: paymentMatches } = await supabase.rpc("suggest_splitwise_payment_matches");
    const { data: rulesApplied } = await supabase.rpc("apply_category_rules");
    const { data: patternsApplied } = await supabase.rpc("apply_known_vendor_patterns");
    await supabase.rpc("refresh_transaction_flows");
    await supabase.rpc("apply_trip_auto_assignment");

    const splitwise = (expenseMatches ?? 0) + (paymentMatches ?? 0);
    const categorized = (rulesApplied ?? 0) + (patternsApplied ?? 0);
    setStatus(
      `Imported ${count} new transaction${count === 1 ? "" : "s"} into ${accountName}` +
        (preview.already ? `, skipped ${preview.already} already there` : "") +
        `. ${categorized} categorized automatically` +
        (splitwise ? `, ${splitwise} matched against Splitwise.` : ".") +
        (file.pdf?.statementBalance != null
          ? ` Balance set to ${
              file.pdf.statementBalance < 0
                ? `${formatUsd(Math.abs(file.pdf.statementBalance), { cents: true })} owed`
                : formatUsd(file.pdf.statementBalance, { cents: true })
            }.`
          : ""),
    );
    setBusy(false);
    reset();
    onImported?.();
  }

  const headers = file && !file.pdf ? sheetOf(file, sheet).headers : [];
  const singleAmount = !file?.pdf && !!mapping.amount;

  return (
    <section className={`flex flex-col gap-5 ${className}`}>
      <Card>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="font-[var(--font-display)] text-[16.5px] font-semibold">Import a statement</h2>
            <p className="font-[var(--font-display)] italic text-muted text-2nd mt-0.5 max-w-2xl">
              Any bank or card export: CSV, Excel, or an Apple Card or Apple Savings PDF. Inkline works out which account
              it&rsquo;s from; you check it before anything is saved.
            </p>
          </div>
          {onClose && (
            <button onClick={onClose} className="text-2nd text-muted hover:text-ink shrink-0">
              Close
            </button>
          )}
        </div>
        {!file && (
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            className={`flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-4 py-8 text-center cursor-pointer transition-colors ${
              dragging ? "border-accent bg-[var(--accent-soft)]" : "border-line-strong hover:bg-surface-hover"
            }`}
          >
            <span className="text-[14px] font-semibold">{reading ? `Reading ${reading}…` : "Choose a statement or drop it here"}</span>
            <span className="text-[12px] text-muted">CSV · Excel · Apple Card or Apple Savings PDF</span>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.xlsx,.xls,.pdf"
              disabled={!!reading}
              className="sr-only"
              onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
            />
          </label>
        )}
        {error && <p className="text-2nd text-critical mt-3">{error}</p>}
        {status && !file && <p className="text-2nd text-good mt-3">{status}</p>}

        {file && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[14px] font-semibold truncate">{file.name}</div>
                {preview?.from && (
                  <div className="text-[12px] text-muted">
                    {preview.total} rows · {fmtDay(preview.from)} – {fmtDay(preview.to)}
                  </div>
                )}
              </div>
              <button onClick={reset} className="text-[12px] text-muted hover:text-ink shrink-0">
                Choose another file
              </button>
            </div>

            {file.sheetNames.length > 1 && (
              <div>
                <label className="block text-[12px] text-ink-secondary mb-1">Sheet</label>
                <Select value={sheet} onChange={(e) => handleSheetChange(e.target.value)} className="w-full">
                  {file.sheetNames.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div>
              <label className="block text-[12px] text-ink-secondary mb-1">Account</label>
              <Select value={accountId} onChange={(e) => handleAccountChange(e.target.value)} className="w-full">
                <option value="">Choose the account this statement is from…</option>
                {ranked.map((m) => (
                  <option key={m.account.id} value={m.account.id}>
                    {m.account.name} · {ACCOUNT_TYPE_LABELS[m.account.type]}
                  </option>
                ))}
              </Select>
              {!accountId && (
                <p className="text-[12px] text-warning mt-1.5">
                  Couldn&rsquo;t tell which account this is. Choose one; next time a file like it is matched on its own.
                </p>
              )}
              {chosen && isAutoPick && (
                <p className="text-[12px] text-ink-secondary mt-1.5">
                  {conf === "sure" ? "Matched" : "Best guess, please check"}: {chosen.reasons.join("; ") || "closest fit"}.
                </p>
              )}
              {chosen?.account.sync_mode === "auto" && (
                <p className="text-[12px] text-muted mt-1">
                  This account syncs automatically. Rows already there are skipped, but a bank can date a row a day
                  differently from the sync, so look over what&rsquo;s new.
                </p>
              )}
            </div>

            {!file.pdf && (
              <div className="flex flex-col gap-2">
                {singleAmount && (
                  <label className="flex items-center gap-2 text-2nd text-ink-secondary">
                    <input
                      type="checkbox"
                      checked={amountSign === "flip"}
                      onChange={(e) => setAmountSign(e.target.checked ? "flip" : "as-is")}
                    />
                    This file lists spending as positive (flip the signs)
                  </label>
                )}
                <button
                  onClick={() => setShowColumns((v) => !v)}
                  className="text-left text-[12px] text-accent font-semibold w-fit"
                >
                  {showColumns ? "Hide columns" : "Columns"}{" "}
                  <span className="text-muted font-normal">
                    · {mapping.date ?? "?"} / {mapping.merchant ?? "?"} / {mapping.amount ?? ([mapping.debit, mapping.credit].filter(Boolean).join(" + ") || "?")}
                  </span>
                </button>
                {showColumns && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {MAPPING_FIELDS.map(({ key, label }) => (
                      <div key={key}>
                        <label className="block text-[12px] text-ink-secondary mb-1">{label}</label>
                        <Select
                          value={mapping[key] ?? ""}
                          onChange={(e) => setMapping((m) => ({ ...m, [key]: e.target.value || null }))}
                          className="w-full"
                        >
                          <option value="">—</option>
                          {headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {preview && (
              <div className="border-t border-line pt-3">
                <div className="text-2nd mb-2">
                  <b>{preview.fresh.length} new</b>
                  {preview.already > 0 && <span className="text-muted"> · {preview.already} already in this account</span>}
                  {preview.skipped > 0 && <span className="text-muted"> · {preview.skipped} rows missing a date, description or amount</span>}
                </div>
                {preview.fresh.length > 0 && (
                  <table className="w-full text-2nd">
                    <tbody>
                      {preview.fresh.slice(0, 6).map((t) => (
                        <tr key={t.source_ref + t.posted_date} className="border-t border-line first:border-t-0">
                          <td className="py-1 pr-3 text-muted whitespace-nowrap">{t.posted_date}</td>
                          <td className="py-1 pr-3 truncate max-w-[14rem]">{t.merchant}</td>
                          <td className={`py-1 text-right font-mono whitespace-nowrap ${t.amount >= 0 ? "text-good" : ""}`}>
                            {money(t.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {preview.fresh.length > 6 && <p className="text-[12px] text-muted mt-1">+{preview.fresh.length - 6} more</p>}
                {file.pdf?.statementBalance != null && (
                  <p className="text-[12px] text-ink-secondary mt-2">
                    {file.pdf.statementBalanceLabel ?? "Balance"}{" "}
                    {file.pdf.statementBalance < 0
                      ? `${formatUsd(Math.abs(file.pdf.statementBalance), { cents: true })} owed`
                      : formatUsd(file.pdf.statementBalance, { cents: true })}{" "}
                    will be saved as this account&rsquo;s balance.
                  </p>
                )}
              </div>
            )}

            <Button
              variant="primary"
              onClick={handleImport}
              disabled={busy || !chosen || !preview || (preview.fresh.length === 0 && file.pdf?.statementBalance == null)}
              className="w-full sm:w-auto"
            >
              {busy
                ? "Importing…"
                : !chosen
                  ? "Choose an account to import"
                  : preview && preview.fresh.length === 0
                    ? file.pdf?.statementBalance != null
                      ? `Nothing new · save the balance to ${chosen.account.name}`
                      : "Nothing new to import"
                    : `Import ${preview?.fresh.length ?? 0} into ${chosen.account.name}`}
            </Button>
          </div>
        )}
      </Card>
    </section>
  );
}
