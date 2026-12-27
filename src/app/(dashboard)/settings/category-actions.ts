"use server";

import { revalidatePath } from "next/cache";
import { createSignedInClient } from "@/lib/supabase/server";
import type { CategoryKind } from "@/lib/database.types";

export async function createCategory(name: string, colorSlot: number, isCommitment: boolean, kind: CategoryKind, isIrregular: boolean = false) {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Name can't be empty" };

  const supabase = await createSignedInClient();
  const insert = (slot: number) =>
    supabase.from("categories").insert({ name: trimmed, color_slot: slot, is_commitment: isCommitment, kind, is_irregular: isIrregular });
  let { error } = await insert(colorSlot);
  // 23514 = check violation: a database still on the 1–6 colour check (the
  // twelve-colours migration not applied yet). Fall back into 1–6 rather
  // than failing the whole create over a colour.
  if (error?.code === "23514" && colorSlot > 6) ({ error } = await insert(((colorSlot - 1) % 6) + 1));

  if (error) {
    return { ok: false, error: error.code === "23505" ? "You already have a category with that name" : error.message };
  }
  revalidatePath("/settings");
  revalidatePath("/budget");
  return { ok: true };
}

/**
 * Not exposed for is_system categories — Budget's income/expense/investment
 * partitioning depends on those keeping the kind this app assigned them
 * (see category_kind migration), so the UI never offers this control for
 * them in the first place; guarded here too in case it's ever called
 * directly.
 */
export async function updateCategoryKind(categoryId: string, kind: CategoryKind): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createSignedInClient();

  const { data: category } = await supabase.from("categories").select("is_system").eq("id", categoryId).maybeSingle();
  if (category?.is_system) {
    return { ok: false, error: "Built-in categories can't be reclassified." };
  }

  const { error } = await supabase.from("categories").update({ kind }).eq("id", categoryId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/settings");
  revalidatePath("/budget");
  return { ok: true };
}

/**
 * Unlike kind, is_irregular carries no structural dependency elsewhere in
 * the app — it only softens how Budget averages and displays a category —
 * so it's editable for every category, is_system included.
 */
export async function updateCategoryIrregular(categoryId: string, isIrregular: boolean): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createSignedInClient();
  const { error } = await supabase.from("categories").update({ is_irregular: isIrregular }).eq("id", categoryId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/settings");
  revalidatePath("/budget");
  return { ok: true };
}

/** The category's colour slot (see COLOR_SLOTS in categories-manager.tsx). */
export async function updateCategoryColor(categoryId: string, colorSlot: number): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createSignedInClient();
  const { error } = await supabase.from("categories").update({ color_slot: colorSlot }).eq("id", categoryId);
  if (error?.code === "23514") return { ok: false, error: "Colours 7–12 need the twelve-colours database migration applied first." };
  if (error) return { ok: false, error: error.message };

  revalidatePath("/settings");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Whether charges in this category attach to a trip automatically when they fall inside its dates. */
export async function updateCategoryTripEligible(categoryId: string, tripEligible: boolean): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createSignedInClient();
  const { error } = await supabase.from("categories").update({ trip_eligible: tripEligible }).eq("id", categoryId);
  if (error) return { ok: false, error: error.message };
  await supabase.rpc("apply_trip_auto_assignment");

  revalidatePath("/settings");
  revalidatePath("/trips", "layout");
  revalidatePath("/transactions");
  revalidatePath("/");
  revalidatePath("/budget");
  return { ok: true };
}

/**
 * Checked here too, not just left to the DB trigger (see
 * prevent_system_category_delete() in the category_management migration) —
 * this way the UI gets a clean message instead of surfacing the trigger's
 * raw exception text.
 */
export async function deleteCategory(categoryId: string): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createSignedInClient();

  const { data: category } = await supabase.from("categories").select("is_system").eq("id", categoryId).maybeSingle();
  if (category?.is_system) {
    return { ok: false, error: "This category is built into Inkline's automation and can't be deleted." };
  }

  const { error } = await supabase.from("categories").delete().eq("id", categoryId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/settings");
  revalidatePath("/budget");
  return { ok: true };
}

/**
 * Inserts the word, then immediately re-runs apply_category_rules() so any
 * already-synced, still-uncategorized transaction matching this word gets
 * swept right away instead of waiting for the next sync.
 */
export async function addMatchWord(categoryId: string, word: string): Promise<{ ok: boolean; error?: string; applied?: number }> {
  const trimmed = word.trim().toLowerCase();
  if (!trimmed) return { ok: false, error: "Word can't be empty" };

  const supabase = await createSignedInClient();
  const { error } = await supabase.from("category_match_words").insert({ category_id: categoryId, word: trimmed });
  if (error) {
    return { ok: false, error: error.code === "23505" ? "That word is already mapped to a category" : error.message };
  }

  const { data: applied } = await supabase.rpc("apply_category_rules");
  // A newly categorized refund/income row can change how it counts.
  await supabase.rpc("refresh_transaction_flows");
  await supabase.rpc("apply_trip_auto_assignment");
  revalidatePath("/settings");
  return { ok: true, applied: applied ?? 0 };
}

export async function removeMatchWord(wordId: string) {
  const supabase = await createSignedInClient();
  await supabase.from("category_match_words").delete().eq("id", wordId);
  revalidatePath("/settings");
}
