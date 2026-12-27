"use client";

import { useState } from "react";
import { useChartFontScale } from "@/lib/use-chart-font-scale";
import { edgeAwareTranslateX } from "@/lib/tooltip-position";

export interface CompositionPoint {
  key: string;
  label: string;
  cash: number;
  investments: number;
  debt: number; // positive magnitude
  splitwise: number;
}

const LEFT = 48;
const TOP = 14;
const PLOT_W = 572;
const PLOT_H = 200;

function fmtShort(v: number): string {
  return `${v < 0 ? "-" : ""}$${(Math.abs(v) / 1000).toFixed(0)}k`;
}

function bandPath(xs: number[], lowerYs: number[], upperYs: number[]): string {
  if (xs.length === 0) return "";
  const forward = upperYs.map((y, i) => `${i === 0 ? "M" : "L"}${xs[i]},${y}`).join(" ");
  const backward = lowerYs
    .slice()
    .reverse()
    .map((y, i) => `L${xs[xs.length - 1 - i]},${y}`)
    .join(" ");
  return `${forward} ${backward} Z`;
}

export function NetWorthCompositionChart({ points }: { points: CompositionPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  // Targets a fixed real pixel size at any rendered width, rather than a
  // fixed viewBox-unit size that shrinks whenever the container narrows —
  // see use-chart-font-scale.ts.
  const { ref: wrapperRef, fontSize: axisFontSize } = useChartFontScale(630, 12);
  const n = Math.max(points.length, 1);
  const step = n > 1 ? PLOT_W / (n - 1) : 0;
  const x = (i: number) => LEFT + i * step;

  const assets = points.map((p) => p.cash + p.investments);
  const netWorths = points.map((p) => p.cash + p.investments - p.debt + p.splitwise);
  const maxAsset = Math.max(1, ...assets, ...netWorths, 0);
  const maxDebt = Math.max(1, ...points.map((p) => p.debt), ...netWorths.map((v) => -v), 0);
  const top = maxAsset * 1.1;
  const bottom = -maxDebt * 1.1;
  const range = top - bottom || 1;
  const y = (v: number) => TOP + ((top - v) / range) * PLOT_H;
  const zeroY = y(0);

  const cashTops = points.map((p) => p.cash);
  const investTops = points.map((p) => p.cash + p.investments);
  const debtBottoms = points.map((p) => -p.debt);
  const xs = points.map((_, i) => x(i));
  const zeroYs = points.map(() => zeroY);

  const cashPath = bandPath(xs, zeroYs, cashTops.map(y));
  const investPath = bandPath(xs, cashTops.map(y), investTops.map(y));
  const debtPath = bandPath(xs, debtBottoms.map(y), zeroYs);
  const netWorthPath = points.map((_, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(netWorths[i])}`).join(" ");

  // ~72px of real width per date label, whatever the card's width.
  const renderedWidth = 630 * (12 / axisFontSize);
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(renderedWidth / 72))));
  const realDebt = points.some((p) => p.debt > 0) || netWorths.some((v) => v < 0);
  const showBottomLabel = realDebt && y(bottom) - zeroY > axisFontSize * 1.4;

  return (
    <div ref={wrapperRef} className="relative mt-1.5">
      <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 mb-2">
        <div className="flex items-center gap-1.5 text-cap text-ink-secondary">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: "var(--cat-3)" }} />
          Cash
        </div>
        <div className="flex items-center gap-1.5 text-cap text-ink-secondary">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: "var(--cat-1)" }} />
          Investments
        </div>
        <div className="flex items-center gap-1.5 text-cap text-ink-secondary">
          <span className="w-2.5 h-2.5 rounded-sm bg-critical" />
          Credit card debt
        </div>
        <div className="flex items-center gap-1.5 text-cap text-ink-secondary">
          <span className="w-4 h-[2px] rounded-sm bg-accent" />
          Net worth
        </div>
      </div>

      <svg viewBox="0 0 630 228" className="w-full block overflow-visible">
        <line x1={LEFT} y1={zeroY} x2={LEFT + PLOT_W} y2={zeroY} stroke="var(--line-strong)" strokeWidth={1} />
        <text x={LEFT - 6} y={y(top) + 4} textAnchor="end" fontSize={axisFontSize} fill="var(--muted)">
          {fmtShort(top)}
        </text>
        <text x={LEFT - 6} y={zeroY + 4} textAnchor="end" fontSize={axisFontSize} fill="var(--muted)">
          $0
        </text>
        {showBottomLabel && (
          <text x={LEFT - 6} y={y(bottom) + 4} textAnchor="end" fontSize={axisFontSize} fill="var(--muted)">
            {fmtShort(bottom)}
          </text>
        )}

        {points.length > 0 && (
          <>
            <path d={cashPath} fill="var(--cat-3)" fillOpacity={0.5} className="chart-fade-in" style={{ animationDelay: "500ms" }} />
            <path d={investPath} fill="var(--cat-1)" fillOpacity={0.5} className="chart-fade-in" style={{ animationDelay: "560ms" }} />
            <path d={debtPath} fill="var(--critical)" fillOpacity={0.35} className="chart-fade-in" style={{ animationDelay: "620ms" }} />
            <path
              d={netWorthPath}
              pathLength={1}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="draw-line"
            />
            <circle
              cx={x(points.length - 1)}
              cy={y(netWorths[netWorths.length - 1])}
              r={3.5}
              fill="var(--accent)"
              className="pop-in"
              style={{ animationDelay: "900ms" }}
            />
          </>
        )}

        {points.map((p, i) => (
          <g key={p.key}>
            {i % labelEvery === 0 && (
              <text x={x(i)} y={TOP + PLOT_H + axisFontSize + 8} textAnchor="middle" fontSize={axisFontSize} fill="var(--muted)">
                {p.label}
              </text>
            )}
            <rect
              x={x(i) - step / 2}
              y={TOP}
              width={step || PLOT_W}
              height={PLOT_H}
              fill="transparent"
              className="cursor-crosshair"
              tabIndex={0}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(i)}
              onBlur={() => setHovered(null)}
            />
          </g>
        ))}
      </svg>

      {hovered !== null && (
        <div
          className="absolute pointer-events-none bg-ink text-paper text-cap rounded-lg px-2.5 py-1.5 leading-relaxed shadow-lg whitespace-nowrap z-10 font-mono tabular-nums"
          style={{
            left: `${(x(hovered) / 630) * 100}%`,
            top: `${(TOP / 228) * 100}%`,
            transform: `translate(${edgeAwareTranslateX(x(hovered) / 630)}, -100%)`,
          }}
        >
          <b className="font-sans">{points[hovered].label}</b>
          <div>Cash: ${points[hovered].cash.toLocaleString()}</div>
          <div>Investments: ${points[hovered].investments.toLocaleString()}</div>
          <div>Debt: ${points[hovered].debt.toLocaleString()}</div>
          <div>
            IOUs: {points[hovered].splitwise >= 0 ? "+" : "-"}${Math.abs(points[hovered].splitwise).toLocaleString()}
          </div>
          <div className="font-sans font-semibold">Net worth: ${netWorths[hovered].toLocaleString()}</div>
        </div>
      )}
    </div>
  );
}
