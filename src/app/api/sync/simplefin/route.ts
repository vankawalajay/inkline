import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { fetchSimpleFinAccounts, type SimpleFinAccount } from "@/lib/simplefin";
import type { AccountType, Database } from "@/lib/database.types";
import { recordCronRun } from "@/lib/cron-runs";
import { cronOnly, isCronRequest } from "@/lib/cron-auth";
import { getCronScopedClient } from "@/lib/cron-session";
import { listUsersWithCredential } from "@/lib/cron-fanout";
import { getUserCredential } from "@/lib/credentials";

/**
 * SimpleFIN doesn't return an account type, but two cheap signals get it
 * right for real-world accounts: a negative balance is a liability (a
 * credit card, essentially always), and brokerage accounts tend to name
 * themselves (or their org) unambiguously.
 */
function inferAccountType(account: SimpleFinAccount): AccountType {
  const balance = parseFloat(account.balance);
  const text = `${account.org?.name ?? ""} ${account.name}`.toLowerCase();

  if (balance < 0) return "credit_card";
  if (/invest|brokerage|\bira\b|individual|robinhood|vanguard|fidelity|schwab|etrade/.test(text)) {
    // SimpleFIN can't reliably tell an HSA/401k/IRA apart from institution
    // name alone — those stay manual-only (edit the account in Settings).
    // Anything matching this brokerage-shaped pattern defaults here.
    return "brokerage";
  }
  if (/saving/.test(text)) return "savings";
  return "checking";
}

function extractLast4(name: string): string | null {
  const match = name.match(/\((\d{3,4})\)\s*$/);
  return match ? match[1] : null;
}

/** sync_error prefix on an account this sync hid because SimpleFIN stopped sending it. */
const REMOVED_NOTE = "No longer in SimpleFIN";

/** "My Brokerage (a123)" and "My Brokerage xxxxA123 (A123)" → "a123": the account-number tail institutions put in parentheses. */
function accountTail(name: string, last4: string | null): string | null {
  const match = name.match(/\(\s*([A-Za-z0-9]{3,5})\s*\)\s*$/);
  return (match?.[1] ?? last4)?.toLowerCase() ?? null;
}

/**
 * Synced accounts are only kept while SimpleFIN still sends them. One that
 * has dropped out of the feed (its connection was deleted, typically after
 * reconnecting the same account as a new connection) would otherwise sit
 * there forever with a frozen balance, still counted in net worth. So it's
 * hidden, and if exactly one account in the feed looks like its
 * replacement (same type, same account-number tail), its transactions and
 * balance history move to that account first, so net worth history and
 * past figures don't lose it. Hidden, not deleted: Settings can restore it,
 * and it comes back by itself if SimpleFIN sends it again.
 */
async function retireAccountsMissingFromFeed(
  supabase: SupabaseClient<Database>,
  feed: SimpleFinAccount[],
): Promise<{ retired: number; merged: number }> {
  // An empty feed is more likely a SimpleFIN hiccup than every connection
  // being deleted at once: don't hide anything on it.
  if (feed.length === 0) return { retired: 0, merged: 0 };
  const feedIds = new Set(feed.map((a) => a.id));

  const { data: synced } = await supabase
    .from("accounts")
    .select("id, name, type, last4, simplefin_id, created_at")
    .eq("sync_mode", "auto")
    .eq("is_active", true)
    .not("simplefin_id", "is", null);
  const live = (synced ?? []).filter((a) => feedIds.has(a.simplefin_id!));
  const missing = (synced ?? []).filter((a) => !feedIds.has(a.simplefin_id!));

  let merged = 0;
  for (const old of missing) {
    const tail = accountTail(old.name, old.last4);
    const candidates = tail ? live.filter((a) => a.type === old.type && accountTail(a.name, a.last4) === tail && a.created_at > old.created_at) : [];
    const replacement = candidates.length === 1 ? candidates[0] : null;

    if (replacement) {
      await supabase.from("transactions").update({ account_id: replacement.id }).eq("account_id", old.id);
      // Balance history: keep the replacement's own snapshot on any day both have.
      const { data: taken } = await supabase.from("account_balance_snapshots").select("snapshot_date").eq("account_id", replacement.id);
      const takenDates = (taken ?? []).map((s) => s.snapshot_date);
      let move = supabase.from("account_balance_snapshots").update({ account_id: replacement.id }).eq("account_id", old.id);
      if (takenDates.length > 0) move = move.not("snapshot_date", "in", `(${takenDates.join(",")})`);
      await move;
      merged += 1;
    }

    await supabase
      .from("accounts")
      .update({
        is_active: false,
        sync_error: replacement ? `${REMOVED_NOTE}: merged into ${replacement.name}` : `${REMOVED_NOTE}: its connection was removed`,
      })
      .eq("id", old.id);
  }
  return { retired: missing.length, merged };
}

