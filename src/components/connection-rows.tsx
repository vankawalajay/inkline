"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import { RefreshCw } from "lucide-react";

export type Health = "disconnected" | "stale" | "live";

export interface ConnectionRowData {
  name: string;
  health: Health;
  statusLabel: string;
  /** One or more endpoints to POST on sync (e.g. Claude fires both insight jobs at once). */
  syncUrls: string[];
}

const DOT_CLASS: Record<Health, string> = {
  disconnected: "bg-[var(--line-strong)]",
  stale: "bg-[var(--warning-fill)]",
  live: "bg-[var(--good)] live-pulse",
};

/**
 * One row per connection — status dot + label + its own inline sync
 * button, replacing what used to be a separate "Connections" status block
 * plus separate full-width "Sync accounts"/"Sync Splitwise" buttons
 * elsewhere in the same menu. A disconnected row's sync button still
 * works (it just surfaces whatever error Settings would explain), rather
 * than being disabled/hidden — the error message itself ("not configured")
 * is a reasonable way to discover that.
 */
export function ConnectionRows({ rows }: { rows: ConnectionRowData[] }) {
  const router = useRouter();
  const [busyIndex, setBusyIndex] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});

  async function handleSync(index: number, urls: string[]) {
    setBusyIndex(index);
    setErrors((prev) => ({ ...prev, [index]: "" }));
    try {
      const responses = await Promise.all(urls.map((url) => fetch(url, { method: "POST" })));
      const failed = responses.find((r) => !r.ok);
      if (failed) {
        const data = await failed.json().catch(() => ({}));
        setErrors((prev) => ({ ...prev, [index]: data.error ?? "Sync failed" }));
      } else {
        await refreshAllPages();
        router.refresh();
      }
    } catch {
      setErrors((prev) => ({ ...prev, [index]: "Sync failed — check the server log" }));
    } finally {
      setBusyIndex(null);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="text-axis font-semibold text-muted uppercase tracking-wide">Connections</div>
      {rows.map((row, i) => (
        <div key={row.name} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 text-2nd">
            <span className={`w-2 h-2 rounded-full shrink-0 ${DOT_CLASS[row.health]}`} aria-hidden="true" />
            <span className="font-semibold text-ink shrink-0">{row.name}</span>
            <span className="text-muted truncate flex-1">{row.statusLabel}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleSync(i, row.syncUrls);
              }}
              disabled={busyIndex === i}
              aria-label={`Sync ${row.name}`}
              className="shrink-0 w-6 h-6 flex items-center justify-center rounded-lg text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-40"
            >
              <RefreshCw size={13} className={busyIndex === i ? "animate-spin" : ""} />
            </button>
          </div>
          {errors[i] && <div className="text-cap text-critical pl-4">{errors[i]}</div>}
        </div>
      ))}
    </div>
  );
}
