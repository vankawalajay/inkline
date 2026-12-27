"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import { Button } from "@/components/ui/button";
import { formatNative } from "@/lib/currencies";

export function FxRateSyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleSync() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/sync/fx-rates", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error ?? "FX sync failed");
      } else {
        const rates = Object.entries(data.rates as Record<string, number>).map(([code, rate]) => `1 USD = ${formatNative(rate, code)}`);
        setMessage(`${rates.join(", ")}. ${data.accountsRecalculated} account${data.accountsRecalculated === 1 ? "" : "s"} updated.`);
        void refreshAllPages();
        router.refresh();
      }
    } catch {
      setMessage("FX sync failed. Check the server log.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" onClick={handleSync} disabled={busy}>
        {busy ? "Syncing…" : "Sync exchange rates"}
      </Button>
      {message && <span className="text-[12px] text-muted max-w-[220px] text-right">{message}</span>}
    </div>
  );
}
