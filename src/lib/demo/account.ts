// Server-only. The "Try the demo first" account: made-up data, no password
// anyone knows, and only there until the owner's real account exists.
import { randomBytes } from "node:crypto";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { removeUser } from "@/lib/remove-user";
import { DEMO_SYMBOL_PREFIX } from "@/lib/demo/symbols";
import { seedDemo } from "@/lib/demo/seed";

const DEMO_EMAIL = "demo@example.com";

async function findDemoUser(admin: SupabaseClient<Database>): Promise<User | undefined> {
  const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error(`Couldn't look for the demo account: ${error.message}`);
  return data.users.find((u) => u.email === DEMO_EMAIL && u.app_metadata?.is_demo === true);
}

/** Deletes the demo account and its data. Does nothing when there isn't one. */
export async function removeDemo(): Promise<void> {
  const admin = createAdminClient();
  const demo = await findDemoUser(admin);
  if (demo) await removeUser(admin, demo.id);
  const { error } = await admin.from("ticker_price_history").delete().like("symbol", `${DEMO_SYMBOL_PREFIX}%`);
  if (error) throw new Error(`Couldn't remove the demo's prices: ${error.message}`);
}

/** Signs this browser in to the demo, building it first when there isn't one from today. */
export async function startDemo(timeZone: string): Promise<void> {
  const admin = createAdminClient();
  const existing = await findDemoUser(admin);
  // Its data runs up to the day it was made, so an older one is rebuilt.
  const isFresh = existing?.app_metadata?.demo_ready === true && existing.created_at.slice(0, 10) === new Date().toISOString().slice(0, 10);

  if (!isFresh) {
    if (existing) await removeDemo();
    const { data, error } = await admin.auth.admin.createUser({
      email: DEMO_EMAIL,
      password: randomBytes(32).toString("base64url"),
      email_confirm: true,
      user_metadata: { first_name: "Alex", last_name: "Morgan", time_zone: timeZone, track_family_remittances: true },
      app_metadata: { is_demo: true },
    });
    if (error) throw new Error(`Couldn't create the demo account: ${error.message}`);
    try {
      await seedDemo(admin, data.user.id, await signIn(admin), timeZone);
      const { error: readyError } = await admin.auth.admin.updateUserById(data.user.id, { app_metadata: { is_demo: true, demo_ready: true } });
      if (readyError) throw new Error(readyError.message);
    } catch (err) {
      await removeDemo();
      throw err;
    }
    return;
  }

  await signIn(admin);
}

/** Opens a demo session in this browser's cookies, the way scheduled syncs open one for a user. */
async function signIn(admin: SupabaseClient<Database>): Promise<SupabaseClient<Database>> {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: DEMO_EMAIL });
  if (error) throw new Error(`Couldn't open the demo: ${error.message}`);
  const supabase = await createClient();
  const { error: verifyError } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: data.properties.hashed_token });
  if (verifyError) throw new Error(`Couldn't open the demo: ${verifyError.message}`);
  return supabase;
}
