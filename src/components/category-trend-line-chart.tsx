"use client";

import { useState } from "react";
import { edgeAwareTranslateX } from "@/lib/tooltip-position";
import { useChartFontScale, useIsMobile } from "@/lib/use-chart-font-scale";

export interface CategorySeries {
  name: string;
  colorSlot: number;
  values: number[]; // same length/order as `labels`
}

const LEFT = 44;
const TOP = 14;
const PLOT_W = 570;
const PLOT_H_DESKTOP = 170;
const PLOT_H_MOBILE = 260;

function niceMax(value: number): number {
  if (value <= 0) return 100;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  const steps = [1, 1.5, 2, 2.5, 5, 7.5, 10];
  for (const s of steps) {
    if (value <= s * magnitude) return s * magnitude;
  }
  return 10 * magnitude;
}

export function CategoryTrendLineChart({ labels, series }: { labels: string[]; series: CategorySeries[] }) {
  // Most categories aren't spent on every day, and their totals differ by
  // an order of magnitude or more (Rent vs. Transportation) — a line chart
  // fights both problems at once: sparse daily amounts make every line
  // spike to zero and back, and a shared or even a normalized axis still
  // asks the reader to compare shapes across lines that constantly cross.
  // A heatmap sidesteps both: each category is its own row, colored by
  // ITS OWN quantiles (a $15 Transportation day and a $180 Groceries day
  // can both read as "a high day for that category"), and an empty day is
  // just a blank cell — the natural, unremarkable case for sparse data —
  // instead of a line diving to zero and back up.
  if (series.length > 1) {
    return <CategoryTrendHeatmap labels={labels} series={series} />;
  }
  return <CategoryTrendSingleChart labels={labels} series={series} />;
}

