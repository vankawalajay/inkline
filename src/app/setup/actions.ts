"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_TIME_ZONE, isTimeZone } from "@/lib/local-time";
import { removeDemo, startDemo } from "@/lib/demo/account";
import { removeUser } from "@/lib/remove-user";
import { hasOwner, setupCodeMatches, setupMode } from "@/lib/setup/owner";

export interface SetupInput {
  code: string;
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  timeZone: string;
}

export interface SetupResult {
  error: string;
}

const ALREADY_SET_UP = "Inkline is already set up. Sign in instead.";
const LOCKED = "Setup is locked on this server.";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Creates the owner's account, signs them in and throws the demo away. Only returns when something went wrong. */
export async function createOwner(input: SetupInput): Promise<SetupResult> {
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const email = input.email.trim().toLowerCase();

  try {
    if (await hasOwner()) return { error: ALREADY_SET_UP };
  } catch (err) {
    console.error("[setup]", err);
    return { error: "Can't reach the database. Check that it's running, then try again." };
  }
  if (setupMode() === "locked") return { error: LOCKED };
  if (!setupCodeMatches(input.code)) {
    await pause(1000);
    return { error: "That setup code isn't right." };
  }
  if (!firstName) return { error: "Enter your first name." };
  if (!/^\S+@\S+\.\S+$/.test(email)) return { error: "Enter a valid email address." };
  if (input.password.length < 8) return { error: "Password must be at least 8 characters." };

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
    user_metadata: {
      first_name: firstName,
      ...(lastName ? { last_name: lastName } : {}),
      time_zone: isTimeZone(input.timeZone) ? input.timeZone : DEFAULT_TIME_ZONE,
      track_family_remittances: false,
    },
  });
  if (error) return { error: error.message };

  // Two people finishing at the same moment: the table only has room for one.
  const { error: ownerError } = await admin.from("app_owner").insert({ owner_id: data.user.id });
  if (ownerError) {
    await removeUser(admin, data.user.id).catch((err) => console.error("[setup]", err));
    return { error: ownerError.code === "23505" ? ALREADY_SET_UP : "Couldn't finish setup. Try again." };
  }

  const supabase = await createClient();
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password: input.password });

  // The account exists either way, so leftovers are only worth a log line:
  // nobody can sign in to the demo without the button, and that's gone now.
  await removeDemo().catch((err) => console.error("[setup] demo not removed:", err));

  redirect(signInError ? "/login" : "/settings");
}

/** Opens the demo. Only returns when something went wrong. */
export async function openDemo(timeZone: string): Promise<SetupResult> {
  try {
    if (await hasOwner()) return { error: ALREADY_SET_UP };
    if (setupMode() === "locked") return { error: LOCKED };
    await startDemo(isTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE);
  } catch (err) {
    console.error("[demo]", err);
    return { error: "The demo couldn't be opened. Check the server log." };
  }
  redirect("/");
}
