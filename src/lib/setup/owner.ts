// Server-only. First-run setup: one account, created once. See /setup.
import { createAdminClient } from "@/lib/supabase/admin";
import { timingSafeStringEqual } from "@/lib/cron-auth";

// Once there's an owner there always is one, so a yes is remembered and the
// sign-in page stops asking the database.
let ownerSeen = false;

/** Throws when the database can't be reached: "don't know" must never open setup. */
export async function hasOwner(): Promise<boolean> {
  if (ownerSeen) return true;
  const { data, error } = await createAdminClient().from("app_owner").select("owner_id").maybeSingle();
  if (error) throw new Error(`Couldn't check whether Inkline is set up: ${error.message}`);
  ownerSeen = data != null;
  return ownerSeen;
}

// Whoever finishes setup owns the install, so a copy that others can reach has
// to ask for something only its owner has:
//   code    SETUP_CODE is set: the screen asks for it
//   open    ALLOW_SETUP_WITHOUT_CODE=true: for installs only this computer can reach
//   locked  neither: setup stays shut instead of open to the first visitor
export type SetupMode = "code" | "open" | "locked";

const MIN_CODE_LENGTH = 12;

export function setupMode(): SetupMode {
  const code = process.env.SETUP_CODE;
  if (code) return code.length >= MIN_CODE_LENGTH ? "code" : "locked";
  return process.env.ALLOW_SETUP_WITHOUT_CODE === "true" ? "open" : "locked";
}

export function setupCodeMatches(entered: string): boolean {
  const mode = setupMode();
  if (mode === "open") return true;
  return mode === "code" && timingSafeStringEqual(entered.trim(), process.env.SETUP_CODE!);
}
