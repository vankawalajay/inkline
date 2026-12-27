// Server-only. Reads/writes one user's encrypted API credential, scoped by
// whichever Supabase client the caller already holds (their own session, or
// a cron-minted session for a specific user — see cron-session.ts). RLS plus
// user_credentials' owner_id default handle scoping; this file never filters
// on owner_id explicitly, same as every other per-user table in this app.
// Callers only ever get back a decrypted string or null — the ciphertext
// and encryption key never leave crypto.ts/this file.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { encryptSecret, decryptSecret } from "@/lib/crypto";

export type CredentialProvider = "simplefin" | "splitwise" | "anthropic" | "alphavantage";

export async function getUserCredential(
  supabase: SupabaseClient<Database>,
  provider: CredentialProvider,
): Promise<string | null> {
  const { data } = await supabase
    .from("user_credentials")
    .select("ciphertext")
    .eq("provider", provider)
    .maybeSingle();
  return data ? decryptSecret(data.ciphertext) : null;
}

/**
 * The first saved key for a provider that this client can see: the user's own,
 * or anyone's with the service-role client. Only for keys that fetch shared
 * data (see alphaVantageKey), never for ones that reach into someone's accounts.
 */
export async function getAnyCredential(db: SupabaseClient<Database>, provider: "alphavantage"): Promise<string | null> {
  const { data } = await db.from("user_credentials").select("ciphertext").eq("provider", provider).order("created_at").limit(1);
  return data?.[0] ? decryptSecret(data[0].ciphertext) : null;
}

export async function setUserCredential(
  supabase: SupabaseClient<Database>,
  provider: CredentialProvider,
  value: string,
): Promise<void> {
  await supabase
    .from("user_credentials")
    .upsert(
      { provider, ciphertext: encryptSecret(value), updated_at: new Date().toISOString() },
      { onConflict: "owner_id,provider" },
    );
}

export async function clearUserCredential(supabase: SupabaseClient<Database>, provider: CredentialProvider): Promise<void> {
  await supabase.from("user_credentials").delete().eq("provider", provider);
}

export interface ConfiguredCredential {
  provider: CredentialProvider;
  lastVerifiedAt: string | null;
}

/** For the settings page: which providers are configured, without ever returning the value. */
export async function listConfiguredProviders(supabase: SupabaseClient<Database>): Promise<ConfiguredCredential[]> {
  const { data } = await supabase.from("user_credentials").select("provider, last_verified_at");
  return (data ?? []).map((r) => ({ provider: r.provider, lastVerifiedAt: r.last_verified_at }));
}

export async function markCredentialVerified(supabase: SupabaseClient<Database>, provider: CredentialProvider): Promise<void> {
  await supabase.from("user_credentials").update({ last_verified_at: new Date().toISOString() }).eq("provider", provider);
}
