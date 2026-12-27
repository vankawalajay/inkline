import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { localToday } from "@/lib/local-time";
import { getUserSettings } from "@/lib/user-settings";
import { fetchAllRows } from "@/lib/paginate";
import { flowOf, one, reportDate } from "@/lib/tx-helpers";
import { StatTile } from "@/components/ui/stat-tile";
import { TripHeader } from "@/components/trips/trip-header";
import { TripBreakdown } from "@/components/trips/trip-breakdown";
import { TripSuggestions, type TripSuggestion } from "@/components/trips/trip-suggestions";
import { formatMoney, summarizeTrip, tripBucket } from "@/lib/trips";
import { loadPeopleOptions, loadTripItems } from "@/lib/trips-data";

const PRE_TRIP_DAYS = 60;
const POST_TRIP_DAYS = 5;
const REIMBURSEMENT_WAIT_DAYS = 60;

function shiftDate(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export default async function TripPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  await supabase.rpc("apply_trip_auto_assignment");

  const { data: trip } = await supabase
    .from("trips")
    .select("id, name, start_date, end_date, kind, people")
    .eq("id", id)
    .maybeSingle();
  if (!trip) notFound();

  const windowFrom = shiftDate(trip.start_date, -PRE_TRIP_DAYS);
  const windowTo = shiftDate(trip.end_date, trip.kind === "business" ? REIMBURSEMENT_WAIT_DAYS : POST_TRIP_DAYS);

  const [itemsByTrip, peopleOptions, links, nearby, { data: splitwiseInWindow }] = await Promise.all([
    loadTripItems(supabase, id),
    loadPeopleOptions(supabase),
    fetchAllRows((from, to) =>
      supabase.from("trip_transactions").select("trip_id, transaction_id, status").order("transaction_id").order("trip_id").range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select(
          "id, posted_date, effective_date, merchant, display_name, amount, flow, linked_transaction_id, category:categories(name, kind, trip_eligible), account:accounts(name, type)",
        )
        .gte("posted_date", windowFrom)
        .lte("posted_date", windowTo)
        .order("posted_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase
      .from("splitwise_entries")
      .select("counterparty_names")
      .gte("date", trip.start_date)
      .lte("date", trip.end_date)
      .eq("deleted", false)
      .eq("payment", false),
  ]);

  const items = itemsByTrip.get(id) ?? [];
  const summary = summarizeTrip(trip, items, localToday((await getUserSettings()).timeZone));
  const isBusiness = trip.kind === "business";

  // Already in some trip, or already dismissed from this one.
  const taken = new Set(links.filter((l) => l.status === "included" || l.trip_id === id).map((l) => l.transaction_id));

  const suggestions: TripSuggestion[] = [];
  for (const t of nearby) {
    const flow = flowOf(t);
    // Spending, money fronted for work, and money back — never transfers,
    // investment activity, or a card charge covered by its share row.
    if (taken.has(t.id) || !["spend", "refund", "lent", "repaid", "income"].includes(flow)) continue;
    const cat = one(t.category);
    const date = reportDate(t);
    const name = t.display_name ?? t.merchant;
    const bucket = tripBucket(`${t.merchant} ${t.display_name ?? ""}`, cat?.name ?? null);
    const spendCounts =
      (flow === "spend" && cat?.kind === "expense" && cat.trip_eligible) || (isBusiness && flow === "lent");
    const base = { id: t.id, date, name, amount: t.amount, categoryName: cat?.name ?? null, accountName: one(t.account)?.name ?? null };

    if (t.amount < 0 && date < trip.start_date) {
      if (bucket === "Flights" || bucket === "Lodging" || cat?.name === "Travel & other") {
        suggestions.push({ ...base, group: "before" });
      }
    } else if (t.amount < 0 && date > trip.end_date && date <= shiftDate(trip.end_date, POST_TRIP_DAYS)) {
      if (spendCounts) suggestions.push({ ...base, group: "after" });
    } else if (isBusiness && t.amount > 0 && date >= trip.start_date) {
      if (flow === "repaid" || /reimburs|expensify|concur|navan|expense/i.test(`${t.merchant} ${t.display_name ?? ""}`)) {
        suggestions.push({ ...base, group: "reimbursement" });
      }
    }
  }

  const tripPeople = new Set(trip.people.map((p) => p.toLowerCase()));
  const splitwisePeople = [...new Set((splitwiseInWindow ?? []).flatMap((e) => e.counterparty_names))].filter(
    (p) => !tripPeople.has(p.toLowerCase()),
  );

  const autoCount = items.filter((i) => i.source === "auto" && i.amount < 0).length;
  const moneyBack = items.filter((i) => i.amount > 0);

  return (
    <>
      <div className="px-4 md:px-8 pt-6">
        <Link href="/trips" className="text-2nd text-muted hover:text-ink">
          ← All trips
        </Link>
      </div>

      <TripHeader trip={trip} summary={summary} peopleOptions={peopleOptions} splitwisePeople={splitwisePeople} />

      <main className="px-4 md:px-8 pb-10 pt-5 flex flex-col gap-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <StatTile
            label={isBusiness ? "Spent on this trip" : "Your spend"}
            value={formatMoney(summary.spent)}
            caption={
              summary.sharedCount > 0
                ? `of ${formatMoney(summary.groupCost)} total, ${summary.sharedCount} shared expense${summary.sharedCount === 1 ? "" : "s"}`
                : "your share"
            }
          />
          <StatTile
            label="Per day"
            value={summary.perDay > 0 ? formatMoney(summary.perDay) : "—"}
            caption={
              summary.status === "upcoming"
                ? "trip hasn't started"
                : summary.status === "ongoing"
                  ? `day ${summary.daysSoFar} of ${summary.days}`
                  : `over ${summary.days} day${summary.days === 1 ? "" : "s"}`
            }
          />
          {isBusiness ? (
            <>
              <StatTile
                label="Reimbursable"
                value={formatMoney(summary.reimbursable)}
                caption={
                  summary.spent - summary.reimbursable > 0.005
                    ? `${formatMoney(summary.spent - summary.reimbursable)} marked personal`
                    : "left out of your regular spending"
                }
              />
              <StatTile
                label="Still owed to you"
                value={formatMoney(summary.outstanding)}
                caption={summary.received > 0 ? `${formatMoney(summary.received)} received so far` : "no reimbursement added yet"}
                tone={summary.reimbursable > 0 && summary.outstanding === 0 ? "good" : "neutral"}
              />
            </>
          ) : (
            <>
              <StatTile
                label="Expenses"
                value={String(summary.spendCount)}
                caption={`${autoCount} matched automatically, ${summary.spendCount - autoCount} added by hand`}
              />
              <StatTile
                label="Biggest expense"
                value={summary.biggest ? formatMoney(Math.abs(summary.biggest.amount)) : "—"}
                caption={summary.biggest?.name ?? "nothing yet"}
              />
            </>
          )}
        </div>

        <TripBreakdown
          tripId={trip.id}
          isBusiness={isBusiness}
          spent={summary.spent}
          buckets={summary.buckets}
          moneyBack={moneyBack}
        />

        <TripSuggestions tripId={trip.id} suggestions={suggestions} />
      </main>
    </>
  );
}
