import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { fetchCurrentUser, fetchExpenses, myShares, SPLITWISE_BALANCES_TAG } from "@/lib/splitwise";
import type { Database } from "@/lib/database.types";
import { cronOnly, isCronRequest } from "@/lib/cron-auth";
import { getCronScopedClient } from "@/lib/cron-session";
import { listUsersWithCredential } from "@/lib/cron-fanout";
import { getUserCredential } from "@/lib/credentials";
import { recordCronRun } from "@/lib/cron-runs";

// Pulling further back than the bank ledger goes creates Splitwise-only
// history with nothing to ever reconcile against — confusing, not useful
// (a flat 18-month default used to do exactly that for anyone whose bank
// ledger was shorter). Anchor to
// the earliest bank transaction instead; only fall back to a fixed window
// when there's no bank data at all yet to anchor to, and keep that fallback
// itself short for the same reason — not the old 18-month default.
const FALLBACK_LOOKBACK_MONTHS = 3;

type RunResult =
  | ({ ok: true } & Record<string, unknown>)
  | { ok: false; status: number; error: string };

async function runForUser(supabase: SupabaseClient<Database>): Promise<RunResult> {
  const apiKey = await getUserCredential(supabase, "splitwise");
  if (!apiKey) {
    return { ok: false, status: 400, error: "Splitwise not configured — add your API key in Settings" };
  }

  const { data: earliestBankTx } = await supabase
    .from("transactions")
    .select("posted_date")
    .in("source", ["simplefin", "csv", "pdf"])
    .order("posted_date", { ascending: true })
    .limit(1)
    .maybeSingle();

  let me;
  let expenses;
  try {
    me = await fetchCurrentUser(apiKey);
    let since: string;
    if (earliestBankTx) {
      since = earliestBankTx.posted_date;
    } else {
      const fallback = new Date();
      fallback.setMonth(fallback.getMonth() - FALLBACK_LOOKBACK_MONTHS);
      since = fallback.toISOString().slice(0, 10);
    }
    expenses = await fetchExpenses(apiKey, since);
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : "Splitwise fetch failed" };
  }

  const rows = expenses.map((e) => {
    const { paid, owed, counterpartyNames } = myShares(e, me.id);
    return {
      splitwise_id: e.id,
      description: e.description?.trim() || "Splitwise expense",
      cost: parseFloat(e.cost),
      currency_code: e.currency_code,
      date: e.date.slice(0, 10),
      payment: e.payment,
      deleted: e.deleted_at != null,
      group_id: e.group_id,
      my_paid_share: paid,
      my_owed_share: owed,
      counterparty_names: counterpartyNames,
      category_name: e.category?.name ?? null,
    };
  });

  let entriesUpserted = 0;
  if (rows.length > 0) {
    const { error, count } = await supabase
      .from("splitwise_entries")
      .upsert(rows, { onConflict: "owner_id,splitwise_id", count: "exact" });
    if (error) {
      return { ok: false, status: 500, error: error.message };
    }
    entriesUpserted = count ?? rows.length;
  }

  // Order matters: expenses must be materialized before matching runs
  // against them, and materialization must happen before apply_category_
  // rules() so Splitwise descriptions are eligible for learned rules.
  const { data: expenseRowsCreated } = await supabase.rpc("sync_splitwise_expenses");
  const { data: expenseMatchesSuggested } = await supabase.rpc("suggest_splitwise_expense_matches");
  const { data: paymentMatchesSuggested } = await supabase.rpc("suggest_splitwise_payment_matches");
  const { data: rulesApplied } = await supabase.rpc("apply_category_rules");
  const { data: patternsApplied } = await supabase.rpc("apply_known_vendor_patterns");
  const { data: flowsUpdated } = await supabase.rpc("refresh_transaction_flows");
  const { data: tripLinksAdded } = await supabase.rpc("apply_trip_auto_assignment");

  const { count: pendingReview } = await supabase
    .from("splitwise_match_suggestions")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");

  await recordCronRun(supabase, "daily_splitwise");
  // Friend balances are cached for 15 minutes (see fetchFriendBalances):
  // expire them now so the next page load after a sync is fresh.
  revalidateTag(SPLITWISE_BALANCES_TAG, { expire: 0 });

  return {
    ok: true,
    entriesUpserted,
    expenseRowsCreated: expenseRowsCreated ?? 0,
    expenseMatchesSuggested: expenseMatchesSuggested ?? 0,
    paymentMatchesSuggested: paymentMatchesSuggested ?? 0,
    pendingReview: pendingReview ?? 0,
    flowsUpdated: flowsUpdated ?? 0,
    rulesApplied: (rulesApplied ?? 0) + (patternsApplied ?? 0),
    tripLinksAdded: tripLinksAdded ?? 0,
  };
}

export async function POST(request: Request) {
  if (isCronRequest(request)) {
    const users = await listUsersWithCredential("splitwise");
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
