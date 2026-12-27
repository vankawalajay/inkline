// Shared split-share math for the manual expense-splitting feature — used
// both by the "mark an existing transaction as split" row editor and the
// "add a transaction someone else paid" form, so the three input modes and
// their validation exist in exactly one place.

export type SplitMode = "equal" | "percent" | "fixed";

export interface SplitModeInputs {
  people?: string; // equal mode
  percent?: string; // percent mode
  fixed?: string; // fixed mode
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Pure — returns null while the current input is incomplete/invalid, never
 * throws. Equal/percent both need a real total to divide, so they stay
 * gated on `totalAmount > 0`. Fixed doesn't — typing your exact share
 * directly works with or without a known total (this is what makes a
 * separate "I know my share" mode redundant: it's just Fixed with no
 * total entered, still recording nothing but the dollar amount that's
 * actually yours).
 */
export function computeSplitShare(totalAmount: number, mode: SplitMode, raw: SplitModeInputs): number | null {
  if (mode === "fixed") {
    const fixed = Number(raw.fixed);
    if (!Number.isFinite(fixed) || fixed <= 0) return null;
    if (totalAmount > 0 && fixed > totalAmount) return null; // only cap once a total is actually known
    return round2(fixed);
  }

  if (!(totalAmount > 0)) return null;

  if (mode === "equal") {
    const people = Number(raw.people);
    if (!Number.isFinite(people) || people < 1) return null;
    return round2(totalAmount / people);
  }

  const pct = Number(raw.percent);
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return null;
  return round2(totalAmount * (pct / 100));
}
