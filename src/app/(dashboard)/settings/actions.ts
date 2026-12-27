"use server";

import { revalidatePath } from "next/cache";
import { createSignedInClient } from "@/lib/supabase/server";
import {
  setUserCredential,
  clearUserCredential,
  markCredentialVerified,
  getUserCredential,
  type CredentialProvider,
} from "@/lib/credentials";
import { fetchSimpleFinAccounts } from "@/lib/simplefin";
import { fetchCurrentUser } from "@/lib/splitwise";
import { anthropicModel } from "@/lib/anthropic";
import { fetchWeeklyFxRate } from "@/lib/alphavantage";
import Anthropic from "@anthropic-ai/sdk";

export async function saveCredential(provider: CredentialProvider, value: string) {
  const trimmed = value.trim();
  if (!trimmed) return;
  const supabase = await createSignedInClient();
  await setUserCredential(supabase, provider, trimmed);
  revalidatePath("/settings");
}

export async function removeCredential(provider: CredentialProvider) {
  const supabase = await createSignedInClient();
  await clearUserCredential(supabase, provider);
  revalidatePath("/settings");
}

/**
 * SimpleFIN Bridge hands out a one-time "setup token" per app connection,
 * not the access URL directly — the token is a base64 blob that decodes to
 * a claim URL, and POSTing to that claim URL (exactly once; a second claim
 * fails) returns the real access URL as the response body. Doing that
 * exchange here means a friend just pastes the setup token SimpleFIN gave
 * them, instead of running a curl command themselves.
 */
export async function claimSimpleFinToken(setupToken: string): Promise<{ ok: boolean; error?: string }> {
  // Before anything else: this fetches an address taken from the input.
  const supabase = await createSignedInClient();
  const token = setupToken.trim();
  if (!token) return { ok: false, error: "Paste a setup token first" };

  let claimUrl: string;
  try {
    claimUrl = Buffer.from(token, "base64").toString("utf8");
    if (!/^https:\/\//.test(claimUrl)) throw new Error("not a url");
  } catch {
    return { ok: false, error: "That doesn't look like a valid SimpleFIN setup token" };
  }

  let accessUrl: string;
  try {
    const res = await fetch(claimUrl, { method: "POST" });
    if (!res.ok) {
      return {
        ok: false,
        error:
          res.status === 403
            ? "This token was already claimed — generate a new one in SimpleFIN Bridge and try again"
            : `SimpleFIN rejected the token (HTTP ${res.status})`,
      };
    }
    accessUrl = (await res.text()).trim();
    new URL(accessUrl); // throws if SimpleFIN didn't actually return a URL
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't reach SimpleFIN to claim this token" };
  }

  await setUserCredential(supabase, "simplefin", accessUrl);
  // A successful claim is itself proof the connection is real and live.
  await markCredentialVerified(supabase, "simplefin");
  revalidatePath("/settings");
  return { ok: true };
}

/**
 * Fires one cheap, real call per provider against whatever's already
 * saved — immediate pass/fail feedback instead of waiting for the next
 * cron run to discover a bad key.
 */
export async function testCredential(provider: CredentialProvider): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createSignedInClient();
  const value = await getUserCredential(supabase, provider);
  if (!value) return { ok: false, error: "Not configured yet" };

  try {
    if (provider === "simplefin") {
      await fetchSimpleFinAccounts(value, Math.floor(Date.now() / 1000) - 86400);
    } else if (provider === "splitwise") {
      await fetchCurrentUser(value);
    } else if (provider === "alphavantage") {
      const result = await fetchWeeklyFxRate(value, "USD", "EUR");
      if (result.kind === "rate_limited") return { ok: false, error: "Alpha Vantage's limit is reached for now. Try again tomorrow." };
      if (result.kind === "unsupported") return { ok: false, error: "Alpha Vantage didn't accept this key" };
    } else {
      await new Anthropic({ apiKey: value }).messages.create({
        model: anthropicModel(),
        max_tokens: 8,
        messages: [{ role: "user", content: "hi" }],
      });
    }
    await markCredentialVerified(supabase, provider);
    revalidatePath("/settings");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Test failed" };
  }
}
