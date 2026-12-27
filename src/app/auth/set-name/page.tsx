"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// Last step of the invite flow, right after set-password — stores first/last
// name in the user's own auth metadata (updateUser({data}) is self-service,
// same mechanism set-password already uses for the password itself), no new
// table needed. Read back by overviewGreeting() via user_metadata.first_name.
export default function SetNamePage() {
  const router = useRouter();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!firstName.trim() || !lastName.trim()) {
      setError("Both first and last name are required.");
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({
      data: { first_name: firstName.trim(), last_name: lastName.trim() },
    });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    router.push("/settings");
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
        <p className="text-muted text-xs mt-1 mb-6">Last step — what should we call you?</p>

        <label className="block text-xs font-semibold text-ink-secondary mb-1" htmlFor="firstName">
          First name
        </label>
        <input
          id="firstName"
          type="text"
          required
          autoComplete="given-name"
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
          className="w-full mb-4 rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-accent"
        />

        <label className="block text-xs font-semibold text-ink-secondary mb-1" htmlFor="lastName">
          Last name
        </label>
        <input
          id="lastName"
          type="text"
          required
          autoComplete="family-name"
          value={lastName}
          onChange={(e) => setLastName(e.target.value)}
          className="w-full mb-5 rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-accent"
        />

        {error && <p className="text-xs text-critical mb-4">{error}</p>}

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-lg bg-accent text-paper text-sm font-semibold py-2.5 disabled:opacity-60"
        >
          {loading ? "Saving…" : "Finish setup"}
        </button>

        <p className="text-cap text-muted mt-5 leading-relaxed">
          Used for your greeting on the Overview page — head to Settings next to connect your own SimpleFIN,
          Splitwise, and Anthropic accounts.
        </p>
      </form>
    </div>
  );
}
