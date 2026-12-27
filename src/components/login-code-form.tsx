"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { CodeInput } from "@/components/ui/code-input";

/** The second step of signing in, for accounts with two-step login on. */
export function LoginCodeForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function go(path: string) {
    router.push(path);
    router.refresh();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { mfa } = createClient().auth;
    const { data, error: listError } = await mfa.listFactors();
    // Turned off since: the password was enough.
    if (data && data.totp.length === 0) return go("/");
    let failure = listError;
    for (const factor of data?.totp ?? []) {
      failure = (await mfa.challengeAndVerify({ factorId: factor.id, code })).error;
      if (!failure) return go("/");
    }
    setError(
      failure?.code === "mfa_verification_failed"
        ? "That code didn't work. Enter the one your app shows now."
        : (failure?.message ?? "Couldn't check the code. Try again."),
    );
    setCode("");
    setLoading(false);
  }

  async function startOver() {
    await createClient().auth.signOut({ scope: "local" });
    go("/login");
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-paper px-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm bg-surface border border-line rounded-xl p-8 shadow-[var(--shadow-card)]">
        <div className="font-[var(--font-display)] text-2xl font-semibold tracking-tight">
          Inkline<span className="text-accent">.</span>
        </div>
        <p className="text-muted text-xs mt-1 mb-6">One more step.</p>

        <label className="block text-xs font-semibold text-ink-secondary mb-1" htmlFor="code">
          6-digit code from your authenticator app
        </label>
        <CodeInput id="code" value={code} onChange={setCode} autoFocus className="w-full mb-5" />

        {error && (
          <p role="alert" className="text-xs text-critical mb-4">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading || code.length !== 6}
          className="w-full rounded-lg bg-accent text-paper text-sm font-semibold py-2.5 disabled:opacity-60"
        >
          {loading ? "Checking…" : "Sign in"}
        </button>
        <button type="button" onClick={startOver} className="w-full text-xs text-muted mt-4 underline">
          Use a different account
        </button>
        <p className="text-cap text-muted mt-5 leading-relaxed">
          Lost your phone? Whoever runs this Inkline can turn off two-step login for you. The install guide explains how.
        </p>
      </form>
    </div>
  );
}
