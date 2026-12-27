import type { PricePoint } from "@/lib/ticker-range";

// Small shaded price line for a single ticker — same no-axes approach as
// account-sparkline.tsx, but plots real historical closes instead of a
// single-point balance snapshot. This is a PRICE series, not a position
// value series — we only know today's share count, not historical counts,
// so charting price alone (not price * shares) avoids implying a false
// history of what the position was worth on past dates.
export function TickerSparkline({ points }: { points: PricePoint[] }) {
  const W = 84;
  const H = 32;
  const PAD = 2;

  if (points.length === 0) {
    return <div className="w-[84px] h-8 flex items-center justify-center text-axis text-muted">No data</div>;
  }

  const values = points.map((p) => p.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const n = values.length;
  const step = n > 1 ? (W - PAD * 2) / (n - 1) : 0;

  const x = (i: number) => PAD + i * step;
  const y = (v: number) => H - PAD - ((v - min) / range) * (H - PAD * 2);

  const linePath = values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(v)}`).join(" ");
  const areaPath = n > 1 ? `${linePath} L${x(n - 1)},${H} L${x(0)},${H} Z` : "";

  const trendUp = n > 1 && values[n - 1] >= values[0];
  const color = n > 1 ? (trendUp ? "var(--good)" : "var(--critical)") : "var(--muted)";

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-[84px] h-8 block overflow-visible shrink-0">
      {n > 1 && <path d={areaPath} fill={color} fillOpacity={0.12} className="chart-fade-in" style={{ animationDelay: "350ms" }} />}
      <path
        d={linePath}
        pathLength={1}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="draw-line"
      />
      <circle cx={x(n - 1)} cy={y(values[n - 1])} r={2} fill={color} className="pop-in" style={{ animationDelay: "700ms" }} />
    </svg>
  );
}
