import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { InfoTip } from "@/components/ui/info-tip";
import { localToday } from "@/lib/local-time";
import { getUserSettings } from "@/lib/user-settings";
import { StatTile } from "@/components/ui/stat-tile";
import { Card } from "@/components/ui/card";
import { NewTripCard } from "@/components/trips/trip-form";
import { formatMoney, formatTripDates, summarizeTrip, type TripSummary } from "@/lib/trips";
import type { TripKind } from "@/lib/database.types";
import { loadPeopleOptions, loadTripItems } from "@/lib/trips-data";

interface TripRow {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  kind: TripKind;
  people: string[];
}

export default async function TripsPage() {
  const supabase = await createClient();
  // Self-healing: anything categorized or synced since the last run gets
  // attached before the numbers below are computed.
  await supabase.rpc("apply_trip_auto_assignment");

  const [{ data: trips }, itemsByTrip, peopleOptions] = await Promise.all([
    supabase.from("trips").select("id, name, start_date, end_date, kind, people").order("start_date", { ascending: false }),
    loadTripItems(supabase),
    loadPeopleOptions(supabase),
  ]);

  const today = localToday((await getUserSettings()).timeZone);
  const rows = (trips ?? []).map((t) => ({ trip: t, summary: summarizeTrip(t, itemsByTrip.get(t.id) ?? [], today) }));

  const yearPrefix = String(today.getFullYear());
  const thisYear = rows.filter((r) => r.trip.start_date.startsWith(yearPrefix));
  const personalThisYear = thisYear.filter((r) => r.trip.kind === "personal");
  const personalSpent = personalThisYear.reduce((s, r) => s + r.summary.spent, 0);
  const personalDays = personalThisYear.reduce((s, r) => s + r.summary.daysSoFar, 0);
  const outstanding = rows.filter((r) => r.trip.kind === "business").reduce((s, r) => s + r.summary.outstanding, 0);
  const businessWithOutstanding = rows.filter((r) => r.trip.kind === "business" && r.summary.outstanding > 0).length;

  const groups: { title: string; rows: typeof rows }[] = [
    { title: "Happening now", rows: rows.filter((r) => r.summary.status === "ongoing") },
    { title: "Coming up", rows: rows.filter((r) => r.summary.status === "upcoming").reverse() },
    { title: "Past trips", rows: rows.filter((r) => r.summary.status === "past") },
  ].filter((g) => g.rows.length > 0);

  return (
    <>
      <header className="px-4 md:px-8 pt-6">
        <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">Trips</h1>
        <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1 max-w-2xl">
          Spending grouped by trip, your share.
          <InfoTip label="How charges join a trip" className="ml-1">
            Food, transport, shopping and travel charges inside a trip&rsquo;s dates attach automatically; anything else
            can be added from Transactions. Amounts are your share.
          </InfoTip>
        </p>
      </header>

      <main className="px-4 md:px-8 pb-10 pt-5 flex flex-col gap-4">
        {rows.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <StatTile label={`Trips in ${yearPrefix}`} value={String(thisYear.length)} caption={`${personalThisYear.length} personal`} />
            <StatTile label="Spent on personal trips" value={formatMoney(personalSpent)} caption={`in ${yearPrefix}, your share`} />
            <StatTile
              label="Per trip day"
              value={personalDays > 0 ? formatMoney(personalSpent / personalDays) : "—"}
              caption={`across ${personalDays} personal trip day${personalDays === 1 ? "" : "s"}`}
            />
            <StatTile
              label="Awaiting reimbursement"
              value={formatMoney(outstanding)}
              caption={businessWithOutstanding ? `from ${businessWithOutstanding} business trip${businessWithOutstanding === 1 ? "" : "s"}` : "nothing outstanding"}
            />
          </div>
        )}

        <NewTripCard peopleOptions={peopleOptions} />

        {rows.length === 0 && (
          <Card>
            <p className="text-[14px] text-ink-secondary">
              No trips yet. Create one with its dates and the matching charges will show up here on their own.
            </p>
          </Card>
        )}

        {groups.map((g) => (
          <section key={g.title} className="flex flex-col gap-2.5">
            <h2 className="font-[var(--font-display)] italic text-[15px] text-muted">{g.title}</h2>
            <div className="grid md:grid-cols-2 gap-3.5">
              {g.rows.map(({ trip, summary }) => (
                <TripCard key={trip.id} trip={trip} summary={summary} />
              ))}
            </div>
          </section>
        ))}
      </main>
    </>
  );
}

function TripCard({ trip, summary }: { trip: TripRow; summary: TripSummary }) {
  const topBuckets = summary.buckets
    .slice()
    .sort((a, b) => b.total - a.total)
    .slice(0, 3);
  const isBusiness = trip.kind === "business";

  return (
    <Link href={`/trips/${trip.id}`} className="block group">
      <Card className="h-full transition-colors group-hover:border-accent">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[16px] font-semibold truncate">{trip.name}</div>
            <div className="text-2nd text-ink-secondary mt-0.5">
              {formatTripDates(trip.start_date, trip.end_date)} · {summary.days} day{summary.days === 1 ? "" : "s"}
            </div>
          </div>
          <span
            className={`shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
              isBusiness ? "border-accent text-accent bg-[var(--accent-soft)]" : "border-line text-ink-secondary"
            }`}
          >
            {isBusiness ? "Business" : "Personal"}
          </span>
        </div>

        <div className="mt-3 flex items-baseline gap-2 flex-wrap">
          <span className="font-[var(--font-display)] text-[28px] font-semibold tabular-nums">{formatMoney(summary.spent)}</span>
          <span className="text-2nd text-ink-secondary">
            {summary.spendCount} expense{summary.spendCount === 1 ? "" : "s"}
            {summary.perDay > 0 && <> · {formatMoney(summary.perDay)}/day</>}
          </span>
        </div>

        {topBuckets.length > 0 && (
          <div className="mt-1.5 text-2nd text-ink-secondary">
            {topBuckets.map((b, i) => (
              <span key={b.bucket}>
                {i > 0 && " · "}
                {b.bucket} <span className="tabular-nums text-ink">{formatMoney(b.total)}</span>
              </span>
            ))}
          </div>
        )}

        {isBusiness && summary.reimbursable > 0 && (
          <div className={`mt-1.5 text-2nd ${summary.outstanding > 0 ? "text-ink-secondary" : "text-good"}`}>
            {summary.outstanding > 0
              ? `${formatMoney(summary.outstanding)} of ${formatMoney(summary.reimbursable)} still to be reimbursed`
              : `${formatMoney(summary.reimbursable)} reimbursed`}
          </div>
        )}

        {trip.people.length > 0 && (
          <div className="mt-2.5 text-[12px] text-muted truncate">With {trip.people.join(", ")}</div>
        )}
      </Card>
    </Link>
  );
}
