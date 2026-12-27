// Server-only. The service-role client skips row-level security and sees every
// user's data: only for jobs that run for everyone, and for first-run setup.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { supabaseServerUrl, supabaseServiceRoleKey } from "@/lib/supabase/config";

export function createAdminClient(): SupabaseClient<Database> {
  return createClient<Database>(supabaseServerUrl(), supabaseServiceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
