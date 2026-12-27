import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { ReconcileQueue } from "@/components/reconcile-queue";
import { SplitwiseBalancesSummary } from "@/components/splitwise-balances-summary";
import { ManualSplitwiseBalances, EditIousButton } from "@/components/manual-splitwise-balances";
import { InfoTip } from "@/components/ui/info-tip";
import { fetchFriendBalancesSafe } from "@/lib/splitwise";
import { getUserCredential } from "@/lib/credentials";
import { Card } from "@/components/ui/card";
import { StatTile } from "@/components/ui/stat-tile";
import { PageActions } from "@/components/page-actions";
import { ConnectionsStatus } from "@/components/connections-status";
import { loadWorkReceivables } from "@/lib/trips-data";
import { formatMoney, formatTripDates } from "@/lib/trips";
import { formatUsd } from "@/lib/format";

// `new Date("2026-08-14")` parses a date-only string as UTC midnight, then
// .toLocaleDateString() renders it back in the browser's local timezone —
// west of UTC, that can display the day before the real posted date.
function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export default async function ReconcilePage() {
  const supabase = await createClient();

  // Isolated from the suggestions query on purpose — Splitwise is optional,
  // so a missing/unconfigured key or a Splitwise outage should just mean
  // the balances section doesn't render, not that the review queue breaks
  // too.
  const splitwiseKey = await getUserCredential(supabase, "splitwise");

  const [{ data: suggestions }, balances, { data: recentSplitwiseTx }, { data: manualBalance }, work] = await Promise.all([
    supabase
      .from("splitwise_match_suggestions")
      .select(
        "id, match_type, splitwise_id, splitwise_description, splitwise_amount, splitwise_date, counterparty, score, status, transaction:transactions(id, posted_date, merchant, display_name, amount, note, account:accounts(name))",
      )
      .eq("status", "pending")
      .order("score", { ascending: false }),
    splitwiseKey ? fetchFriendBalancesSafe(splitwiseKey) : Promise.resolve([]),
    // Recent split expenses — Splitwise-synced (source='splitwise') AND
    // manual splits (split_total_amount set, from the "mark as split" /
    // "someone else paid" flows on the Transactions page) alike, since
    // both are the same concept — "only part of this was really mine" —
    // just from a different source. Already-synced/saved data, no extra
    // API call needed.
    supabase
      .from("transactions")
      .select("id, posted_date, merchant, amount, source, splitwise_total, split_total_amount, category:categories(name, color_slot)")
      .or("source.eq.splitwise,split_total_amount.not.is.null")
      .order("posted_date", { ascending: false })
      .limit(8),
    // Only meaningful without a live connection — fetched regardless of
    // splitwiseKey (cheap, single-row-by-owner_id) rather than adding a
    // second conditional branch here.
    supabase.from("manual_splitwise_balances").select("owed_to_you, you_owe").maybeSingle(),
    loadWorkReceivables(supabase),
  ]);

  // splitwise_match_suggestions only stores the amount matching was scored
  // against (my_paid_share for expenses) — the "your actual share" figure
  // shown in the Effect line comes from the entry itself, joined manually
  // since there's no FK between the two tables (they're related by
  // (owner_id, splitwise_id), enforced by RLS rather than a foreign key).
  const splitwiseIds = [...new Set((suggestions ?? []).map((s) => s.splitwise_id))];
  const { data: entries } =
    splitwiseIds.length > 0
      ? await supabase.from("splitwise_entries").select("splitwise_id, my_paid_share, my_owed_share, cost, is_refund").in("splitwise_id", splitwiseIds)
      : { data: [] };
  const entryById = new Map((entries ?? []).map((e) => [e.splitwise_id, e]));
  const enriched = (suggestions ?? []).map((s) => ({ ...s, entry: entryById.get(s.splitwise_id) ?? null }));

  const nonzero = balances.filter((b) => b.amount !== 0);
  const totalOwedToYou = nonzero.filter((b) => b.amount > 0).reduce((s, b) => s + b.amount, 0);
  const totalYouOwe = nonzero.filter((b) => b.amount < 0).reduce((s, b) => s + Math.abs(b.amount), 0);
  const owedByWork = work.total;
  const outstandingTrips = work.trips.filter((t) => t.outstanding > 0);
  // Without a live connection the friend balance is the hand-tracked one,
  // shown in its own tiles above — fold it in so there's one true total.
  const manualNet = splitwiseKey ? 0 : (manualBalance?.owed_to_you ?? 0) - (manualBalance?.you_owe ?? 0);
  const net = totalOwedToYou + owedByWork - totalYouOwe + manualNet;
  const showTiles = balances.length > 0 || owedByWork > 0;
  const tileCount = (balances.length > 0 ? 2 : 0) + (owedByWork > 0 ? 1 : 0) + 1;

  return (
    <>
      <header className="flex items-start justify-between gap-3 px-4 md:px-8 pt-6">
        <div>
          <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">IOUs</h1>
          <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1 max-w-2xl">
            {splitwiseKey ? (
              <>
                Live from Splitwise
                <InfoTip label="About these balances" className="ml-1">
                  Live balances, plus any group expense waiting on your review. A confirmed match books your real share,
                  not the full charge, so this won&rsquo;t tie out exactly to your bank statement. That&rsquo;s
                  intentional.
                </InfoTip>
              </>
            ) : (
              <>
                Tracked by hand · <EditIousButton />
                <InfoTip label="About these balances" className="ml-1">
                  No live Splitwise connection, so these balances are entered by hand. Any group expense from a past
                  connection still waits on your review below.
                </InfoTip>
              </>
            )}
          </p>
        </div>
        <PageActions status={<ConnectionsStatus />}>
          <Link href="/settings" className="rounded-xl bg-accent text-paper text-[14px] font-semibold px-4 py-2 text-center">
            Manage accounts
          </Link>
        </PageActions>
      </header>

      <main className="px-4 md:px-8 pb-10 pt-5 flex flex-col gap-5">
          {!splitwiseKey && (
            <ManualSplitwiseBalances owedToYou={manualBalance?.owed_to_you ?? 0} youOwe={manualBalance?.you_owe ?? 0} />
          )}

          {showTiles && (
            <section className="grid grid-cols-2 gap-2 md:grid-cols-[repeat(auto-fit,minmax(190px,1fr))] md:gap-3.5">
              {balances.length > 0 && (
                <StatTile
                  label="You're owed"
                  value={formatUsd(totalOwedToYou)}
                  tone="good"
                  caption={`across ${nonzero.filter((b) => b.amount > 0).length} friend${nonzero.filter((b) => b.amount > 0).length === 1 ? "" : "s"}`}
                />
              )}
              {owedByWork > 0 && (
                <StatTile
                  label="Owed by work"
                  value={formatMoney(owedByWork)}
                  tone="good"
                  caption={`reimbursements from ${outstandingTrips.length} business trip${outstandingTrips.length === 1 ? "" : "s"}`}
                />
              )}
              {balances.length > 0 && (
                <StatTile
                  label="You owe"
                  value={formatUsd(totalYouOwe)}
                  tone={totalYouOwe > 0 ? "critical" : "neutral"}
                  caption={`across ${nonzero.filter((b) => b.amount < 0).length} friend${nonzero.filter((b) => b.amount < 0).length === 1 ? "" : "s"}`}
                />
              )}
              <StatTile
                label={owedByWork > 0 ? "Total net" : "Net"}
                value={net === 0 ? "Settled up" : formatUsd(net, { sign: true })}
                tone={net > 0 ? "good" : net < 0 ? "critical" : "neutral"}
                caption={
                  owedByWork > 0
                    ? "friends and work, together"
                    : net > 0
                      ? "you get this back, eventually"
                      : net < 0
                        ? "you owe this, eventually"
                        : "nothing outstanding"
                }
                className={tileCount % 2 === 1 ? "col-span-2 md:col-span-1" : ""}
              />
            </section>
          )}

          {outstandingTrips.length > 0 && (
            <Card>
              <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Work reimbursements</div>
              <div className="font-[var(--font-display)] italic text-2nd text-muted mb-2">
                Business-trip expenses you paid that haven&rsquo;t been paid back yet. Add the reimbursement deposit to
                the trip when it arrives.
              </div>
              {outstandingTrips.map((t) => (
                <Link
                  key={t.id}
                  href={`/trips/${t.id}`}
                  className="flex items-center gap-3 py-2 border-t border-line first:border-t-0 hover:bg-surface-hover rounded-lg px-1 -mx-1"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-semibold truncate">{t.name}</div>
                    <div className="text-[12px] text-muted">
                      {formatTripDates(t.start_date, t.end_date)} ·{" "}
                      {t.received > 0 ? `${formatMoney(t.received)} of ${formatMoney(t.reimbursable)} received` : `${formatMoney(t.reimbursable)} reimbursable`}
                    </div>
                  </div>
                  <div className="text-[14px] font-mono tabular-nums text-good shrink-0">+{formatMoney(t.outstanding, true)}</div>
                </Link>
              ))}
            </Card>
          )}

          <div className={`grid gap-3.5 items-stretch grid-cols-1 ${balances.length > 0 ? "md:grid-cols-[1.4fr_1fr]" : ""}`}>
            {balances.length > 0 && <SplitwiseBalancesSummary balances={balances} />}

            <Card>
              <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Recent activity</div>
              <div className="font-[var(--font-display)] italic text-2nd text-muted mb-2">
                Latest split expenses — synced from Splitwise or tracked manually
              </div>
              <table className="w-full text-[14px]">
                <tbody>
                  {(recentSplitwiseTx ?? []).map((t) => {
                    const cat = Array.isArray(t.category) ? t.category[0] : t.category;
                    const total = t.splitwise_total ?? t.split_total_amount;
                    return (
                      <tr key={t.id} className="border-t border-line first:border-t-0">
                        <td className="py-2 pr-3 w-px text-muted whitespace-nowrap align-top">
                          {parseLocalDate(t.posted_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                        </td>
                        <td className="py-2 pr-2 align-top">
                          <div className="font-semibold">{t.merchant}</div>
                          <div className="text-[12px] text-muted">
                            {cat?.name}
                            {cat?.name && t.source !== "splitwise" ? " · " : ""}
                            {t.source !== "splitwise" && "Manual split"}
                          </div>
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums align-top whitespace-nowrap">
                          <div>${Math.abs(t.amount).toFixed(2)}</div>
                          {total != null && Math.abs(total - Math.abs(t.amount)) > 0.005 && (
                            <div className="text-[12px] text-muted font-sans">your share of ${total.toFixed(2)}</div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {(recentSplitwiseTx ?? []).length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-4 text-center text-muted">
                        Nothing synced yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </Card>
          </div>

          <section>
            <h2 className="font-[var(--font-display)] text-[16.5px] font-semibold mb-2">
              Needs review {suggestions?.length ? `(${suggestions.length})` : ""}
            </h2>
            <ReconcileQueue suggestions={enriched} />
          </section>
      </main>
    </>
  );
}
