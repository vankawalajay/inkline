"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import { Button } from "@/components/ui/button";

export function SyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleSync() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/sync/simplefin", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error ?? "Sync failed");
      } else {
        setMessage(
          `Synced. ${data.accountsCreated} account${data.accountsCreated === 1 ? "" : "s"} added, ` +
            `${data.accountsUpdated} updated, ${data.transactionsUpserted} transactions, ` +
            `${data.rulesApplied} auto-categorized.`,
        );
        await refreshAllPages();
        router.refresh();
      }
    } catch {
      setMessage("Sync failed. Check the server log.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button onClick={handleSync} disabled={busy}>
        {busy ? "Syncing…" : "Sync accounts"}
      </Button>
      {message && <span className="text-[12px] text-muted max-w-[220px] text-right">{message}</span>}
    </div>
  );
}
