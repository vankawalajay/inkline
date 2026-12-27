export type PriceRange = "1D" | "1W" | "1M" | "3M" | "1Y" | "All";

export const PRICE_RANGES: PriceRange[] = ["1D", "1W", "1M", "3M", "1Y", "All"];

export interface PricePoint {
  date: string; // YYYY-MM-DD
  close: number;
}

const RANGE_DAYS: Record<PriceRange, number | null> = {
  "1D": 1,
  "1W": 7,
  "1M": 30,
  "3M": 90,
  "1Y": 365,
  All: null,
};

// Points are assumed sorted ascending by date. Falls back to the last two
// points when the window would otherwise leave fewer than 2 (e.g. "1D" on a
// symbol whose history only has sparse coverage) so a % change is still
// computable rather than degrading to "no data".
export function pointsInRange(points: PricePoint[], range: PriceRange): PricePoint[] {
  if (points.length === 0) return points;
  const days = RANGE_DAYS[range];
  if (days == null) return points;

  const cutoff = new Date(points[points.length - 1].date + "T00:00:00Z");
  cutoff.setUTCDate(cutoff.getUTCDate() - days);
  const cutoffStr = cutoff.toISOString().slice(0, 10);

  const filtered = points.filter((p) => p.date >= cutoffStr);
  return filtered.length >= 2 ? filtered : points.slice(-2);
}

export function pctChange(points: PricePoint[]): number | null {
  if (points.length < 2) return null;
  const start = points[0].close;
  const end = points[points.length - 1].close;
  if (start === 0) return null;
  return ((end - start) / start) * 100;
}
