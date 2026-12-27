// One way to show a dollar amount everywhere in the app. Hand-built
// template strings drifted into "$-891", "$1750.00" and "-$0.3k"; every
// amount should come through here instead.

export interface UsdOptions {
  /** Always two decimals ($1,750.00). Default: whole dollars. */
  cents?: boolean;
  /** Show "+" on positive values too. Negatives always get "-". */
  sign?: boolean;
  /** $12.3k / $1.2M at $10,000 and up — for tight chart labels only. */
  compact?: boolean;
}

export function formatUsd(value: number, { cents = false, sign = false, compact = false }: UsdOptions = {}): string {
  const rounded = cents ? Math.round(value * 100) / 100 : Math.round(value);
  const abs = Math.abs(rounded);
  const prefix = rounded < 0 ? "-" : sign && rounded > 0 ? "+" : "";

  if (compact && abs >= 10_000) {
    const [n, unit] = abs >= 1_000_000 ? [abs / 1_000_000, "M"] : [abs / 1_000, "k"];
    return `${prefix}$${n.toFixed(n >= 100 ? 0 : 1).replace(/\.0$/, "")}${unit}`;
  }

  const digits = cents ? 2 : 0;
  return `${prefix}$${abs.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