function CategoryTrendSingleChart({ labels, series }: { labels: string[]; series: CategorySeries[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const isMobile = useIsMobile();
  const { ref: wrapperRef, fontSize } = useChartFontScale(630, 10);
  const PLOT_H = isMobile ? PLOT_H_MOBILE : PLOT_H_DESKTOP;
  const BOTTOM_Y = TOP + PLOT_H;
  const n = Math.max(labels.length, 1);
  const step = n > 1 ? PLOT_W / (n - 1) : 0;
  const maxVal = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));

  const x = (i: number) => LEFT + i * step;
  const y = (v: number) => BOTTOM_Y - (v / maxVal) * PLOT_H;
  const labelEvery = Math.max(1, Math.ceil(labels.length / (isMobile ? 5 : 10)));

  return (
    <div ref={wrapperRef} className="relative mt-1.5">
      <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 mb-2">
        {series.map((s) => (
          <div key={s.name} className="flex items-center gap-1.5 text-cap text-ink-secondary">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: `var(--cat-${s.colorSlot})` }} />
            {s.name}
          </div>
        ))}
      </div>

      <svg viewBox={`0 0 630 ${BOTTOM_Y + 30}`} className="w-full block overflow-visible">
        <line x1={LEFT} y1={BOTTOM_Y} x2={LEFT + PLOT_W} y2={BOTTOM_Y} stroke="var(--line-strong)" strokeWidth={1} />
        <text x={LEFT - 6} y={TOP + 4} textAnchor="end" fontSize={fontSize} fill="var(--muted)">
          ${maxVal >= 1000 ? Math.round(maxVal / 1000) + "k" : Math.round(maxVal)}
        </text>
        <text x={LEFT - 6} y={BOTTOM_Y + 4} textAnchor="end" fontSize={fontSize} fill="var(--muted)">
          $0
        </text>

        {series.map((s, si) => (
          <path
            key={s.name}
            d={s.values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(v)}`).join(" ")}
            pathLength={1}
            fill="none"
            stroke={`var(--cat-${s.colorSlot})`}
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={hovered === null ? 0.92 : 1}
            className="draw-line"
            style={{ animationDelay: `${si * 90}ms` }}
          />
        ))}

        {labels.map((label, i) => (
          <g key={label + i}>
            {i % labelEvery === 0 && (
              <text x={x(i)} y={BOTTOM_Y + fontSize + 8} textAnchor="middle" fontSize={fontSize} fill="var(--muted)">
                {label}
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
          <>
            <line x1={x(hovered)} y1={TOP} x2={x(hovered)} y2={BOTTOM_Y} stroke="var(--line-strong)" strokeWidth={1} strokeDasharray="2,2" />
            {series.map((s) => (
              <circle key={s.name} cx={x(hovered)} cy={y(s.values[hovered])} r={2.75} fill={`var(--cat-${s.colorSlot})`} />
            ))}
          </>
        )}
      </svg>

      {hovered !== null && (
        <div
          className="absolute pointer-events-none bg-ink text-paper text-cap rounded-lg px-2.5 py-1.5 leading-relaxed shadow-lg whitespace-nowrap z-10 font-mono tabular-nums"
          style={{
            left: `${(x(hovered) / 630) * 100}%`,
            top: `${(TOP / (BOTTOM_Y + 30)) * 100}%`,
            transform: `translate(${edgeAwareTranslateX(x(hovered) / 630)}, -100%)`,
          }}
        >
          <b className="font-sans">{labels[hovered]}</b>
          {series.map((s) => (
            <div key={s.name}>
              {s.name}: ${s.values[hovered].toLocaleString()}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const HEAT_LEFT = 18;
const HEAT_W = 606;
const ROW_H_DESKTOP = 18;
const ROW_GAP_DESKTOP = 5;
const ROW_H_MOBILE = 28;
const ROW_GAP_MOBILE = 8;
const HEAT_TOP = 4;

function CategoryTrendHeatmap({ labels, series }: { labels: string[]; series: CategorySeries[] }) {
  const [hovered, setHovered] = useState<{ x: number; y: number; ri: number; ci: number } | null>(null);
  const isMobile = useIsMobile();
  const { ref: wrapperRef, fontSize } = useChartFontScale(630, 9.5);
  const ROW_H = isMobile ? ROW_H_MOBILE : ROW_H_DESKTOP;
  const ROW_GAP = isMobile ? ROW_GAP_MOBILE : ROW_GAP_DESKTOP;
  const n = Math.max(labels.length, 1);
  const cellW = HEAT_W / n;
  const cellX = (i: number) => HEAT_LEFT + i * cellW;
  const rowY = (ri: number) => HEAT_TOP + ri * (ROW_H + ROW_GAP);
  const labelEvery = Math.max(1, Math.ceil(labels.length / (isMobile ? 5 : 8)));
  const height = HEAT_TOP + series.length * (ROW_H + ROW_GAP) - ROW_GAP + 18;

  // Scaled relative to each row's OWN max day, not quantile bands — a
  // category like Rent or Family remittance that only has one or two
  // nonzero days degenerates under quantiles (with 1 distinct value, every
  // threshold collapses to that same value, which lands it in the LOWEST
  // tier instead of the highest). Relative-to-own-max always puts a row's
  // biggest day at full intensity regardless of how many nonzero days it has.
  const rowMax = series.map((s) => Math.max(1, ...s.values));
  const levelOfByRow = series.map((s, si) => (v: number) => (v <= 0 ? 0 : Math.max(1, Math.ceil((v / rowMax[si]) * 4))));
  const cellColor = (colorSlot: number, level: number) =>
    level === 0 ? "var(--line)" : `color-mix(in oklab, var(--cat-${colorSlot}) ${level * 22 + 12}%, var(--surface))`;

  return (
    <div ref={wrapperRef} className="relative mt-1.5">
      <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 mb-2.5">
        {series.map((s) => (
          <div key={s.name} className="flex items-center gap-1.5 text-cap text-ink-secondary">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: `var(--cat-${s.colorSlot})` }} />
            {s.name}
            <span className="text-muted tabular-nums">${Math.round(s.values.reduce((a, v) => a + v, 0)).toLocaleString()}</span>
          </div>
        ))}
      </div>

      <svg viewBox={`0 0 630 ${height}`} className="w-full block overflow-visible">
        {series.map((s, ri) => (
          <g key={s.name}>
            <circle cx={HEAT_LEFT / 2} cy={rowY(ri) + ROW_H / 2} r={3} fill={`var(--cat-${s.colorSlot})`} />
            {s.values.map((v, ci) => (
              <rect
                key={ci}
                x={cellX(ci)}
                y={rowY(ri)}
                width={Math.max(0, cellW - 1)}
                height={ROW_H}
                rx={2}
                fill={cellColor(s.colorSlot, levelOfByRow[ri](v))}
                className="cursor-pointer pop-in"
                style={{ animationDelay: `${Math.min(ci, 40) * 8}ms` }}
                tabIndex={0}
                onMouseEnter={(e) => {
                  const rect = (e.target as SVGRectElement).getBoundingClientRect();
                  const parent = (e.currentTarget as SVGRectElement).ownerSVGElement!.getBoundingClientRect();
                  setHovered({ x: rect.left - parent.left + cellW / 2, y: rect.top - parent.top, ri, ci });
                }}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered({ x: cellX(ci) + cellW / 2, y: rowY(ri), ri, ci })}
                onBlur={() => setHovered(null)}
              />
            ))}
          </g>
        ))}

        {labels.map((label, i) =>
          i % labelEvery === 0 ? (
            <text key={label + i} x={cellX(i)} y={height - 4} fontSize={fontSize} fill="var(--muted)">
              {label}
            </text>
          ) : null,
        )}
      </svg>

      {hovered && (
        <div
          className="absolute pointer-events-none bg-ink text-paper text-cap rounded-lg px-2.5 py-1.5 leading-relaxed shadow-lg whitespace-nowrap z-10 font-mono tabular-nums"
          style={{ left: hovered.x, top: hovered.y, transform: `translate(${edgeAwareTranslateX(hovered.x / 630)}, -125%)` }}
        >
          <b className="font-sans">{series[hovered.ri].name}</b>
          <br />
          {labels[hovered.ci]}: ${series[hovered.ri].values[hovered.ci].toLocaleString()}
        </div>
      )}
    </div>
  );
}
