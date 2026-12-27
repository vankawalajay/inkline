"use server";

import { revalidatePath } from "next/cache";
import { createSignedInClient } from "@/lib/supabase/server";
import type { TripKind } from "@/lib/database.types";

export interface TripInput {
  name: string;
  startDate: string;
  endDate: string;
  kind: TripKind;
  people: string[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validate(input: TripInput): { name: string; start_date: string; end_date: string; kind: TripKind; people: string[] } {
  const name = input.name.trim();
  if (!name) throw new Error("Give the trip a name");
  if (!ISO_DATE.test(input.startDate) || !ISO_DATE.test(input.endDate)) throw new Error("Pick a start and end date");
  if (input.endDate < input.startDate) throw new Error("The trip can't end before it starts");
  if (input.kind !== "personal" && input.kind !== "business") throw new Error("Unknown trip type");
  const people = [...new Set(input.people.map((p) => p.trim()).filter(Boolean))];
  return { name, start_date: input.startDate, end_date: input.endDate, kind: input.kind, people };
}

// Business-trip membership changes what counts as regular spending, so
// every page that totals spending has to re-render, not just Trips.
function revalidateAll() {
  revalidatePath("/trips", "layout");
  revalidatePath("/transactions");
  revalidatePath("/");
  revalidatePath("/budget");
  revalidatePath("/insights");
}

export async function createTrip(input: TripInput): Promise<string> {
  const supabase = await createSignedInClient();
  const { data, error } = await supabase.from("trips").insert(validate(input)).select("id").single();
  if (error) throw new Error(error.message);
  await supabase.rpc("apply_trip_auto_assignment");
  revalidateAll();
  return data.id;
}

export async function updateTrip(tripId: string, input: TripInput): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase.from("trips").update(validate(input)).eq("id", tripId);
  if (error) throw new Error(error.message);
  await supabase.rpc("apply_trip_auto_assignment");
  revalidateAll();
}

export async function deleteTrip(tripId: string): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase.from("trips").delete().eq("id", tripId);
  if (error) throw new Error(error.message);
  revalidateAll();
}

/**
 * A bank charge that's been superseded by a Splitwise match or a manual
 * split isn't what counts as spend anymore — its share row is. Link that
 * instead, so the trip shows your share and business exclusion lands on
 * the row cash-flow math actually reads.
 */
async function effectiveTransactionId(supabase: Awaited<ReturnType<typeof createSignedInClient>>, transactionId: string): Promise<string> {
  const { data } = await supabase
    .from("transactions")
    .select("linked_transaction_id, flow")
    .eq("id", transactionId)
    .maybeSingle();
  if (!data) throw new Error("Transaction not found");
  return data.linked_transaction_id && data.flow === "covered" ? data.linked_transaction_id : transactionId;
}

/** Adds (or moves) a transaction to a trip. Moving away from another trip leaves a tombstone there so auto-assignment can't pull it back. */
export async function addTransactionToTrip(tripId: string, transactionId: string): Promise<void> {
  const supabase = await createSignedInClient();
  const txId = await effectiveTransactionId(supabase, transactionId);

  const { error: moveError } = await supabase
    .from("trip_transactions")
    .update({ status: "excluded" })
    .eq("transaction_id", txId)
    .eq("status", "included")
    .neq("trip_id", tripId);
  if (moveError) throw new Error(moveError.message);

  const { error } = await supabase
    .from("trip_transactions")
    .upsert({ trip_id: tripId, transaction_id: txId, source: "manual", status: "included" }, { onConflict: "trip_id,transaction_id" });
  if (error) throw new Error(error.message);
  revalidateAll();
}

export async function removeTransactionFromTrip(tripId: string, transactionId: string): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase
    .from("trip_transactions")
    .update({ status: "excluded" })
    .eq("trip_id", tripId)
    .eq("transaction_id", transactionId);
  if (error) throw new Error(error.message);
  revalidateAll();
}

/** "Not trip-related" on a pre-trip booking suggestion — a tombstone so it stops being suggested. */
export async function dismissTripSuggestion(tripId: string, transactionId: string): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase
    .from("trip_transactions")
    .upsert({ trip_id: tripId, transaction_id: transactionId, source: "manual", status: "excluded" }, { onConflict: "trip_id,transaction_id" });
  if (error) throw new Error(error.message);
  revalidatePath("/trips", "layout");
}

export async function setTripItemReimbursable(tripId: string, transactionId: string, reimbursable: boolean): Promise<void> {
  const supabase = await createSignedInClient();
  const { error } = await supabase
    .from("trip_transactions")
    .update({ reimbursable })
    .eq("trip_id", tripId)
    .eq("transaction_id", transactionId);
  if (error) throw new Error(error.message);
  revalidateAll();
}
