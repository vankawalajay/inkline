"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card } from "@/components/ui/card";
import { CodeInput } from "@/components/ui/code-input";

const BUTTON = "rounded-lg text-2nd font-semibold px-3 py-1.5 disabled:opacity-60";

interface Setup {
  factorId: string;
  qrCode: string;
  secret: string;
}

/** Settings: turn the code from an authenticator app on or off. */
export function TwoStepLogin() {
  // null while loading; then the ids of the authenticators in use.
  const [active, setActive] = useState<string[] | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [confirmingOff, setConfirmingOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "good" | "critical" } | null>(null);

  useEffect(() => {
    let stale = false;
    void createClient()
      .auth.mfa.listFactors()
      .then(({ data, error }) => {
        if (stale) return;
        if (error) setMessage({ text: `Couldn't check: ${error.message}`, tone: "critical" });
        else setActive(data.totp.map((f) => f.id));
      });
    return () => {
      stale = true;
    };
  }, []);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Something went wrong. Try again.", tone: "critical" });
    }
    setBusy(false);
  }

  const start = () =>
    run(async () => {
      const { mfa } = createClient().auth;
      // Left over from a setup that wasn't finished.
      const { data: existing, error: listError } = await mfa.listFactors();
      if (listError) throw listError;
      for (const f of existing.all) if (f.status === "unverified") await mfa.unenroll({ factorId: f.id });
      const { data, error } = await mfa.enroll({ factorType: "totp", issuer: "Inkline", friendlyName: "Authenticator app" });
      if (error) throw error;
      setCode("");
      setSetup({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    });

  const finish = (e: FormEvent) => {
    e.preventDefault();
    if (!setup) return;
    void run(async () => {
      const { auth } = createClient();
      const { error } = await auth.mfa.challengeAndVerify({ factorId: setup.factorId, code });
      if (error) throw new Error("That code didn't work. Enter the one your app shows now.");
      setActive([setup.factorId]);
      setSetup(null);
      setMessage({ text: "Two-step login is on. Other devices have to sign in again.", tone: "good" });
      await auth.signOut({ scope: "others" });
    });
  };

  const cancel = () =>
    run(async () => {
      if (setup) await createClient().auth.mfa.unenroll({ factorId: setup.factorId });
      setSetup(null);
    });

  const turnOff = () =>
    run(async () => {
      const { auth } = createClient();
      for (const factorId of active ?? []) {
        const { error } = await auth.mfa.unenroll({ factorId });
        if (error) throw error;
      }
      await auth.refreshSession();
      setActive([]);
      setConfirmingOff(false);
      setMessage({ text: "Two-step login is off.", tone: "good" });
    });

  const isOn = (active?.length ?? 0) > 0;

  return (
    <section className="flex flex-col gap-5 min-w-0">
      <div>
        <h2 className="font-[var(--font-display)] text-[20px] font-semibold tracking-tight">Two-step login</h2>
        <p className="font-[var(--font-display)] italic text-muted text-2nd mt-0.5 max-w-2xl">
          After your password, Inkline asks for a code from your phone.
        </p>
      </div>
      <Card>
        <div className="flex flex-col gap-4">
          {!setup && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[14px] font-semibold">{active === null ? "Checking…" : isOn ? "On" : "Off"}</div>
                <p className="text-cap text-muted mt-0.5 max-w-md">
                  {isOn
                    ? "Signing in needs your password and a code from your authenticator app."
                    : "Works with any authenticator app, such as Google Authenticator or 1Password. A good idea if Inkline can be opened from the internet."}
                </p>
              </div>
              {active !== null && !isOn && (
                <button type="button" onClick={start} disabled={busy} className={`${BUTTON} bg-accent text-paper`}>
                  Turn on
                </button>
              )}
              {isOn && !confirmingOff && (
                <button type="button" onClick={() => setConfirmingOff(true)} disabled={busy} className={`${BUTTON} border border-line`}>
                  Turn off
                </button>
              )}
              {isOn && confirmingOff && (
                <div className="flex gap-2">
                  <button type="button" onClick={turnOff} disabled={busy} className={`${BUTTON} border border-critical text-critical`}>
                    Yes, turn it off
                  </button>
                  <button type="button" onClick={() => setConfirmingOff(false)} disabled={busy} className={`${BUTTON} border border-line`}>
                    Keep it on
                  </button>
                </div>
              )}
            </div>
          )}

          {setup && (
            <form onSubmit={finish} className="flex flex-col gap-4">
              <div>
                <div className="text-[14px] font-semibold">1. Scan this with your authenticator app</div>
                {/* White behind it in dark mode too, or phones can't read it. */}
                {/* eslint-disable-next-line @next/next/no-img-element -- a data: address, nothing to optimise */}
                <img src={setup.qrCode} alt="QR code for your authenticator app" width={176} height={176} className="mt-2 rounded-lg bg-white p-2" />
                <p className="text-cap text-muted mt-2 max-w-md">
                  Can&rsquo;t scan it? Type this key into the app. Save it in a password manager as well: with it, you can set up a new
                  phone if you lose this one.
                </p>
                <code className="mt-1 block text-2nd break-all select-all">{setup.secret}</code>
              </div>
              <div>
                <label htmlFor="two-step-code" className="text-[14px] font-semibold">
                  2. Enter the 6-digit code it shows
                </label>
                <CodeInput id="two-step-code" value={code} onChange={setCode} className="mt-2 w-40" />
              </div>
              <div className="flex gap-2">
                <button type="submit" disabled={busy || code.length !== 6} className={`${BUTTON} bg-accent text-paper`}>
                  Turn on
                </button>
                <button type="button" onClick={cancel} disabled={busy} className={`${BUTTON} border border-line`}>
                  Cancel
                </button>
              </div>
            </form>
          )}

          {message && (
            <p role="status" className={`text-[12px] ${message.tone === "good" ? "text-good" : "text-critical"}`}>
              {message.text}
            </p>
          )}
        </div>
      </Card>
    </section>
  );
}
