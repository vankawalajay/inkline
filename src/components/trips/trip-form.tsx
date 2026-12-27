"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { createTrip, updateTrip } from "@/app/(dashboard)/trips/actions";
import type { TripKind } from "@/lib/database.types";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";

const TEXT_INPUT_CLASS = "w-full rounded-xl border border-line bg-paper px-3 py-2 text-[14px]";

export interface TripFormValues {
  name: string;
  startDate: string;
  endDate: string;
  kind: TripKind;
  people: string[];
}

export function TripForm({
  tripId,
  initial,
  peopleOptions,
  onDone,
}: {
  tripId?: string;
  initial?: TripFormValues;
  /** Names you've split expenses with on Splitwise, most frequent first. */
  peopleOptions: string[];
  onDone?: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [startDate, setStartDate] = useState(initial?.startDate ?? "");
  const [endDate, setEndDate] = useState(initial?.endDate ?? "");
  const [kind, setKind] = useState<TripKind>(initial?.kind ?? "personal");
  const [people, setPeople] = useState<string[]>(initial?.people ?? []);
  const [personInput, setPersonInput] = useState("");

  const lowerPeople = new Set(people.map((p) => p.toLowerCase()));
  const query = personInput.trim().toLowerCase();
  const matches = query
    ? peopleOptions.filter((p) => p.toLowerCase().includes(query) && !lowerPeople.has(p.toLowerCase())).slice(0, 6)
    : [];

  function addPerson(raw: string) {
    const p = raw.trim();
    if (p && !lowerPeople.has(p.toLowerCase())) setPeople((prev) => [...prev, p]);
    setPersonInput("");
  }

  function handleSubmit() {
    setError(null);
    const values = { name, startDate, endDate: endDate || startDate, kind, people };
    startTransition(async () => {
      try {
        if (tripId) {
          await updateTrip(tripId, values);
          onDone?.();
        } else {
          const id = await createTrip(values);
          router.push(`/trips/${id}`);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't save the trip");
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        placeholder="Trip name, e.g. Lisbon with college friends"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={TEXT_INPUT_CLASS}
        autoFocus={!tripId}
      />

      <div className="flex flex-col sm:flex-row gap-2">
        <label className="flex flex-col gap-1 sm:w-48">
          <span className="text-[12px] text-ink-secondary">Starts</span>
          <DateInput value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 sm:w-48">
          <span className="text-[12px] text-ink-secondary">Ends</span>
          <DateInput value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-[12px] text-ink-secondary">Type</span>
          <div className="flex items-center gap-1 bg-paper border border-line rounded-xl p-0.5 w-fit">
            {(["personal", "business"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`px-3 py-1.5 rounded-lg text-2nd font-semibold transition-colors ${
                  kind === k ? "bg-[var(--accent-soft)] text-accent" : "text-ink-secondary hover:text-ink"
                }`}
              >
                {k === "personal" ? "Personal" : "Business"}
              </button>
            ))}
          </div>
        </div>
      </div>
      {kind === "business" && (
        <p className="text-[12px] text-ink-secondary -mt-1">
          Expenses on this trip are treated as reimbursable and left out of your regular spending and budget. You can
          mark individual ones as personal from the trip page.
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] text-ink-secondary">People</span>
        {people.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {people.map((p) => (
              <span key={p} className="inline-flex items-center gap-1 text-2nd pl-2.5 pr-1 py-1 rounded-lg border border-line bg-paper">
                {p}
                <button
                  type="button"
                  onClick={() => setPeople((prev) => prev.filter((x) => x !== p))}
                  aria-label={`Remove ${p}`}
                  className="w-5 h-5 inline-flex items-center justify-center rounded-md text-muted hover:text-ink hover:bg-surface-hover"
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="relative sm:w-80">
          <input
            placeholder={peopleOptions.length ? "Add someone from Splitwise, or type a name" : "Type a name"}
            value={personInput}
            onChange={(e) => setPersonInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                addPerson(matches[0] && e.key === "Enter" && matches[0].toLowerCase().startsWith(query) ? matches[0] : personInput);
              }
            }}
            className={TEXT_INPUT_CLASS}
          />
          {matches.length > 0 && (
            <div className="absolute z-20 left-0 right-0 mt-1 bg-surface border border-line rounded-xl shadow-[var(--shadow-card)] p-1 flex flex-col">
              {matches.map((m) => (
                <button
                  key={m}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => addPerson(m)}
                  className="text-left text-2nd px-2.5 py-1.5 rounded-lg hover:bg-surface-hover"
                >
                  {m}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {error && <div className="text-2nd text-critical">{error}</div>}

      <div className="flex items-center gap-2">
        <Button variant="primary" size="sm" onClick={handleSubmit} disabled={pending}>
          {pending ? "Saving…" : tripId ? "Save changes" : "Create trip"}
        </Button>
        {onDone && (
          <Button size="sm" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

export function NewTripCard({ peopleOptions }: { peopleOptions: string[] }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="primary" onClick={() => setOpen(true)} className="w-fit">
        + New trip
      </Button>
    );
  }
  return (
    <Card>
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-[15px] font-semibold">New trip</h3>
        <button onClick={() => setOpen(false)} className="text-2nd text-muted hover:text-ink">
          Cancel
        </button>
      </div>
      <TripForm peopleOptions={peopleOptions} />
    </Card>
  );
}
