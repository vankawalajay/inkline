import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

export type CronJob = "daily_accounts" | "daily_prices" | "daily_splitwise" | "weekly_fx" | "weekly_insights" | "weekly_investment_insights";

// One row per job, upserted on every successful run (see
// supabase/migrations/20260814150000_cron_runs.sql) — "last synced" lines
// shown on each tab read from here rather than a proxy data column, since a
// run that finds nothing new wouldn't otherwise touch any data timestamp.
export async function recordCronRun(supabase: SupabaseClient<Database>, job: CronJob) {
  await supabase.from("cron_runs").upsert({ job, ran_at: new Date().toISOString() }, { onConflict: "owner_id,job" });
}

/** For scheduled jobs that cover everyone in one go: notes the run for each user it did something for. */
export async function recordCronRunFor(admin: SupabaseClient<Database>, job: CronJob, ownerIds: string[]) {
  if (ownerIds.length === 0) return;
  const ran_at = new Date().toISOString();
  await admin.from("cron_runs").upsert(ownerIds.map((owner_id) => ({ owner_id, job, ran_at })), { onConflict: "owner_id,job" });
}

export async function getCronRunTimes(supabase: SupabaseClient<Database>): Promise<Record<CronJob, string | null>> {
  const { data } = await supabase.from("cron_runs").select("job, ran_at");
  const map: Record<CronJob, string | null> = {
    daily_accounts: null,
    daily_prices: null,
    daily_splitwise: null,
    weekly_fx: null,
    weekly_insights: null,
    weekly_investment_insights: null,
  };
  for (const row of data ?? []) {
    map[row.job as CronJob] = row.ran_at;
  }
  return map;
}
