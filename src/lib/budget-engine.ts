// Pure functions only — no Supabase calls, same convention as bucketing.ts
// and recurring-charges.ts. Every function here takes already-fetched
// numbers/arrays and returns a result; the Budget page is responsible for
// turning raw transactions into the monthly-total arrays these expect
// (oldest-to-newest, one entry per complete calendar month — never include
// the current in-progress month, same convention Overview/Insights already
// use for "last completed month" figures).
//
// This is a multi-signal statistical engine, not a trained model — see the
// reasoning in the Budget-tab plan doc. Every formula here is explainable:
// a user can see *why* a number came out the way it did, which a trained
// model wouldn't give for free.

export type Confidence = "low" | "high";
export type Trend = "up" | "down" | "flat";

const MIN_MONTHS_FOR_CONFIDENCE = 3;

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/** Sample standard deviation (n-1 denominator) — estimating from a sample of months, not the whole population. */
function sampleStdev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const variance = values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/** Recent months weighted more than older ones — alpha=0.4 is a moderate recency lean, not so jumpy that one odd month dominates. */
function ewma(values: number[], alpha = 0.4): number {
  if (values.length === 0) return 0;
  let result = values[0];
  for (let i = 1; i < values.length; i++) {
    result = alpha * values[i] + (1 - alpha) * result;
  }
  return result;
}

/** Least-squares linear regression against the index (0, 1, 2, ...) as x. r2 close to 1 means the trend is a reliable line, not noise. */
export function linearRegression(values: number[]): { slope: number; intercept: number; r2: number } {
  const n = values.length;
  if (n < 2) return { slope: 0, intercept: values[0] ?? 0, r2: 0 };

  const xs = values.map((_, i) => i);
  const xMean = mean(xs);
  const yMean = mean(values);

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - xMean) * (values[i] - yMean);
    den += (xs[i] - xMean) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = yMean - slope * xMean;

  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const predicted = slope * xs[i] + intercept;
    ssRes += (values[i] - predicted) ** 2;
    ssTot += (values[i] - yMean) ** 2;
  }
  const r2 = ssTot === 0 ? 0 : 1 - ssRes / ssTot;

  return { slope, intercept, r2 };
}

/**
 * Trailing-3-complete-months average, annualized — the same 3-month-
 * trailing convention already used across this app (emergency buffer,
 * category-trend baselines). `confidence` drops to "low" under 3 months of
 * history so the UI can show "still learning your income" instead of a
 * false-confident number off one or two data points.
 */
export function annualizedIncome(monthlyIncomeTotals: number[]): { yearly: number; monthly: number; confidence: Confidence } {
  if (monthlyIncomeTotals.length === 0) return { yearly: 0, monthly: 0, confidence: "low" };
  const recent = monthlyIncomeTotals.slice(-3);
  const monthly = mean(recent);
  return {
    yearly: Math.round(monthly * 12),
    monthly: Math.round(monthly),
    confidence: monthlyIncomeTotals.length >= MIN_MONTHS_FOR_CONFIDENCE ? "high" : "low",
  };
}

/**
 * Suggested monthly budget for one discretionary category, from its
 * trailing (up to 6) monthly totals. A flat average puts you "over budget"
 * about half the time by construction — this starts from an EWMA baseline
 * plus a volatility margin, and only tightens the target when the trend is
 * both upward AND reliable (r2 above a floor, not just two noisy points).
 */
export function suggestedBudget(monthlyTotals: number[]): { amount: number; trend: Trend; confidence: Confidence } {
  if (monthlyTotals.length === 0) return { amount: 0, trend: "flat", confidence: "low" };
  if (monthlyTotals.length === 1) return { amount: Math.round(monthlyTotals[0]), trend: "flat", confidence: "low" };

  const { slope, r2 } = linearRegression(monthlyTotals);
  const baseline = ewma(monthlyTotals);
  const stdev = sampleStdev(monthlyTotals);
  const relativeSlope = baseline > 0 ? slope / baseline : 0;
  const reliableTrend = r2 >= 0.3 && monthlyTotals.length >= MIN_MONTHS_FOR_CONFIDENCE;

  let amount: number;
  let trend: Trend;
  if (reliableTrend && relativeSlope > 0.05) {
    // Reliably trending up more than ~5%/month — nudge the target below the
    // recent baseline instead of just accommodating the climb.
    amount = baseline * 0.92;
    trend = "up";
  } else if (reliableTrend && relativeSlope < -0.05) {
    amount = baseline + 0.5 * stdev;
    trend = "down";
  } else {
    amount = baseline + 0.5 * stdev;
    trend = "flat";
  }

  return {
    amount: Math.max(0, Math.round(amount)),
    trend,
    confidence: monthlyTotals.length >= MIN_MONTHS_FOR_CONFIDENCE ? "high" : "low",
  };
}

/**
 * Blends three factors rather than returning one hardcoded number: the
 * actual trailing savings rate (what's really happening), a 20% baseline
 * anchor (the widely-cited guideline), and headroom implied by trimming
 * discretionary budgets down to their suggested amounts. Weighted 50/30/20
 * toward "what you're actually doing" so the recommendation stays anchored
 * to reality instead of just repeating the guideline back.
 */
