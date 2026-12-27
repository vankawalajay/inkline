// Route-handler-only. Lists which users have a given provider's credential
// configured, using the service-role client (the only client that can see
// across every owner_id) — each sync/analyze route then loops that list,
// minting one scoped session per user via getCronScopedClient(email) so
// every downstream query/RPC still runs exactly as it does for a real
// logged-in user. Friends-and-family scale: a plain serial loop inside the
// existing route/maxDuration, no job queue needed.
import { createAdminClient } from "@/lib/supabase/admin";
import type { CredentialProvider } from "@/lib/credentials";

export interface CronUser {
  id: string;
  email: string;
}

export async function listUsersWithCredential(provider: CredentialProvider): Promise<CronUser[]> {
  const admin = createAdminClient();

  const { data: rows } = await admin.from("user_credentials").select("owner_id").eq("provider", provider);
  const ownerIds = new Set((rows ?? []).map((r) => r.owner_id));
  if (ownerIds.size === 0) return [];

  // listUsers() paginates but a handful of users never needs a second page —
  // one call, filter client-side.
  const { data: userList } = await admin.auth.admin.listUsers();
  return (userList?.users ?? [])
    .filter((u) => ownerIds.has(u.id) && u.email)
    .map((u) => ({ id: u.id, email: u.email! }));
}
