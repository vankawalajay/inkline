"use client";

import { useState, type ReactNode } from "react";
import { edgeAwareTranslateX } from "@/lib/tooltip-position";
import { useChartFontScale } from "@/lib/use-chart-font-scale";
import { formatUsd } from "@/lib/format";

export interface MonthFlow {
  label: string;
  /** "YYYY-MM", so a click can list the month's transactions. */
  monthKey?: string;
  /** Calendar year, for the tooltip heading. */
  year?: number;
  income: number;
  expense: number;
  /**
   * Real, unspread spending when `expense` is the budget's spread figure.
   * The bar stays on `expense` (it judges the budget); Saved uses this.
   */
  realExpense?: number;
  /** Spread payments really paid this month, to name a dip in Saved. */
  spreadPaid?: { name: string; paid: number; counted: number }[];
  /**
   * The budget this month had at the time; null when it had none (before
   * any budget was set). Left out, the month uses `budgetExpense`.
   */
  budget?: number | null;
  isPartial?: boolean;
}

/** What the two bars and their difference are called — "Income / Expenses / Saved" by default. */
export interface FlowSeriesLabels {
  in: string;
  out: string;
  net: string;
}

const DEFAULT_LABELS: FlowSeriesLabels = { in: "Income", out: "Expenses", net: "Saved" };

interface CashFlowChartProps {
  months: MonthFlow[];
  /** Full-month income projection, shown only on the partial (current) month's income bar — actual-so-far is naturally short of it until the month closes. */
  expectedIncome?: number;
  /** Today's total monthly budget (from the Budget tab) — used for any month without its own `budget`. */
  budgetExpense?: number;
  labels?: FlowSeriesLabels;
  /** Extra tooltip lines for month i (e.g. the other view's figures). */
  tooltipExtra?: (i: number) => { label: string; value: string }[];
  /** Highlighted column, e.g. the period the rest of the page is showing. */
  selectedIndex?: number;
  /** Makes each column clickable. */
  onSelect?: (i: number) => void;
  /**
   * Makes each bar clickable on its own (e.g. to list its transactions):
   * the column's left half is the "in" bar, the right half the "out" bar.
   */
  onBarClick?: (i: number, side: "in" | "out") => void;
  /** Unit after the average line's figure: "/mo" unless the bars aren't months. */
  avgSuffix?: string;
  /**
   * "strip": no floating tooltip, no inline avg figure and no footnote — the
   * parent shows the hovered month's figures and the legend itself, under
   * the chart. Default "tooltip" keeps everything inside the chart.
   */
  detail?: "tooltip" | "strip";
  /** Column under the pointer or keyboard focus, null when it leaves. */
  onHover?: (i: number | null) => void;
  /** Column drawn as active when nothing is hovered (strip mode). */
  activeIndex?: number;
}

const LEFT = 44;
const TOP = 16;
const PLOT_W = 580;
const PLOT_H = 210;
const BOTTOM_Y = TOP + PLOT_H;
const BAR_W = 16;
const GAP = 4;

function niceMax(value: number): number {
  if (value <= 0) return 1000;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  const steps = [1, 1.5, 2, 2.5, 5, 7.5, 10];
  for (const s of steps) {
    if (value <= s * magnitude) return s * magnitude;
  }
  return 10 * magnitude;
}

// One bar plus its optional "target" (expected income / budget): the solid
// fill is always the real actual value. When the target is taller, a light
// hatched cap shows how much further the bar is expected to grow — when the
// target is shorter (over budget), the solid bar already reads as "over,"
// and the dashed cap line alone marks exactly where the target was.
function TargetBar({
  x,
  width = BAR_W,
  actual,
  target,
  maxVal,
  color,
  opacity,
  animationDelay,
}: {
  x: number;
  width?: number;
  actual: number;
  target: number | undefined;
  maxVal: number;
  color: string;
  opacity: number;
  animationDelay: string;
}) {
  const actualH = (actual / maxVal) * PLOT_H;
  const targetH = target != null ? (target / maxVal) * PLOT_H : null;
  const extends_ = targetH != null && targetH > actualH;
  // The dashed target line reads as a marker/callout, not part of the bar
  // itself — it should land only once the bar under it has actually
  // finished growing (grow-y's own duration, from globals.css), not
  // simultaneously with it.
  const lineDelay = `${(parseInt(animationDelay, 10) || 0) + 550}ms`;

  return (
    <>
      {extends_ && (
        <rect
          x={x}
          y={BOTTOM_Y - targetH!}
          width={width}
          height={targetH! - actualH}
          rx={2}
          fill={color}
          opacity={0.22}
          stroke={color}
          strokeWidth={1}
          strokeDasharray="2 2"
          className="grow-y"
          style={{ animationDelay }}
        />
      )}
      <rect x={x} y={BOTTOM_Y - actualH} width={width} height={actualH} rx={2} fill={color} opacity={opacity} className="grow-y" style={{ animationDelay }} />
      {targetH != null && (
        <line
          x1={x}
          y1={BOTTOM_Y - targetH}
          x2={x + width}
          y2={BOTTOM_Y - targetH}
          stroke="var(--ink)"
          strokeWidth={1.25}
          strokeDasharray="2.5 2"
          opacity={0.6}
          className="chart-fade-in"
          style={{ animationDelay: lineDelay }}
        />
      )}
    </>
  );
}

