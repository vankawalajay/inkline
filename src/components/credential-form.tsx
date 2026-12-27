"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { saveCredential, removeCredential, testCredential, claimSimpleFinToken } from "@/app/(dashboard)/settings/actions";
import type { CredentialProvider } from "@/lib/credentials";
import { formatRelativeTime } from "@/lib/format-relative-time";

function ConnectInstructions({ steps, note }: { steps: string[]; note?: string }) {
  return (
    <details className="mt-2 group">
      <summary className="text-2nd text-accent font-semibold cursor-pointer select-none list-none">
        How to connect <span className="inline-block transition-transform group-open:rotate-90">›</span>
      </summary>
      <ol className="mt-2 flex flex-col gap-1 text-2nd text-ink-secondary list-decimal list-inside">
        {steps.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
      {note && <p className="text-[12px] text-muted mt-2 italic">{note}</p>}
    </details>
  );
}

interface CredentialFieldProps {
  provider: CredentialProvider;
  label: string;
  placeholder: string;
  helpText: string;
  isConfigured: boolean;
  lastVerifiedAt: string | null;
  steps: string[];
  note?: string;
}

export function CredentialField({ provider, label, placeholder, helpText, isConfigured, lastVerifiedAt, steps, note }: CredentialFieldProps) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | "clear" | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "good" | "critical" } | null>(null);

  async function handleSave() {
    if (!value.trim()) return;
    setBusy("save");
    setMessage(null);
    await saveCredential(provider, value);
    setValue("");
    setBusy(null);
    setMessage({ text: "Saved.", tone: "good" });
    router.refresh();
  }

  async function handleTest() {
    setBusy("test");
    setMessage(null);
    const result = await testCredential(provider);
    setBusy(null);
    setMessage(result.ok ? { text: "Verified — this key works.", tone: "good" } : { text: result.error ?? "Test failed", tone: "critical" });
    if (result.ok) router.refresh();
  }

  async function handleClear() {
    setBusy("clear");
    setMessage(null);
    await removeCredential(provider);
    setBusy(null);
    setMessage(null);
    router.refresh();
  }

  return (
    <div className="py-4 border-t border-line first:border-t-0 first:pt-0">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 className="text-[14px] font-semibold">{label}</h3>
          <p className="text-2nd text-ink-secondary mt-0.5 max-w-md">{helpText}</p>
        </div>
        {isConfigured && (
          <span className="text-cap px-1.5 py-0.5 rounded-md border border-accent text-accent bg-[var(--accent-soft)] w-fit shrink-0">
            {lastVerifiedAt ? `Verified ${formatRelativeTime(lastVerifiedAt)}` : "Configured, not verified yet"}
          </span>
        )}
      </div>

      <ConnectInstructions steps={steps} note={note} />

      <div className="flex flex-col sm:flex-row sm:items-center gap-2 mt-3">
        <input
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={isConfigured ? "•••••••••••• (enter a new value to replace it)" : placeholder}
          className="w-full sm:flex-1 sm:min-w-[220px] rounded-xl border border-line bg-paper px-3 py-2 text-[14px] font-mono"
          autoComplete="off"
        />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" onClick={handleSave} disabled={busy !== null || !value.trim()}>
            {busy === "save" ? "Saving…" : isConfigured ? "Update" : "Save"}
          </Button>
          {isConfigured && (
            <>
              <Button size="sm" onClick={handleTest} disabled={busy !== null}>
                {busy === "test" ? "Testing…" : "Test"}
              </Button>
              <Button size="sm" onClick={handleClear} disabled={busy !== null} className="text-critical">
                {busy === "clear" ? "Clearing…" : "Clear"}
              </Button>
            </>
          )}
        </div>
      </div>

      {message && <p className={`text-2nd mt-2 ${message.tone === "good" ? "text-good" : "text-critical"}`}>{message.text}</p>}
    </div>
  );
}

/**
 * SimpleFIN doesn't hand out the access URL directly — you paste a one-time
 * setup token and Inkline exchanges it server-side (claimSimpleFinToken).
 * Kept as its own component rather than a mode flag on CredentialField
 * since the save step calls a different action and the field represents a
 * token, not the credential itself.
 */
export function SimpleFinCredentialField({
  isConfigured,
  lastVerifiedAt,
  steps,
  note,
}: {
  isConfigured: boolean;
  lastVerifiedAt: string | null;
  steps: string[];
  note?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<"claim" | "test" | "clear" | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "good" | "critical" } | null>(null);

  async function handleClaim() {
    if (!value.trim()) return;
    setBusy("claim");
    setMessage(null);
    const result = await claimSimpleFinToken(value);
    setBusy(null);
    if (result.ok) {
      setValue("");
      setMessage({ text: "Connected.", tone: "good" });
      router.refresh();
    } else {
      setMessage({ text: result.error ?? "Couldn't connect", tone: "critical" });
    }
  }

  async function handleTest() {
    setBusy("test");
    setMessage(null);
    const result = await testCredential("simplefin");
    setBusy(null);
    setMessage(result.ok ? { text: "Verified — this key works.", tone: "good" } : { text: result.error ?? "Test failed", tone: "critical" });
    if (result.ok) router.refresh();
  }

  async function handleClear() {
    setBusy("clear");
    setMessage(null);
    await removeCredential("simplefin");
    setBusy(null);
    setMessage(null);
    router.refresh();
  }

  return (
    <div className="py-4 border-t border-line first:border-t-0 first:pt-0">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 className="text-[14px] font-semibold">SimpleFIN</h3>
          <p className="text-2nd text-ink-secondary mt-0.5 max-w-md">
            Syncs your bank, card, and investment accounts automatically. Without it, add accounts by hand and import statements.
          </p>
        </div>
        {isConfigured && (
          <span className="text-cap px-1.5 py-0.5 rounded-md border border-accent text-accent bg-[var(--accent-soft)] w-fit shrink-0">
            {lastVerifiedAt ? `Verified ${formatRelativeTime(lastVerifiedAt)}` : "Configured, not verified yet"}
          </span>
        )}
      </div>

      <ConnectInstructions steps={steps} note={note} />

      <div className="flex flex-col sm:flex-row sm:items-center gap-2 mt-3">
        <input
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={isConfigured ? "Paste a new setup token to reconnect" : "Setup token from SimpleFIN Bridge"}
          className="w-full sm:flex-1 sm:min-w-[220px] rounded-xl border border-line bg-paper px-3 py-2 text-[14px] font-mono"
          autoComplete="off"
        />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" onClick={handleClaim} disabled={busy !== null || !value.trim()}>
            {busy === "claim" ? "Connecting…" : isConfigured ? "Reconnect" : "Connect"}
          </Button>
          {isConfigured && (
            <>
              <Button size="sm" onClick={handleTest} disabled={busy !== null}>
                {busy === "test" ? "Testing…" : "Test"}
              </Button>
              <Button size="sm" onClick={handleClear} disabled={busy !== null} className="text-critical">
                {busy === "clear" ? "Clearing…" : "Clear"}
              </Button>
            </>
          )}
        </div>
      </div>

      {message && <p className={`text-2nd mt-2 ${message.tone === "good" ? "text-good" : "text-critical"}`}>{message.text}</p>}
    </div>
  );
}
