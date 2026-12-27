"use server";

import { revalidatePath } from "next/cache";
import { createSignedInClient } from "@/lib/supabase/server";

export async function confirmMatch(suggestionId: string) {
  const supabase = await createSignedInClient();
  const { error } = await supabase.rpc("confirm_splitwise_match", { p_suggestion_id: suggestionId });
  if (error) throw new Error(error.message);
  await supabase.rpc("refresh_transaction_flows");
  await supabase.rpc("apply_trip_auto_assignment");

  revalidatePath("/reconcile");
  revalidatePath("/transactions");
  revalidatePath("/");
}

export async function rejectMatch(suggestionId: string) {
  const supabase = await createSignedInClient();
  const { error } = await supabase.rpc("reject_splitwise_match", { p_suggestion_id: suggestionId });
  if (error) throw new Error(error.message);
  await supabase.rpc("refresh_transaction_flows");
  await supabase.rpc("apply_trip_auto_assignment");

  revalidatePath("/reconcile");
  revalidatePath("/transactions");
  revalidatePath("/");
}

/**
 * For anyone without a live Splitwise connection — a hand-tracked
 * "you're owed / you owe" pair, upserted as one row. Net is never passed
 * in here; it's always owedToYou - youOwe wherever it's read
 * (src/app/(dashboard)/reconcile/page.tsx, src/app/(dashboard)/insights/
 * page.tsx) — the 3-field "type your own Net" convenience the edit UI
 * offers is reconciled against these two client-side before this is ever
 * called (src/components/manual-splitwise-balances.tsx), never persisted
 * as its own driftable number.
 */
export async function setManualSplitwiseBalance(owedToYou: number, youOwe: number) {
  const supabase = await createSignedInClient();
  const { error } = await supabase
    .from("manual_splitwise_balances")
    .upsert(
      { owed_to_you: owedToYou, you_owe: youOwe, updated_at: new Date().toISOString() },
      { onConflict: "owner_id" },
    );
  if (error) throw new Error(error.message);

  revalidatePath("/reconcile");
  revalidatePath("/");
}
