import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/lib/database.types";
import { authCookieName, supabaseAnonKey, supabaseServerUrl } from "@/lib/supabase/config";

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient<Database>(
    supabaseServerUrl(),
    supabaseAnonKey(),
    {
      cookieOptions: { name: authCookieName() },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component with no request context to
            // write to — safe to ignore because proxy.ts refreshes the
            // session on every request anyway.
          }
        },
      },
    },
  );
}

/**
 * For server actions. The browser can call an action from any address,
 * including the few that proxy.ts lets through without signing in, so each
 * one checks for itself. Row-level security still decides which rows it sees.
 */
export async function createSignedInClient() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) throw new Error("Not signed in");
  // Everyone's second step is checked by the database as well; this stops the
  // few actions that do something before touching it.
  if (data.claims.aal !== "aal2") {
    const { data: needsCode, error } = await supabase.rpc("needs_second_step");
    if (error || needsCode) throw new Error("Not signed in");
  }
  return supabase;
}