function usd(v: number): string {
  return formatUsd(v);
}

export function CashFlowChart({
  months,
  expectedIncome,
  budgetExpense,
  labels = DEFAULT_LABELS,
  tooltipExtra,
  selectedIndex,
  onSelect,
  onBarClick,
  avgSuffix = "/mo",
  detail = "tooltip",
  onHover,
  activeIndex,
}: CashFlowChartProps) {
  const [hovered, setHoveredState] = useState<number | null>(null);
  const setHovered = (i: number | null) => {
    setHoveredState(i);
    onHover?.(i);
  };
  const strip = detail === "strip";
  const { ref: wrapperRef, fontSize } = useChartFontScale(640, 11);
  const n = months.length || 1;
  const groupW = PLOT_W / n;
  // Bars keep their 16px width until the columns get narrow (a month of
  // days), then shrink to fit with a smaller gap.
  const gap = Math.min(GAP, groupW * 0.08);
  const barW = Math.min(BAR_W, (groupW * 0.8 - gap) / 2);
  const offset = (groupW - (barW * 2 + gap)) / 2;
  // Label every column up to 8, every other up to 16, then about 7 labels
  // in all — always including the newest; the tooltip names the rest.
  const step = n > 12 ? Math.round(720 / n) : 60;
  const labelStep = n <= 8 ? 1 : n <= 16 ? 2 : Math.ceil(n / 7);
  const maxVal = niceMax(
    Math.max(1, expectedIncome ?? 0, budgetExpense ?? 0, ...months.map((m) => Math.max(m.income, m.expense, m.budget ?? 0))),
  );

  const gridSteps = [0, 0.5, 1];
  const hoveredBudget =
    hovered === null ? undefined : months[hovered].budget === undefined ? budgetExpense : (months[hovered].budget ?? undefined);

  // Average monthly spend — a reference line, not a data series, so it's
  // excluded from complete months only (a still-in-progress current month
  // would otherwise drag the average down every time this renders).
  const completeMonths = months.filter((m) => !m.isPartial);
  const avgSource = completeMonths.length > 0 ? completeMonths : months;
  const avgExpense = avgSource.reduce((s, m) => s + m.expense, 0) / avgSource.length;
  const avgY = BOTTOM_Y - (avgExpense / maxVal) * PLOT_H;
  // Room for the partial month's second "so far" line under its label.
  const vbH = months.some((m) => m.isPartial) ? Math.max(260, BOTTOM_Y + fontSize * 2 + 14) : 260;

  return (
    <div ref={wrapperRef} className="relative mt-1.5">
      <svg viewBox={`0 0 640 ${vbH}`} className="w-full block overflow-visible">
        {gridSteps.map((frac) => {
          const y = BOTTOM_Y - frac * PLOT_H;
          return (
            <g key={frac}>
              <line
                x1={LEFT}
                y1={y}
                x2={624}
                y2={y}
                stroke={frac === 0 ? "var(--line-strong)" : "var(--line)"}
                strokeWidth={1}
              />
              <text x={LEFT - 6} y={y + 4} textAnchor="end" fontSize={fontSize} fill="var(--muted)">
                {maxVal * frac >= 1000 ? `$${Math.round((maxVal * frac) / 100) / 10}k` : formatUsd(maxVal * frac)}
              </text>
            </g>
          );
        })}

        {months.map((m, i) => {
          const groupX0 = LEFT + i * groupW;
          const incX = groupX0 + offset;
          const expX = incX + barW + gap;
          const isHovered = hovered === i || (strip && hovered === null && activeIndex === i);

          const showLabel = (n - 1 - i) % labelStep === 0;

          return (
            <g key={m.label}>
              {(selectedIndex === i || (strip && isHovered)) && (
                <rect x={groupX0 + 2} y={TOP} width={groupW - 4} height={PLOT_H} rx={4} fill="var(--accent-soft)" />
              )}
              <TargetBar
                x={incX}
                width={barW}
                actual={m.income}
                target={m.isPartial ? expectedIncome : undefined}
                maxVal={maxVal}
                color="var(--cat-1)"
                opacity={isHovered ? 1 : 0.92}
                animationDelay={`${i * step}ms`}
              />
              <TargetBar
                x={expX}
                width={barW}
                actual={m.expense}
                target={m.budget === undefined ? budgetExpense : (m.budget ?? undefined)}
                maxVal={maxVal}
                color="var(--cat-2)"
                opacity={isHovered ? 1 : 0.92}
                animationDelay={`${i * step + step}ms`}
              />
              <text
                x={groupX0 + groupW / 2}
                y={BOTTOM_Y + fontSize + 7}
                textAnchor="middle"
                fontSize={fontSize}
                fill={selectedIndex === i ? "var(--ink)" : "var(--muted)"}
                fontWeight={selectedIndex === i ? 600 : undefined}
              >
                {showLabel ? m.label : ""}
              </text>
              {showLabel && m.isPartial && (
                <text
                  x={groupX0 + groupW / 2}
                  y={BOTTOM_Y + fontSize * 2 + 9}
                  textAnchor="middle"
                  fontSize={fontSize * 0.9}
                  fill="var(--muted)"
                  fontStyle="italic"
                >
                  so far
                </text>
              )}
              {(onBarClick ? (["in", "out"] as const) : ([null] as const)).map((side) => {
                const act = () => {
                  onSelect?.(i);
                  if (side) onBarClick?.(i, side);
                };
                const clickable = onSelect || side;
                return (
                  <rect
                    key={side ?? "col"}
                    x={side === "out" ? groupX0 + groupW / 2 : groupX0}
                    y={TOP}
                    width={side ? groupW / 2 : groupW}
                    height={PLOT_H}
                    fill="transparent"
                    className={clickable ? "cursor-pointer" : "cursor-crosshair"}
                    tabIndex={0}
                    aria-label={side ? `${m.label} ${side === "in" ? labels.in : labels.out}` : m.label}
                    onClick={clickable ? act : undefined}
                    onKeyDown={clickable ? (ev) => (ev.key === "Enter" || ev.key === " ") && act() : undefined}
                    onMouseEnter={() => setHovered(i)}
                    onMouseLeave={() => setHovered(null)}
                    onFocus={() => setHovered(i)}
                    onBlur={() => setHovered(null)}
                  />
                );
              })}
            </g>
          );
        })}

        <line
          x1={LEFT}
          y1={avgY}
          x2={624}
          y2={avgY}
          stroke="var(--ink-secondary)"
          strokeWidth={1.25}
          strokeDasharray="4 3"
          opacity={0.85}
          pointerEvents="none"
        />
        {!strip && (
          <text x={620} y={avgY - 5} textAnchor="end" fontSize={fontSize} fill="var(--ink-secondary)" pointerEvents="none">
            avg ${Math.round(avgExpense).toLocaleString()}
            {avgSuffix}
          </text>
        )}
      </svg>

      {!strip && (expectedIncome != null || budgetExpense != null) && (
        <div className="flex items-center gap-1.5 text-cap text-muted mt-1">
          <span className="inline-block w-3 border-t border-dashed border-[var(--ink)] opacity-60" />
          expected income (this month) / budget (as it was that month)
        </div>
      )}

      {!strip && hovered !== null && (
        <div
          className="absolute pointer-events-none bg-ink text-paper text-cap rounded-lg px-2.5 py-1.5 leading-relaxed shadow-lg whitespace-nowrap z-10"
          style={{
            left: `${((LEFT + (hovered + 0.5) * groupW) / 640) * 100}%`,
            top: `${(Math.min(
              BOTTOM_Y - (months[hovered].income / maxVal) * PLOT_H,
              BOTTOM_Y - (months[hovered].expense / maxVal) * PLOT_H,
            ) / vbH) * 100}%`,
            transform: `translate(${edgeAwareTranslateX((LEFT + (hovered + 0.5) * groupW) / 640)}, -110%)`,
          }}
        >
          <b>
            {months[hovered].label}
            {months[hovered].year != null ? ` ${months[hovered].year}` : ""}
          </b>
          {(() => {
            // Short label/value rows. When spreading changes the month,
            // "Spent" is the real figure and "Counted" is the bar.
            const m = months[hovered];
            const real = m.realExpense ?? m.expense;
            const differs = m.realExpense != null && Math.abs(m.realExpense - m.expense) >= 1;
            const saved = m.income - real;
            const rows: { label: string; value: ReactNode }[] = [
              { label: labels.in, value: usd(m.income) },
              ...(m.isPartial && expectedIncome != null ? [{ label: "Expected", value: formatUsd(expectedIncome) }] : []),
              { label: differs ? "Spent" : labels.out, value: usd(real) },
              ...(differs ? [{ label: "Counted", value: usd(m.expense) }] : []),
              ...(hoveredBudget != null
                ? [
                    {
                      label: "Budget",
                      value: (
                        <>
                          ${Math.round(hoveredBudget).toLocaleString()}
                          {m.expense > hoveredBudget && (
                            <span className="text-critical font-normal"> · ${Math.round(m.expense - hoveredBudget).toLocaleString()} over</span>
                          )}
                        </>
                      ),
                    },
                  ]
                : []),
              { label: labels.net, value: `${usd(saved)} · ${Math.round((saved / (m.income || 1)) * 100)}%` },
              ...(m.spreadPaid ?? []).map((p) => ({ label: p.name, value: `${usd(p.paid)} → ${usd(p.counted)}/mo` })),
              ...(tooltipExtra?.(hovered) ?? []).map((l) => ({ label: l.label, value: l.value })),
            ];
            return (
              <div className="grid grid-cols-[auto_auto] gap-x-3 mt-0.5">
                {rows.map((r) => (
                  <div key={r.label} className="contents">
                    <span className="text-paper/70">{r.label}</span>
                    <b className="text-right tabular-nums">{r.value}</b>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
