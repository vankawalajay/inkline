"use client";

import { formatUsd } from "@/lib/format";

export interface WaterfallCategoryStep {
  name: string;
  amount: number; // positive magnitude, subtracted
  /** 1–12 for a category colour; 0 for the folded "Everything else" (drawn muted). */
  colorSlot: number;
}

/**
 * Income bridge, drawn horizontally: one row per step, so every label is
 * written out in full and every value is an exact dollar figure — the
 * vertical version cut names to "Family r…" and rounded $250 to "-$0.3k".
 * Each category bar starts where the previous one left off, so the bars
 * still walk income down to what was saved.
 */
export function WaterfallChart({
  income,
  categories,
  onRowClick,
}: {
  income: number;
  categories: WaterfallCategoryStep[];
  /** Income or a category row lists its transactions (not the Saved total). */
  onRowClick?: (name: string, kind: "income" | "expense") => void;
  /** Kept for callers; rows size themselves now. */
  plotHeight?: number;
}) {
  type Step = { name: string; from: number; to: number; kind: "income" | "expense" | "total"; color: string };
  const steps: Step[] = [{ name: "Income", from: 0, to: income, kind: "income", color: "var(--good)" }];
  let cumulative = income;
  for (const c of categories) {
    const from = cumulative;
    cumulative -= c.amount;
    steps.push({ name: c.name, from, to: cumulative, kind: "expense", color: c.colorSlot > 0 ? `var(--cat-${c.colorSlot})` : "var(--muted)" });
  }
  const deficit = cumulative < 0;
  steps.push({ name: deficit ? "Overspent" : "Saved", from: 0, to: cumulative, kind: "total", color: deficit ? "var(--critical)" : "var(--accent)" });

  const max = Math.max(0, ...steps.flatMap((s) => [s.from, s.to]));
  const min = Math.min(0, ...steps.flatMap((s) => [s.from, s.to]));
  const range = max - min || 1;
  const pct = (v: number) => ((v - min) / range) * 100;

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {steps.map((s, i) => {
        const lo = Math.min(s.from, s.to);
        const hi = Math.max(s.from, s.to);
        const amount = Math.abs(s.to - s.from);
        const sign = s.kind === "income" ? "+" : s.kind === "total" ? (deficit ? "-" : "+") : "-";
        const share = income > 0 && s.kind !== "income" ? ` · ${Math.round((amount / income) * 100)}% of income` : "";
        return (
          <div
            key={s.name + i}
            role={onRowClick && s.kind !== "total" ? "button" : undefined}
            tabIndex={onRowClick && s.kind !== "total" ? 0 : undefined}
            onClick={onRowClick && s.kind !== "total" ? () => onRowClick(s.name, s.kind === "income" ? "income" : "expense") : undefined}
            onKeyDown={
              onRowClick && s.kind !== "total"
                ? (e) => (e.key === "Enter" || e.key === " ") && onRowClick(s.name, s.kind === "income" ? "income" : "expense")
                : undefined
            }
            className={`grid grid-cols-[minmax(6.5rem,11rem)_1fr_auto] items-center gap-2.5 ${s.kind !== "expense" ? "font-semibold" : ""} ${
              onRowClick && s.kind !== "total" ? "cursor-pointer rounded-md -mx-1.5 px-1.5 hover:bg-surface-hover" : ""
            }`}
            title={`${s.name}: ${formatUsd(amount)}${share}`}
          >
            <span className={`text-2nd truncate ${s.kind === "expense" ? "text-ink-secondary" : "text-ink"}`}>{s.name}</span>
            <div className="relative h-3.5">
              {min < 0 && <span className="absolute inset-y-[-3px] w-px bg-[var(--line-strong)]" style={{ left: `${pct(0)}%` }} />}
              <span
                className="absolute inset-y-0 rounded-[3px] grow-x"
                style={{
                  left: `${pct(lo)}%`,
                  width: `max(2px, ${pct(hi) - pct(lo)}%)`,
                  background: s.color,
                  opacity: s.kind === "expense" ? 0.88 : 1,
                  animationDelay: `${i * 50}ms`,
                }}
              />
            </div>
            <span
              className={`text-2nd tabular-nums text-right min-w-[4.5rem] ${
                s.kind === "total" ? (deficit ? "text-critical" : "text-accent") : s.kind === "income" ? "text-good" : "text-ink-secondary"
              }`}
            >
              {sign}
              {formatUsd(amount)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
