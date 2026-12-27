"use client";

import { useState, useTransition, type FormEvent, type InputHTMLAttributes } from "react";
import { createOwner, openDemo } from "@/app/setup/actions";
import type { SetupMode } from "@/lib/setup/owner";

function Field({ label, hint, ...input }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="mb-4">
      <label className="block text-xs font-semibold text-ink-secondary mb-1" htmlFor={input.id}>
        {label}
      </label>
      <input {...input} className="w-full rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-accent" />
      {hint && <p className="text-cap text-muted mt-1">{hint}</p>}
    </div>
  );
}

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** First run: make the one account this install has, or look around with made-up data first. */
export function SetupForm({ mode, inDemo }: { mode: SetupMode; inDemo: boolean }) {
  const [values, setValues] = useState({ code: "", firstName: "", lastName: "", email: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [creating, startCreating] = useTransition();
  const [opening, startOpening] = useTransition();
  const busy = creating || opening;

  const bind = (key: keyof typeof values) => ({
    id: key,
    name: key,
    value: values[key],
    onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value })),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (values.password !== values.confirm) {
      setError("Passwords don't match.");
      return;
    }
    const { confirm: _, ...input } = values;
    startCreating(async () => {
      const result = await createOwner({ ...input, timeZone: browserTimeZone() });
      if (result) setError(result.error);
    });
  }

  function handleDemo() {
    setError(null);
    startOpening(async () => {
      const result = await openDemo(browserTimeZone());
      if (result) setError(result.error);
    });
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-paper px-4 py-10">
      <div className="w-full max-w-sm bg-surface border border-line rounded-xl p-8 shadow-[var(--shadow-card)]">
        <h1 className="font-[var(--font-display)] text-2xl font-semibold tracking-tight">
          Inkline<span className="text-accent">.</span>
        </h1>

        {mode === "locked" ? (
          <p className="text-sm text-ink-secondary mt-4 leading-relaxed">
            This Inkline isn&rsquo;t set up yet, and setup is locked. Whoever runs the server needs to set a{" "}
            <code>SETUP_CODE</code> of at least 12 characters, then restart it.
          </p>
        ) : (
          <>
            <p className="text-muted text-xs mt-1 mb-6">Create your account. Sign-up closes for good once you do.</p>

            <form onSubmit={handleSubmit}>
              {mode === "code" && (
                <Field {...bind("code")} label="Setup code" hint="Shown when Inkline was installed." required autoComplete="off" />
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field {...bind("firstName")} label="First name" required autoComplete="given-name" />
                <Field {...bind("lastName")} label="Last name (optional)" autoComplete="family-name" />
              </div>
              <Field {...bind("email")} label="Email" type="email" required autoComplete="email" />
              <Field
                {...bind("password")}
                label="Password"
                hint="At least 8 characters. Keep it somewhere safe."
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
              />
              <Field {...bind("confirm")} label="Confirm password" type="password" required minLength={8} autoComplete="new-password" />

              {error && (
                <p role="alert" className="text-xs text-critical mb-4">
                  {error}
                </p>
              )}

              <button type="submit" disabled={busy} className="w-full rounded-lg bg-accent text-paper text-sm font-semibold py-2.5 disabled:opacity-60">
                {creating ? "Creating your account…" : "Create account"}
              </button>
            </form>

            <div className="flex items-center gap-3 my-5 text-cap text-muted">
              <span className="h-px flex-1 bg-line" />
              or
              <span className="h-px flex-1 bg-line" />
            </div>

            <button
              type="button"
              onClick={handleDemo}
              disabled={busy}
              className="w-full rounded-lg border border-line text-ink text-sm font-semibold py-2.5 hover:border-accent disabled:opacity-60"
            >
              {opening ? "Preparing the demo…" : inDemo ? "Back to the demo" : "Try the demo first"}
            </button>
            <p className="text-cap text-muted mt-3 leading-relaxed">
              The demo is filled with made-up data you can click through and change. It&rsquo;s deleted when you create your account.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
