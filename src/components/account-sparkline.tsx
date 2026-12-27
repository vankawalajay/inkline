// Small shaded trend line for an investment account card — no axes, no
// hover, just a shape. Colored green/red by whether the account's value
// rose or fell over the visible window; flat (single point) renders as a
// dim neutral line since there's nothing to compare yet.
export function AccountSparkline({ values }: { values: number[] }) {
  const W = 120;
  const H = 32;
  const PAD = 2;

  if (values.length === 0) return null;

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
    <svg viewBox={`0 0 ${W} ${H}`} className="w-[120px] h-8 block overflow-visible">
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
