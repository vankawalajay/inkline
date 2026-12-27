"use client";

import { useState } from "react";
import { useChartFontScale, useIsMobile } from "@/lib/use-chart-font-scale";
import { edgeAwareTranslateX } from "@/lib/tooltip-position";

export interface PortfolioValuePoint {
  key: string;
  label: string;
  value: number;
}

const LEFT = 44;
const TOP = 14;
const PLOT_W = 576;
const PLOT_H_DESKTOP = 160;
const PLOT_H_MOBILE = 260;
const BOTTOM_MARGIN = 21; // room for the x-axis date labels below the plot

// Rounding the axis to a "nice" round number (old behavior) could put the
// top tick far above the actual data — e.g. $15k when every point sits
// between $10.1k and $10.3k, making real day-to-day movement look flat.
// Instead hug the actual min/max with a small padding margin, and pick
// label precision from the padded range itself (not the raw value), so a
// narrow window shows enough decimals to look "dynamic" instead of two
// identical-looking ticks.
function fmtAxisValue(value: number, tickRange: number): string {
  if (value >= 1000) {
    const decimals = tickRange < 1500 ? 2 : tickRange < 15000 ? 1 : 0;
    return `$${(value / 1000).toFixed(decimals)}k`;
  }
  return `$${value.toFixed(tickRange < 50 ? 2 : 0)}`;
}

export function PortfolioValueChart({ points, positive = true }: { points: PortfolioValuePoint[]; positive?: boolean }) {
  const [hovered, setHovered] = useState<number | null>(null);
  // A taller viewBox on mobile (not a stretched/distorted one — this changes
  // the actual coordinate system, so everything including axis text still
  // scales uniformly) so the chart reads as more than a thin sliver on a
  // narrow screen, without squishing the labels.
  const isMobile = useIsMobile();
  const PLOT_H = isMobile ? PLOT_H_MOBILE : PLOT_H_DESKTOP;
  const BOTTOM_Y = TOP + PLOT_H;
  const viewBoxHeight = BOTTOM_Y + BOTTOM_MARGIN;
  // Targets a fixed ~12px real size at any rendered width, rather than a
  // fixed viewBox-unit size that shrinks whenever the container narrows.
  const { ref: wrapperRef, fontSize: axisFontSize } = useChartFontScale(630, 12);
  const color = positive ? "var(--good)" : "var(--critical)";
  const n = Math.max(points.length, 1);
  const step = n > 1 ? PLOT_W / (n - 1) : 0;
  const minVal = points.length > 0 ? Math.min(...points.map((p) => p.value)) : 0;
  const maxVal = points.length > 0 ? Math.max(...points.map((p) => p.value)) : 100;
  const span = maxVal - minVal;
  // Same idea as the floor pad below: a fraction of the portfolio's own
  // size, not just the visible span, so there's always some headroom above
  // the line even in a quiet window.
  const topPad = Math.max(span * 0.15, maxVal * 0.1);
  const top = maxVal + topPad;
  // A small day-to-day wiggle in a much larger balance shouldn't fill the
  // whole chart height — pad the floor by whichever is bigger: the usual
  // span-based margin (so genuinely large swings still show in full) or a
  // fraction of the portfolio's own size (so quiet weeks don't look like a
  // near-zero plunge). Scales automatically with portfolio value.
  const floorPad = Math.max(span * 0.15, maxVal * 0.35);
  const floor = points.length > 1 ? Math.max(0, minVal - floorPad) : 0;
  const range = top - floor || 1;

  const x = (i: number) => LEFT + i * step;
  const y = (v: number) => BOTTOM_Y - ((v - floor) / range) * PLOT_H;

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.value)}`).join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L${x(points.length - 1)},${BOTTOM_Y} L${x(0)},${BOTTOM_Y} Z`
      : "";

  const labelEvery = Math.max(1, Math.ceil(points.length / (isMobile ? 5 : 8)));

  return (
    <div ref={wrapperRef} className="relative mt-1.5">
      <svg viewBox={`0 0 630 ${viewBoxHeight}`} className="w-full block overflow-visible">
        <line x1={LEFT} y1={BOTTOM_Y} x2={LEFT + PLOT_W} y2={BOTTOM_Y} stroke="var(--line-strong)" strokeWidth={1} />
        <text x={LEFT - 6} y={TOP + 4} textAnchor="end" fontSize={axisFontSize} fill="var(--muted)">
          {fmtAxisValue(top, range)}
        </text>
        <text x={LEFT - 6} y={BOTTOM_Y + 4} textAnchor="end" fontSize={axisFontSize} fill="var(--muted)">
          {fmtAxisValue(floor, range)}
        </text>

        {points.length > 0 && (
          <>
            <path d={areaPath} fill={color} fillOpacity={0.12} className="chart-fade-in" style={{ animationDelay: "500ms" }} />
            <path
              d={linePath}
              pathLength={1}
              fill="none"
              stroke={color}
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="draw-line"
            />
            <circle
              cx={x(points.length - 1)}
              cy={y(points[points.length - 1].value)}
              r={3}
              fill={color}
              className="pop-in"
              style={{ animationDelay: "900ms" }}
            />
          </>
        )}

        {points.map((p, i) => (
          <g key={p.key}>
            {i % labelEvery === 0 && (
              <text x={x(i)} y={BOTTOM_Y + axisFontSize + 8} textAnchor="middle" fontSize={axisFontSize} fill="var(--muted)">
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

        {hovered !== null && (
          <line x1={x(hovered)} y1={TOP} x2={x(hovered)} y2={BOTTOM_Y} stroke="var(--line-strong)" strokeWidth={1} strokeDasharray="2,2" />
        )}
      </svg>

      {hovered !== null && (
        <div
          className="absolute pointer-events-none bg-ink text-paper text-cap rounded-lg px-2.5 py-1.5 leading-relaxed shadow-lg whitespace-nowrap z-10 font-mono tabular-nums"
          style={{
            left: `${(x(hovered) / 630) * 100}%`,
            top: `${(y(points[hovered].value) / viewBoxHeight) * 100}%`,
            transform: `translate(${edgeAwareTranslateX(x(hovered) / 630)}, -130%)`,
          }}
        >
          <b className="font-sans">{points[hovered].label}</b>
          <br />
          ${points[hovered].value.toLocaleString(undefined, { maximumFractionDigits: 0 })}
        </div>
      )}

      {points.length <= 1 && (
        <p className="text-cap text-muted mt-1">
          Only one snapshot recorded so far — this fills in as syncs run on more days.
        </p>
      )}
    </div>
  );
}
