"use server";

import { revalidatePath } from "next/cache";
import { createSignedInClient } from "@/lib/supabase/server";

/**
 * Pages you've visited are kept in the browser for a few minutes
 * (experimental.staleTimes in next.config.ts), so switching tabs is
 * instant. Server actions that call revalidatePath already clear them;
 * call this after data changes any other way — a sync through a route
 * handler, or a write made straight from the browser — so no tab keeps
 * showing numbers from before the change.
 */
export async function refreshAllPages(): Promise<void> {
  await createSignedInClient();
  revalidatePath("/", "layout");
}
