"use server";

import { revalidatePath } from "next/cache";
import { createSignedInClient } from "@/lib/supabase/server";

/** Only meant for kind='expense' && !is_commitment categories — enforced by what the UI offers, not a DB constraint (is_commitment can change over a category's life). */
export async function setBudget(categoryId: string, monthlyAmount: number) {
  const supabase = await createSignedInClient();
  const { error } = await supabase
    .from("budgets")
    .upsert({ category_id: categoryId, monthly_amount: monthlyAmount, updated_at: new Date().toISOString() }, { onConflict: "owner_id,category_id" });
  if (error) throw new Error(error.message);
  revalidatePath("/budget");
}

export async function clearBudget(categoryId: string) {
  const supabase = await createSignedInClient();
  await supabase.from("budgets").delete().eq("category_id", categoryId);
  revalidatePath("/budget");
}

/**
 * Writes to the SAME goals row Overview's existing savings_rate/monthly_
 * investing progress bar already reads (src/app/(dashboard)/page.tsx) —
 * Budget is the richer home for these targets, not a second source of
 * truth. Upserts by (owner_id, kind) since a user should only ever have
 * one active goal of each of these two kinds for this purpose.
 */
async function upsertRateGoal(kind: "savings_rate" | "monthly_investing", label: string, targetValue: number, suggestedValue: number) {
  const supabase = await createSignedInClient();
  const { data: existing } = await supabase.from("goals").select("id").eq("kind", kind).maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from("goals")
      .update({ target_value: targetValue, suggested_value: suggestedValue, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase
      .from("goals")
      .insert({ kind, label, target_value: targetValue, suggested_value: suggestedValue });
    if (error) throw new Error(error.message);
  }
  revalidatePath("/budget");
  revalidatePath("/");
  revalidatePath("/goals");
}

export async function setSavingsTarget(targetPct: number, suggestedPct: number) {
  await upsertRateGoal("savings_rate", "Savings rate", targetPct, suggestedPct);
}

export async function setInvestTarget(targetMonthlyAmount: number, suggestedMonthlyAmount: number) {
  await upsertRateGoal("monthly_investing", "Monthly investing", targetMonthlyAmount, suggestedMonthlyAmount);
}
