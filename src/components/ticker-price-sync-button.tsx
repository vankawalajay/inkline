"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import { Button } from "@/components/ui/button";

export function TickerPriceSyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleSync() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/sync/ticker-prices", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error ?? "Price sync failed");
      } else {
        setMessage(
          `${data.symbolsProcessed} symbol${data.symbolsProcessed === 1 ? "" : "s"} updated, ` +
            `${data.symbolsSkipped} already fresh, ${data.pricePointsUpserted} price points.` +
            (data.rateLimited ? " Hit Alpha Vantage's rate limit, rest will pick up next run." : ""),
        );
        void refreshAllPages();
        router.refresh();
      }
    } catch {
      setMessage("Price sync failed. Check the server log.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button onClick={handleSync} disabled={busy}>
        {busy ? "Fetching price history…" : "Sync price history"}
      </Button>
      {message && <span className="text-[12px] text-muted max-w-[240px] text-right">{message}</span>}
      {busy && <span className="text-cap text-muted max-w-[240px] text-right">Can take a few minutes on first run</span>}
    </div>
  );
}
