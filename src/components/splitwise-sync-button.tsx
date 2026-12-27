"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export function SplitwiseSyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingReview, setPendingReview] = useState<number | null>(null);

  async function handleSync() {
    setBusy(true);
    setMessage(null);
    setPendingReview(null);
    try {
      const res = await fetch("/api/sync/splitwise", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error ?? "Sync failed");
      } else {
        setMessage(
          `Synced. ${data.expenseRowsCreated} expense${data.expenseRowsCreated === 1 ? "" : "s"}, ` +
            `${data.expenseMatchesSuggested + data.paymentMatchesSuggested} matched, ` +
            `${data.pendingReview} need review.`,
        );
        setPendingReview(data.pendingReview ?? 0);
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
        {busy ? "Syncing…" : "Sync Splitwise"}
      </Button>
      {message && (
        <span className="text-[12px] text-muted max-w-[220px] text-right">
          {message}
          {pendingReview ? (
            <>
              {" "}
              <Link href="/reconcile" className="text-accent underline">
                Review
              </Link>
            </>
          ) : null}
        </span>
      )}
    </div>
  );
}
