import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { fetchAllRows } from "@/lib/paginate";
import {
  TRIP_LINK_SELECT,
  TRIP_TX_SELECT,
  resolveTripItems,
  summarizeTrip,
  supersededTargets,
  type TripItem,
  type TripLinkRow,
  type TripTxRow,
} from "@/lib/trips";
import { localToday } from "@/lib/local-time";
import { userSettingsFor } from "@/lib/user-settings";

type Client = SupabaseClient<Database>;

/** Every trip's resolved items, keyed by trip id. Pass tripId to load just one. */
export async function loadTripItems(supabase: Client, tripId?: string): Promise<Map<string, TripItem[]>> {
  const links = await fetchAllRows<TripLinkRow>((from, to) => {
    let q = supabase.from("trip_transactions").select(TRIP_LINK_SELECT).eq("status", "included");
    if (tripId) q = q.eq("trip_id", tripId);
    return q.order("created_at", { ascending: true }).order("transaction_id", { ascending: true }).range(from, to);
  });

  const targets = supersededTargets(links);
  const linkedRows: TripTxRow[] = targets.length
    ? ((await supabase.from("transactions").select(TRIP_TX_SELECT).in("id", targets)).data ?? [])
    : [];

  const byTrip = new Map<string, TripLinkRow[]>();
  for (const l of links) byTrip.set(l.trip_id, [...(byTrip.get(l.trip_id) ?? []), l]);

  const result = new Map<string, TripItem[]>();
  for (const [id, tripLinks] of byTrip) result.set(id, resolveTripItems(tripLinks, linkedRows));
  return result;
}

export interface WorkReceivable {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  reimbursable: number;
  received: number;
  outstanding: number;
  items: TripItem[];
}

/**
 * Business-trip spend you've paid but haven't been reimbursed for yet — a
 * receivable, counted alongside Splitwise balances as money owed to you.
 * Every business trip is returned (fully reimbursed ones still matter for
 * workReceivableAsOf's history); `total` is what's outstanding today.
 */
export async function loadWorkReceivables(supabase: Client): Promise<{ total: number; trips: WorkReceivable[] }> {
  const { data: trips } = await supabase
    .from("trips")
    .select("id, name, start_date, end_date, kind")
    .eq("kind", "business")
    .order("start_date", { ascending: false });
  if (!trips?.length) return { total: 0, trips: [] };

  const itemsByTrip = await loadTripItems(supabase);
  const today = localToday((await userSettingsFor(supabase)).timeZone);
  const result: WorkReceivable[] = [];
  for (const t of trips) {
    const items = itemsByTrip.get(t.id) ?? [];
    const s = summarizeTrip(t, items, today);
    result.push({ ...t, reimbursable: s.reimbursable, received: s.received, outstanding: s.outstanding > 0.005 ? s.outstanding : 0, items });
  }
  return { total: result.reduce((sum, r) => sum + r.outstanding, 0), trips: result };
}

/** What was owed as of a past date, from each trip's own expense and reimbursement dates. */
export function workReceivableAsOf(trips: WorkReceivable[], asOf: string): number {
  let total = 0;
  for (const t of trips) {
    let owed = 0;
    for (const i of t.items) {
      if (i.date > asOf) continue;
      if (i.amount < 0 && i.reimbursable) owed += Math.abs(i.amount);
      else if (i.amount > 0) owed -= i.amount;
    }
    total += Math.max(0, owed);
  }
  return total;
}

/** People you've split expenses with on Splitwise, most frequent first. */
export async function loadPeopleOptions(supabase: Client): Promise<string[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase.from("splitwise_entries").select("counterparty_names").eq("deleted", false).order("splitwise_id").range(from, to),
  );
  const counts = new Map<string, number>();
  for (const r of rows) for (const n of r.counterparty_names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
}
