"use client";

import { useState } from "react";
import { edgeAwareTranslateX } from "@/lib/tooltip-position";
import { useChartFontScale } from "@/lib/use-chart-font-scale";

export interface RatePoint {
  label: string;
  rate: number; // percent, e.g. 24 for 24%
}

const LEFT = 40;
const TOP = 14;
const PLOT_W = 580;
const PLOT_H = 160;
const BOTTOM_Y = TOP + PLOT_H;

export function SavingsRateChart({ points }: { points: RatePoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const { ref: wrapperRef, fontSize } = useChartFontScale(630, 11);
  const n = Math.max(points.length, 1);
  const step = n > 1 ? PLOT_W / (n - 1) : 0;

  const min = Math.min(0, ...points.map((p) => p.rate));
  const max = Math.max(10, ...points.map((p) => p.rate));
  const range = max - min || 1;
  const y = (rate: number) => BOTTOM_Y - ((rate - min) / range) * PLOT_H;
  const x = (i: number) => LEFT + i * step;

  // ~64px of real width per date label, whatever the card's width.
  const renderedWidth = 630 * (11 / fontSize);
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(renderedWidth / 64))));

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.rate)}`).join(" ");
  const areaPath = `${linePath} L${x(points.length - 1)},${BOTTOM_Y} L${x(0)},${BOTTOM_Y} Z`;
  const zeroY = y(0);

  return (
    <div ref={wrapperRef} className="relative mt-1.5">
      <svg viewBox="0 0 630 195" className="w-full block overflow-visible">
        <defs>
          <linearGradient id="rateGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>

        <line x1={LEFT} y1={zeroY} x2={LEFT + PLOT_W} y2={zeroY} stroke="var(--line-strong)" strokeWidth={1} />
        <text x={LEFT - 6} y={zeroY + 4} textAnchor="end" fontSize={fontSize} fill="var(--muted)">
          0%
        </text>
        <text x={LEFT - 6} y={TOP + 4} textAnchor="end" fontSize={fontSize} fill="var(--muted)">
          {Math.round(max)}%
        </text>
        {/* Only 0% and the max were ever labeled — a single very-negative
            point (a real, correct rolling-30-day rate) had nothing to
            anchor it visually and just looked like empty space below the
            axis. Label the actual minimum whenever it's negative. */}
        {min < 0 && BOTTOM_Y - zeroY > fontSize * 1.4 && (
          <text x={LEFT - 6} y={BOTTOM_Y + 4} textAnchor="end" fontSize={fontSize} fill="var(--muted)">
            {Math.round(min)}%
          </text>
        )}

        {points.length > 0 && (
          <>
            <path d={areaPath} fill="url(#rateGrad)" className="chart-fade-in" style={{ animationDelay: "500ms" }} />
            <path
              d={linePath}
              pathLength={1}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="draw-line"
            />
          </>
        )}

        <g className="chart-fade-in" style={{ animationDelay: "500ms" }}>
        {points.map((p, i) => (
          <g key={p.label}>
            {(i === points.length - 1 || hovered === i) && (
              <circle cx={x(i)} cy={y(p.rate)} r={3.5} fill="var(--accent)" />
            )}
            {i % labelEvery === 0 && (
              <text x={x(i)} y={BOTTOM_Y + fontSize + 8} textAnchor="middle" fontSize={fontSize} fill="var(--muted)">
                {p.label}
              </text>
            )}
            <rect
              x={x(i) - step / 2}
              y={TOP}
              width={step || 20}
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
        </g>
      </svg>

      {hovered !== null && (
        <div
          className="absolute pointer-events-none bg-ink text-paper text-cap rounded-lg px-2.5 py-1.5 shadow-lg whitespace-nowrap z-10 font-mono tabular-nums"
          style={{
            left: `${(x(hovered) / 630) * 100}%`,
            top: `${(y(points[hovered].rate) / 195) * 100}%`,
            transform: `translate(${edgeAwareTranslateX(x(hovered) / 630)}, -130%)`,
          }}
        >
          <b>{points[hovered].label}</b> — {points[hovered].rate}%
        </div>
      )}
    </div>
  );
}
