import { formatUsd } from "@/lib/format";

// A tile-sized trend line: no axes, just the shape, full tile width. The
// per-point values ride along as the hover title and accessible label, so
// the numbers behind the shape are still one hover away.
export function MiniTrend({
  values,
  labels,
  color = "var(--ink-secondary)",
  format = (v) => formatUsd(v),
}: {
  values: number[];
  labels: string[];
  color?: string;
  format?: (v: number) => string;
}) {
  if (values.length < 2) return null;
  const W = 120;
  const H = 26;
  const PAD = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  // A flat series sits in the middle rather than on the floor.
  const range = max - min || 1;
  const y = (v: number) => (max === min ? H / 2 : H - PAD - ((v - min) / range) * (H - PAD * 2));
  const x = (i: number) => (i / (values.length - 1)) * W;
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const summary = values.map((v, i) => `${labels[i]} ${format(v)}`).join(" · ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-[26px] block mt-1.5" role="img" aria-label={summary}>
      <title>{summary}</title>
      <path d={d} fill="none" stroke={color} strokeWidth={1.75} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.5} fill={color} />
    </svg>
  );
}
