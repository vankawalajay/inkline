"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function SetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords don't match.");
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({ password });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    router.push("/auth/set-name");
    router.refresh();
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-paper px-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm bg-surface border border-line rounded-xl p-8 shadow-[var(--shadow-card)]"
      >
        <div className="font-[var(--font-display)] text-2xl font-semibold tracking-tight">
          Inkline<span className="text-accent">.</span>
        </div>
        <p className="text-muted text-xs mt-1 mb-6">Set a password to finish setting up your account.</p>

        <label className="block text-xs font-semibold text-ink-secondary mb-1" htmlFor="password">
          New password
        </label>
        <input
          id="password"
          type="password"
          required
          autoComplete="new-password"
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full mb-4 rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-accent"
        />

        <label className="block text-xs font-semibold text-ink-secondary mb-1" htmlFor="confirm">
          Confirm password
        </label>
        <input
          id="confirm"
          type="password"
          required
          autoComplete="new-password"
          minLength={8}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="w-full mb-5 rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-accent"
        />

        {error && <p className="text-xs text-critical mb-4">{error}</p>}

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-lg bg-accent text-paper text-sm font-semibold py-2.5 disabled:opacity-60"
        >
          {loading ? "Saving…" : "Set password & continue"}
        </button>

        <p className="text-cap text-muted mt-5 leading-relaxed">
          You&rsquo;ll use this password to sign in from now on. Next, tell us your name — then head to Settings
          to connect your own SimpleFIN, Splitwise, and Anthropic accounts.
        </p>
      </form>
    </div>
  );
}
