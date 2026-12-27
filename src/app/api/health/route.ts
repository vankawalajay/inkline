import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { supabaseAnonKey, supabaseServerUrl } from "@/lib/supabase/config";
import { isCronRequest } from "@/lib/cron-auth";
import packageJson from "../../../../package.json";

// Is this install working? Used by Docker, the deploy script and CI. Anyone
// can ask, so the public answer is only yes or no. Signed-in users and
// requests carrying the cron secret also get what's needed to fix a "no".
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 4000;

async function authIsUp(): Promise<boolean> {
  try {
    const res = await fetch(`${supabaseServerUrl()}/auth/v1/health`, {
      headers: { apikey: supabaseAnonKey() },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The newest database change applied, or null when the database can't be read. */
async function latestMigration(): Promise<string | null> {
  try {
    const { data, error } = await createAdminClient().rpc("latest_migration").abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    return error ? null : data;
  } catch {
    return null;
  }
}

async function maySeeDetails(request: Request): Promise<boolean> {
  if (isCronRequest(request)) return true;
  try {
    const { data } = await (await createClient()).auth.getClaims();
    return !!data?.claims;
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  const [auth, migration, details] = await Promise.all([authIsUp(), latestMigration(), maySeeDetails(request)]);
  const ok = auth && migration != null;
  const body = details ? { ok, version: packageJson.version, migration, auth, database: migration != null } : { ok };
  return NextResponse.json(body, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