type RunResult =
  | ({ ok: true } & Record<string, unknown>)
  | { ok: false; status: number; error: string };

async function runForUser(supabase: SupabaseClient<Database>): Promise<RunResult> {
  const accessUrl = await getUserCredential(supabase, "simplefin");
  if (!accessUrl) {
    return { ok: false, status: 400, error: "SimpleFIN not configured — add your access URL in Settings" };
  }

  let sfData;
  try {
    sfData = await fetchSimpleFinAccounts(accessUrl);
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : "SimpleFIN fetch failed" };
  }

  let accountsCreated = 0;
  let accountsUpdated = 0;
  let transactionsUpserted = 0;
  let holdingsSynced = 0;
  let snapshotsRecorded = 0;
  const today = new Date().toISOString().slice(0, 10);

  for (const sfAccount of sfData.accounts) {
    // SimpleFIN reports connection-level problems ("Connection to Example
    // Brokerage may need attention. Auth required") as a flat list
    // of sentences, not tied to a specific account id — matching on the
    // institution name appearing in the sentence is the only correlation
    // SimpleFIN gives us. Set on every sync (including back to null once a
    // connection is fixed) so this never goes stale either direction.
    const syncError = sfAccount.org?.name ? (sfData.errors.find((e) => e.includes(sfAccount.org!.name)) ?? null) : null;

    const { data: existing } = await supabase
      .from("accounts")
      .select("id, is_active, sync_error")
      .eq("simplefin_id", sfAccount.id)
      .maybeSingle();

    let accountId: string;

    if (existing) {
      await supabase
        .from("accounts")
        .update({
          balance: parseFloat(sfAccount.balance),
          balance_updated_at: new Date().toISOString(),
          sync_error: syncError,
          // Back in the feed after this sync hid it for dropping out: show it again.
          ...(!existing.is_active && existing.sync_error?.startsWith(REMOVED_NOTE) ? { is_active: true } : {}),
        })
        .eq("id", existing.id);
      accountId = existing.id;
      accountsUpdated += 1;
    } else {
      const { data: created, error } = await supabase
        .from("accounts")
        .insert({
          name: sfAccount.name,
          institution: sfAccount.org?.name ?? null,
          type: inferAccountType(sfAccount),
          last4: extractLast4(sfAccount.name),
          sync_mode: "auto",
          simplefin_id: sfAccount.id,
          balance: parseFloat(sfAccount.balance),
          balance_updated_at: new Date().toISOString(),
          sync_error: syncError,
        })
        .select("id")
        .single();

      if (error || !created) {
        continue; // skip this account's transactions if we couldn't create it
      }
      accountId = created.id;
      accountsCreated += 1;
    }

    const { error: snapshotError } = await supabase
      .from("account_balance_snapshots")
      .upsert(
        { account_id: accountId, snapshot_date: today, balance: parseFloat(sfAccount.balance) },
        { onConflict: "account_id,snapshot_date" },
      );
    if (!snapshotError) snapshotsRecorded += 1;

    // SimpleFIN reports the full current holdings state on every sync, not
    // a diff — delete and reinsert per account rather than upserting, so a
    // sold-off position correctly disappears instead of lingering stale.
    await supabase.from("holdings").delete().eq("account_id", accountId);
    if (sfAccount.holdings.length > 0) {
      const holdingRows = sfAccount.holdings.map((h) => ({
        account_id: accountId,
        simplefin_holding_id: h.id,
        symbol: h.symbol,
        description: h.description || null,
        shares: parseFloat(h.shares),
        market_value: parseFloat(h.market_value),
        purchase_price: h.purchase_price ? parseFloat(h.purchase_price) : null,
        currency: h.currency || null,
      }));
      const { error: holdingsError, count } = await supabase
        .from("holdings")
        .insert(holdingRows, { count: "exact" });
      if (!holdingsError) holdingsSynced += count ?? holdingRows.length;
    }

    if (sfAccount.transactions.length > 0) {
      const rows = sfAccount.transactions.map((t) => ({
        account_id: accountId,
        // `posted` is reported as 0 for a still-pending transaction —
        // transacted_at (when it actually happened) is the real fallback;
        // "now" only if SimpleFIN sent neither.
        posted_date: new Date((t.posted || t.transacted_at || Math.floor(Date.now() / 1000)) * 1000)
          .toISOString()
          .slice(0, 10),
        merchant: t.payee?.trim() || t.description?.trim() || "Unknown",
        amount: parseFloat(t.amount),
        source: "simplefin" as const,
        source_ref: t.id,
        note: t.memo || null,
        is_pending: t.pending === true,
      }));

      const { error: txError, count } = await supabase
        .from("transactions")
        .upsert(rows, { onConflict: "owner_id,source,source_ref", count: "exact" });

      if (!txError) transactionsUpserted += count ?? rows.length;
    }

    // A pending charge can be cancelled before it ever posts — SimpleFIN
    // just stops including it in the feed rather than sending an explicit
    // "cancelled" marker. Every sync re-fetches this account's full 90-day
    // window regardless of whether anything's pending, so any local row
    // still marked pending that didn't come back in *this* sync's response
    // is presumed cancelled and safe to remove — a posted transaction's id
    // is stable (confirmed above), so a real transaction never legitimately
    // disappears from this window once posted.
    const returnedIds = new Set(sfAccount.transactions.map((t) => t.id));
    const { data: stillPending } = await supabase
      .from("transactions")
      .select("id, source_ref")
      .eq("account_id", accountId)
      .eq("source", "simplefin")
      .eq("is_pending", true);
    const cancelledIds = (stillPending ?? [])
      .filter((row) => row.source_ref && !returnedIds.has(row.source_ref))
      .map((row) => row.id);
    if (cancelledIds.length > 0) {
      await supabase.from("transactions").delete().in("id", cancelledIds);
    }
  }

  const retired = await retireAccountsMissingFromFeed(supabase, sfData.accounts);

  // Splitwise matching isn't only triggered from /api/sync/splitwise — if a
  // Splitwise expense synced before this bank charge existed, nothing would
  // otherwise re-check that pairing once the charge shows up here. Re-run
  // both suggest_* RPCs on every SimpleFIN sync too, before apply_category_
  // rules so freshly-synced category_id-is-null rows are still eligible,
  // so matching works regardless of which side arrives first.
  const { data: expenseMatchesSuggested } = await supabase.rpc("suggest_splitwise_expense_matches");
  const { data: paymentMatchesSuggested } = await supabase.rpc("suggest_splitwise_payment_matches");
  const { data: rulesApplied } = await supabase.rpc("apply_category_rules");
  const { data: patternsApplied } = await supabase.rpc("apply_known_vendor_patterns");
  // After matching and categorization: pairs transfers between accounts and
  // decides how every row counts (spending, card payment, invested, …).
  const { data: flowsUpdated } = await supabase.rpc("refresh_transaction_flows");
  // After categorization, since trip eligibility is decided by category.
  const { data: tripLinksAdded } = await supabase.rpc("apply_trip_auto_assignment");

  await recordCronRun(supabase, "daily_accounts");

  return {
    ok: true,
    accountsCreated,
    accountsUpdated,
    transactionsUpserted,
    holdingsSynced,
    snapshotsRecorded,
    accountsRetired: retired.retired,
    accountsMerged: retired.merged,
    splitwiseMatched: (expenseMatchesSuggested ?? 0) + (paymentMatchesSuggested ?? 0),
    flowsUpdated: flowsUpdated ?? 0,
    rulesApplied: (rulesApplied ?? 0) + (patternsApplied ?? 0),
    tripLinksAdded: tripLinksAdded ?? 0,
    simplefinErrors: sfData.errors,
  };
}

export async function POST(request: Request) {
  if (isCronRequest(request)) {
    const users = await listUsersWithCredential("simplefin");
    const results = [];
    for (const u of users) {
      const supabase = await getCronScopedClient(u.email);
      results.push({ email: u.email, ...(await runForUser(supabase)) });
    }
    return NextResponse.json({ results });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const result = await runForUser(supabase);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  const { ok: _ok, ...body } = result;
  return NextResponse.json(body);
}

export const maxDuration = 60;

// Vercel Cron always sends GET, never POST.
export const GET = cronOnly(POST);
