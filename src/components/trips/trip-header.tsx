"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteTrip, updateTrip } from "@/app/(dashboard)/trips/actions";
import type { TripKind } from "@/lib/database.types";
import { formatTripDates, type TripSummary } from "@/lib/trips";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { TripForm } from "@/components/trips/trip-form";

interface Trip {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  kind: TripKind;
  people: string[];
}

const STATUS_LABEL: Record<TripSummary["status"], string> = {
  upcoming: "Coming up",
  ongoing: "Happening now",
  past: "Past trip",
};

export function TripHeader({
  trip,
  summary,
  peopleOptions,
  splitwisePeople,
}: {
  trip: Trip;
  summary: TripSummary;
  peopleOptions: string[];
  /** Splitwise counterparties during the trip dates who aren't on the trip yet. */
  splitwisePeople: string[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const values = { name: trip.name, startDate: trip.start_date, endDate: trip.end_date, kind: trip.kind, people: trip.people };

  function handleDelete() {
    startTransition(async () => {
      try {
        await deleteTrip(trip.id);
        router.push("/trips");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't delete the trip");
      }
    });
  }

  function addSplitwisePeople() {
    startTransition(async () => {
      try {
        await updateTrip(trip.id, { ...values, people: [...trip.people, ...splitwisePeople] });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't update the trip");
      }
    });
  }

  if (editing) {
    return (
      <div className="px-4 md:px-8 pt-3">
        <Card>
          <h3 className="text-[15px] font-semibold mb-3">Edit trip</h3>
          <TripForm tripId={trip.id} initial={values} peopleOptions={peopleOptions} onDone={() => setEditing(false)} />
        </Card>
      </div>
    );
  }

  return (
    <header className="px-4 md:px-8 pt-2 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">{trip.name}</h1>
          <span
            className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
              trip.kind === "business" ? "border-accent text-accent bg-[var(--accent-soft)]" : "border-line text-ink-secondary"
            }`}
          >
            {trip.kind === "business" ? "Business" : "Personal"}
          </span>
        </div>
        <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1">
          {formatTripDates(trip.start_date, trip.end_date)} · {summary.days} day{summary.days === 1 ? "" : "s"} ·{" "}
          {STATUS_LABEL[summary.status]}
        </p>
        {trip.people.length > 0 && <p className="text-2nd text-ink-secondary mt-1">With {trip.people.join(", ")}</p>}
        {splitwisePeople.length > 0 && (
          <p className="text-2nd text-ink-secondary mt-1.5">
            Splitwise shows shared expenses with {splitwisePeople.join(", ")} during these dates.{" "}
            <button onClick={addSplitwisePeople} disabled={pending} className="text-accent font-semibold underline disabled:opacity-50">
              Add to trip
            </button>
          </p>
        )}
        {error && <p className="text-2nd text-critical mt-1">{error}</p>}
      </div>

      <div className="flex items-center gap-2">
        {confirmDelete ? (
          <>
            <span className="text-2nd text-critical">Delete this trip? Transactions stay as they are.</span>
            <Button size="sm" onClick={handleDelete} disabled={pending} className="!text-critical !border-critical">
              Delete
            </Button>
            <Button size="sm" onClick={() => setConfirmDelete(false)} disabled={pending}>
              Keep
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" onClick={() => setEditing(true)}>
              Edit trip
            </Button>
            <Button size="sm" onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          </>
        )}
      </div>
    </header>
  );
}
