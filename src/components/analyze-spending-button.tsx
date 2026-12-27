"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import { Button } from "@/components/ui/button";

export function AnalyzeSpendingButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleAnalyze() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/analyze/spending", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error ?? "Analysis failed");
      } else {
        setMessage(
          data.suggestionsGenerated === 0
            ? "Nothing stood out this time — that's a good sign."
            : `${data.suggestionsGenerated} suggestion${data.suggestionsGenerated === 1 ? "" : "s"} found`,
        );
        void refreshAllPages();
        router.refresh();
      }
    } catch {
      setMessage("Analysis failed. Check the server log.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button onClick={handleAnalyze} disabled={busy} className="whitespace-nowrap">
        {busy ? "Analyzing…" : "Analyze now"}
      </Button>
      {message && <span className="text-[12px] text-muted max-w-[220px] text-right">{message}</span>}
    </div>
  );
}