export function recommendedSavingsRate(actualRatePct: number, discretionaryHeadroomPct: number): number {
  const baseline = 20;
  const blended = actualRatePct * 0.5 + baseline * 0.3 + (actualRatePct + discretionaryHeadroomPct) * 0.2;
  return Math.min(60, Math.max(0, Math.round(blended)));
}

/**
 * What share of new savings should go to investing, scaled continuously by
 * how funded the emergency buffer already is (reuses the existing
 * emergency_buffer goal's suggested_value, see goals/page.tsx) — 20% while
 * the buffer is empty (prioritize cash safety first), rising to 85% once
 * it's fully funded, instead of a blunt if-buffer-met-then-else.
 */
export function recommendedInvestPct(currentLiquid: number, emergencyBufferTarget: number): number {
  if (emergencyBufferTarget <= 0) return 70; // no buffer target on record yet — assume moderate-high default
  const adequacy = Math.min(1, Math.max(0, currentLiquid / emergencyBufferTarget));
  return Math.round(20 + adequacy * 65);
}

/**
 * Standard monthly-compounding future value: principal growing at `rate`
 * plus a level monthly contribution annuity, both compounded monthly.
 */
export function projectWealth(principal: number, monthlyContribution: number, years: number, annualRatePct: number): number {
  const monthlyRate = annualRatePct / 100 / 12;
  const months = years * 12;
  if (monthlyRate === 0) return principal + monthlyContribution * months;

  const growthFactor = Math.pow(1 + monthlyRate, months);
  const fromPrincipal = principal * growthFactor;
  const fromContributions = monthlyContribution * ((growthFactor - 1) / monthlyRate);
  return fromPrincipal + fromContributions;
}

/**
 * Total net worth projection, not just the invested slice: the invested
 * portion compounds at `annualRatePct` (via projectWealth), while savings
 * that aren't being invested just accumulate linearly in cash/other
 * accounts (no return assumed there — kept conservative rather than
 * double-counting market growth on money that isn't actually invested).
 */
export function projectNetWorth(
  investedPrincipal: number,
  otherPrincipal: number,
  monthlyInvestment: number,
  monthlyOtherSavings: number,
  years: number,
  annualRatePct: number,
): number {
  return projectWealth(investedPrincipal, monthlyInvestment, years, annualRatePct) + otherPrincipal + Math.max(0, monthlyOtherSavings) * years * 12;
}

/** Simulates month by month (same growth assumptions as projectNetWorth) until `target` is crossed. Null past 50 years out means "not on a visible timeline at this pace." */
export function monthsToNetWorthTarget(
  target: number,
  investedPrincipal: number,
  otherPrincipal: number,
  monthlyInvestment: number,
  monthlyOtherSavings: number,
  annualRatePct: number,
): number | null {
  const monthlyRate = annualRatePct / 100 / 12;
  const monthlyOther = Math.max(0, monthlyOtherSavings);
  let invested = investedPrincipal;
  let other = otherPrincipal;
  if (invested + other >= target) return 0;
  for (let m = 1; m <= 600; m++) {
    invested = invested * (1 + monthlyRate) + monthlyInvestment;
    other += monthlyOther;
    if (invested + other >= target) return m;
  }
  return null;
}

export type PaceTone = "good" | "warning" | "critical";

export interface BudgetPace {
  tone: PaceTone;
  /** (share of budget spent) / (share of month elapsed) — 1.0 means spending exactly evenly across the month; >1 means running hotter than that. */
  ratio: number;
}

/**
 * Whether this month's spend is on track to land at or under budget by the
 * time the month closes — a *predictive* read, not just "% spent so far."
 * Deliberately a ratio (spent-share ÷ elapsed-share) rather than the
 * additive-margin comparison this replaced (pctSpent > monthElapsedPct+20,
 * etc.): an additive margin is forgiving early in the month (both numbers
 * are small) and strict late in the month (both are large), which misses
 * exactly the case that matters most — spending heavily in the first few
 * days, while most of the month (and most of the *opportunity* to keep
 * spending) is still ahead. A ratio catches that immediately: a small
 * amount spent on day 1 barely moves it, but a large amount does, in
 * proportion to how early it happened — which is the whole point.
 */
export function budgetPace(actualSoFar: number, budgetTotal: number, daysElapsed: number, daysInMonth: number): BudgetPace {
  if (budgetTotal <= 0) return { tone: "good", ratio: 0 };
  const elapsedShare = Math.max(1, daysElapsed) / daysInMonth;
  const spentShare = actualSoFar / budgetTotal;
  const ratio = spentShare / elapsedShare;

  if (ratio <= 1.05) return { tone: "good", ratio };
  if (ratio <= 1.3) return { tone: "warning", ratio };
  return { tone: "critical", ratio };
}

const NET_WORTH_MILESTONES = [
  10_000, 25_000, 50_000, 75_000, 100_000, 150_000, 200_000, 250_000, 300_000, 400_000, 500_000, 750_000, 1_000_000, 1_500_000, 2_000_000,
  2_500_000, 3_000_000, 5_000_000, 10_000_000,
];

/** Nearest round-number net worth milestone still ahead — the motivational "what's next" marker. */
export function nextNetWorthMilestone(current: number): number | null {
  return NET_WORTH_MILESTONES.find((m) => m > current) ?? null;
}
