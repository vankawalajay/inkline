// Server-only. Per-user settings kept in the user's own auth metadata, next to
// their name. They travel inside the session token, which is verified locally,
// so reading them costs no database round trip.
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_TIME_ZONE, isTimeZone } from "@/lib/local-time";

export interface UserSettings {
  firstName: string | undefined;
  timeZone: string;
  trackFamilyRemittances: boolean;
  /** Signed in to the try-it-out account, not a real one. */
  isDemo: boolean;
}

export async function userSettingsFor(supabase: SupabaseClient<Database>): Promise<UserSettings> {
  const { data } = await supabase.auth.getClaims();
  const own = (data?.claims.user_metadata ?? {}) as Record<string, unknown>;
  // app_metadata can only be written by the server, unlike user_metadata.
  const app = (data?.claims.app_metadata ?? {}) as Record<string, unknown>;
  return {
    firstName: typeof own.first_name === "string" && own.first_name ? own.first_name : undefined,
    timeZone: isTimeZone(own.time_zone) ? own.time_zone : DEFAULT_TIME_ZONE,
    trackFamilyRemittances: own.track_family_remittances === true,
    isDemo: app.is_demo === true,
  };
}

/** The signed-in user's settings, read once per request however many callers ask. */
export const getUserSettings = cache(async () => userSettingsFor(await createClient()));
