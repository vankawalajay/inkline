import type { ReactNode } from "react";

// The one card shell every section/list/KPI container in this app already
// uses verbatim, previously copy-pasted inline ~40+ times with no shared
// source. `pad` controls the two sizes actually used (tight KPI tiles vs.
// roomier section cards).
export function Card({
  children,
  pad = "normal",
  className = "",
}: {
  children: ReactNode;
  pad?: "tight" | "normal";
  className?: string;
}) {
  return (
    <div
      className={`bg-surface border border-line rounded-2xl shadow-[var(--shadow-card)] ${pad === "tight" ? "p-4" : "p-5"} ${className}`}
    >
      {children}
    </div>
  );
}
