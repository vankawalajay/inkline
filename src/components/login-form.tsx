"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const supabase = createClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    const hasSecondStep = data.user.factors?.some((f) => f.status === "verified");
    router.push(hasSecondStep ? "/login?step=code" : "/");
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
        <p className="text-muted text-xs mt-1 mb-6">Private dashboard — sign in to continue.</p>

        <label className="block text-xs font-semibold text-ink-secondary mb-1" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full mb-4 rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-accent"
        />

        <label className="block text-xs font-semibold text-ink-secondary mb-1" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full mb-5 rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-accent"
        />

        {error && <p className="text-xs text-critical mb-4">{error}</p>}

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-lg bg-accent text-paper text-sm font-semibold py-2.5 disabled:opacity-60"
        >
          {loading ? "Signing in…" : "Sign in"}
        </button>

        <p className="text-cap text-muted mt-5 leading-relaxed">
          There&rsquo;s no sign-up here: accounts are created by whoever runs this Inkline.
        </p>
      </form>
    </div>
  );
}
