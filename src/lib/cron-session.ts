import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { createAdminClient } from "@/lib/supabase/admin";
import { supabaseAnonKey, supabaseServerUrl } from "@/lib/supabase/config";

// Route-handler-only (never imported by proxy.ts — see cron-auth.ts).
//
// A cron trigger has no browser session to read a user from, and the
// service-role key alone bypasses RLS entirely (auth.uid() resolves to
// null under it) — which would break every owner_id default and every RPC
// that scopes itself via auth.uid(). Minting a real session for a specific
// user instead means every existing query, insert, and RPC keeps working
// completely unchanged, cron or not. Which user to mint for is the caller's
// job — see cron-fanout.ts, which lists every user configured for a given
// sync and hands each email in here one at a time.
export async function getCronScopedClient(email: string): Promise<SupabaseClient<Database>> {
  const admin = createAdminClient();

  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (linkError || !linkData) {
    throw new Error(`Failed to mint cron session: ${linkError?.message ?? "no link data"}`);
  }

  const scoped = createSupabaseClient<Database>(supabaseServerUrl(), supabaseAnonKey());
  const { data: verified, error: verifyError } = await scoped.auth.verifyOtp({
    type: "magiclink",
    token_hash: linkData.properties.hashed_token,
  });
  if (verifyError || !verified.session) {
    throw new Error(`Failed to verify cron session: ${verifyError?.message ?? "no session"}`);
  }

  // With two-step login on, the database turns away a session without a code.
  // Listing this one as the server's own is what lets the sync through.
  const claims = JSON.parse(Buffer.from(verified.session.access_token.split(".")[1], "base64url").toString());
  const { error: listError } = await admin.from("scheduled_sessions").insert({ session_id: claims.session_id });
  if (listError) throw new Error(`Failed to register cron session: ${listError.message}`);
  await admin.from("scheduled_sessions").delete().lt("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

  return scoped;
}
