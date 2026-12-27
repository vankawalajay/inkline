// Server-only. Deletes a user and everything they own. Used to throw the demo
// away, and to undo a first-run setup that didn't finish.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

// Ordered so that rows are gone before the rows they point at.
const OWNED_TABLES = [
  "splitwise_match_suggestions",
  "spend_suggestions",
  "ai_insights",
  "ai_investment_insights",
  "cron_runs",
  "splitwise_balance_snapshots",
  "manual_splitwise_balances",
  "splitwise_entries",
  "account_balance_snapshots",
  "net_worth_projection_snapshots",
  "holdings",
  "trip_transactions",
  "trips",
  "transaction_amortizations",
  "transactions",
  "statement_profiles",
  "budgets",
  "budget_changes",
  "category_rules",
  "category_match_words",
  "splitwise_category_map",
  "family_commitments",
  "goals",
  "accounts",
  "categories",
  "user_credentials",
] as const satisfies readonly (keyof Database["public"]["Tables"])[];

export async function removeUser(admin: SupabaseClient<Database>, userId: string): Promise<void> {
  // Built-in categories refuse to be deleted until they're no longer marked as built in.
  const { error: flagError } = await admin.from("categories").update({ is_system: false }).eq("owner_id", userId);
  if (flagError) throw new Error(`Couldn't remove categories: ${flagError.message}`);

  for (const table of OWNED_TABLES) {
    const { error } = await admin.from(table).delete().eq("owner_id", userId);
    if (error) throw new Error(`Couldn't remove ${table}: ${error.message}`);
  }

  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) throw new Error(`Couldn't remove the user: ${error.message}`);
}
