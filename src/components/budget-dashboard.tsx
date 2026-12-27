"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { StatTile } from "@/components/ui/stat-tile";
import { projectWealth, projectNetWorth, monthsToNetWorthTarget, nextNetWorthMilestone, budgetPace } from "@/lib/budget-engine";
import { totalActualThisMonth, monthKeyLabel, type SpreadPaymentInMonth, type SpreadStillToCount, type SpreadSliceInMonth } from "@/lib/budget-totals";
import { SpreadStillToCountNote } from "@/components/spread-still-to-count";
import { setBudget, clearBudget, setSavingsTarget, setInvestTarget } from "@/app/(dashboard)/budget/actions";
import { formatUsd } from "@/lib/format";

// Midpoint of the 12–15% band used everywhere else in this panel — picked
// once here so the milestone/recommended-vs-actual insights (which need a
// single rate, not a range) stay consistent with the grids around them.
const RATE_MID = 13.5;

export interface DiscretionaryCategory {
  id: string;
  name: string;
  colorSlot: number;
  suggestedAmount: number;
  trend: "up" | "down" | "flat";
  confidence: "low" | "high";
  budget: number;
  hasCustomBudget: boolean;
  actualLastMonth: number;
  actualThisMonth: number;
  /** Other only: uncategorized spending counted in actualThisMonth until it's categorized. */
  uncategorizedThisMonth?: number;
  /** Rent/Utilities: shown for reference only, no budget input — a lease or a utility bill isn't something a slider changes. */
  locked: boolean;
  /** Gifting, Travel, sometimes Family remittance — genuinely lumpy month to month. Averaged over a longer window and displayed softer so one heavy month doesn't read as a crisis when the pool-level totals are already netting everything out. */
  isIrregular: boolean;
}

export interface ProjectionSnapshot {
  horizon_label: string;
  rate_pct: number;
  projected_value: number;
}

interface BudgetDashboardProps {
  income: { yearly: number; monthly: number; confidence: "low" | "high" };
  actualSavingsRate: number;
  recommendedSavingsPct: number;
  savingsTargetPct: number;
  actualMonthlyInvested: number;
  recommendedInvestPercent: number;
  /** Last explicitly saved monthly-investing $ target, if any — used to restore the invest slider's % on load instead of always falling back to the recommendation. */
  investTargetAmount: number | undefined;
  currentInvested: number;
  discretionary: DiscretionaryCategory[];
  fixedCosts: DiscretionaryCategory[];
  monthElapsedPct: number;
  daysElapsedInBudgetMonth: number;
  daysInBudgetMonth: number;
  netWorthNow: number;
  yearsToYearEnd: number;
  yearEndLabel: string;
  /** Real (partial, in-progress) this-month cash flow — unlike the trailing-average figures above, this one wants today's actual number. */
  actualSavedThisMonth: number;
  /** Real (unspread) income and spending so far this month — what actualSavedThisMonth is made of. */
  incomeSoFarThisMonth: number;
  realSpentThisMonth: number;
  /** Spread payments really paid this month, with the slice the budget counts. */
  spreadPaidThisMonth: SpreadPaymentInMonth[];
  /** Already-paid spread payments the budget will count in later months. */
  stillToCount: SpreadStillToCount | null;
  /** Slices of spread payments this month's budget carries — drawn as the ring's outer band. */
  spreadSlicesThisMonth: SpreadSliceInMonth[];
  /** Real savings (income − real spending) in this year's completed months — the active month is left out and estimated instead. */
  ytdActualSavings: number;
  /** Months of the year after the active one. */
  monthsRemainingInYear: number;
  /** "Jan–Nov": the completed months ytdActualSavings covers (null in January). */
  completedMonthsLabel: string | null;
  /** "Dec": the active month. */
  currentMonthShortLabel: string;
  /** Last month's net worth projection snapshot, one row per (horizon, rate) — same target rate as the sliders default to, but that month's real principal (net worth), so it's a snapshot of the plan as it stood then, not a live number. */
  previousProjections: ProjectionSnapshot[];
  /** This month's version of the same snapshot (same target rate, today's real principal) — diffed against previousProjections to show "vs last month," independent of whatever the funnel sliders currently show. */
  currentProjections: ProjectionSnapshot[];
}

function fmt(n: number): string {
  return formatUsd(n);
}

function fmtCents(n: number): string {
  return formatUsd(n, { cents: true });
}

function fmtDuration(months: number): string {
  if (months < 1) return "any day now";
  if (months < 24) return `~${Math.round(months)} mo`;
  return `~${(months / 12).toFixed(1)} yr`;
}

// Only a real direction earns a word; "Steady" on most rows was noise.
const TREND_COPY: Record<DiscretionaryCategory["trend"], { label: string; tone: string } | null> = {
  up: { label: "Rising ▲", tone: "text-critical" },
  down: { label: "Falling ▼", tone: "text-good" },
  flat: null,
};

type PaceStatus = { label: string; tone: "good" | "warning" | "critical" | "muted" };

// Where a category stands against where it would be by today if spent
// evenly through the month: over the whole budget, ahead of that line
// (>10% past it), on it, or under it.
function categoryPace(actual: number, budget: number, elapsedPct: number): PaceStatus | null {
  if (budget <= 0) return actual > 0 ? { label: `+${fmt(actual)} over`, tone: "critical" } : null;
  if (actual > budget) return { label: `+${fmt(actual - budget)} over`, tone: "critical" };
  const expected = (budget * elapsedPct) / 100;
  if (actual > expected * 1.1) return { label: "ahead of pace", tone: "warning" };
  if (actual >= expected * 0.9) return { label: "on pace", tone: "muted" };
  return { label: "under pace", tone: "good" };
}

const PACE_TEXT: Record<PaceStatus["tone"], string> = {
  good: "text-good",
  warning: "text-warning",
  critical: "text-critical",
  muted: "text-muted",
};

function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  suffix = "%",
  actual,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  suffix?: string;
  /** Where you really are, marked under the track. */
  actual?: number;
}) {
  const actualFrac = actual != null ? Math.max(0, Math.min(1, (actual - min) / (max - min || 1))) : null;
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-2nd text-ink-secondary">{label}</span>
        <span className="text-[14px] font-semibold tabular-nums">
          {Math.round(value)}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--accent)]"
      />
      {actualFrac != null && (
        // The thumb's centre runs from ~8px to (width − 8px); the mark follows the same span.
        <div className="relative h-5" aria-label={`Actual ${Math.round(actual!)}${suffix}`}>
          <span
            aria-hidden="true"
            className="absolute top-0 h-1.5 w-0.5 -translate-x-1/2 rounded-full bg-[var(--ink-secondary)]"
            style={{ left: `calc(8px + (100% - 16px) * ${actualFrac})` }}
          />
          <span
            className="absolute top-1.5 text-[12px] text-ink-secondary whitespace-nowrap tabular-nums"
            style={{
              left: `calc(8px + (100% - 16px) * ${actualFrac})`,
              transform: `translateX(${actualFrac < 0.15 ? "-8px" : actualFrac > 0.85 ? "calc(-100% + 8px)" : "-50%"})`,
            }}
          >
            actual {Math.round(Math.min(actual!, max))}
            {suffix}
            {actual! > max ? "+" : ""}
          </span>
        </div>
      )}
    </div>
  );
}

// Local text state so the field doesn't fight the user mid-keystroke — the
// $ amount is derived from the % state above it, and re-deriving on every
// keystroke would snap the cursor around. Commits back up (recomputing the
// %) on blur instead, and re-syncs from `amount` whenever the slider (or
// anything else) changes it out from under the field.
function DollarSyncField({ amount, onCommit }: { amount: number; onCommit: (amount: number) => void }) {
  const [text, setText] = useState(String(Math.round(amount)));

  const [syncedAmount, setSyncedAmount] = useState(amount);
  if (amount !== syncedAmount) {
    setSyncedAmount(amount);
    setText(String(Math.round(amount)));
  }

  return (
    <div className="flex items-center gap-1.5">
      <span className="text-2nd text-muted">$</span>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onCommit(Math.max(0, Number(text) || 0))}
        inputMode="decimal"
        className="w-20 rounded-lg border border-line bg-paper px-2 py-1 text-2nd tabular-nums"
      />
      <span className="text-cap text-muted">/mo</span>
    </div>
  );
}

// The budget figure itself is the control: tap it to type a new amount,
// Enter or tapping away saves, Escape cancels.
function InlineBudget({ category }: { category: DiscretionaryCategory }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(category.budget));
  const [busy, startTransition] = useTransition();

  function commit() {
    setEditing(false);
    const amount = parseFloat(value);
    if (Number.isNaN(amount) || amount < 0 || amount === category.budget) {
      setValue(String(category.budget));
      return;
    }
    startTransition(() => {
      setBudget(category.id, amount);
    });
  }

  if (category.locked) return <span className="font-semibold">{fmt(category.budget)}</span>;

  if (editing) {
    return (
      <span className="inline-flex items-center gap-0.5">
        <span className="text-muted">$</span>
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              setValue(String(category.budget));
              setEditing(false);
            }
          }}
          inputMode="decimal"
          aria-label={`${category.name} monthly budget`}
          className="w-20 rounded-lg border border-accent bg-paper px-1.5 py-0.5 text-2nd tabular-nums"
        />
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        setValue(String(category.budget));
        setEditing(true);
      }}
      disabled={busy}
      title="Change this budget"
      className="font-semibold underline decoration-dotted decoration-muted underline-offset-4 hover:text-accent hover:decoration-accent disabled:opacity-50"
    >
      {fmt(busy ? Number(value) || category.budget : category.budget)}
    </button>
  );
}

function CategoryBudgetRow({ category, elapsedPct }: { category: DiscretionaryCategory; elapsedPct?: number }) {
  const [busy, startTransition] = useTransition();
  const trendCopy = TREND_COPY[category.trend];
  const pctOfBudget = category.budget > 0 ? Math.min(150, (category.actualThisMonth / category.budget) * 100) : 0;
  const over = category.actualThisMonth > category.budget;
  // The "today" tick and pace word: discretionary, steady categories only.
  // Fixed costs land on a date, and irregular ones are judged over the year.
  const showPace = elapsedPct != null && !category.locked && !category.isIrregular && elapsedPct < 100;
  const pace = showPace ? categoryPace(category.actualThisMonth, category.budget, elapsedPct) : null;
  const barColor = over
    ? category.isIrregular
      ? "var(--warning-fill)"
      : "var(--critical)"
    : pace?.tone === "warning"
      ? "var(--warning-fill)"
      : "var(--good)";
  // "Use suggested" only when the suggestion is meaningfully different.
  const suggestionDiffers =
    category.budget > 0 ? Math.abs(category.suggestedAmount - category.budget) / category.budget > 0.1 : category.suggestedAmount > 0;

  function handleResetToSuggested() {
    startTransition(() => {
      clearBudget(category.id);
    });
  }

  return (
    <div className="py-3 border-t border-line first:border-t-0">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: `var(--cat-${category.colorSlot})` }} aria-hidden="true" />
          <span className="text-[14px] font-semibold truncate">{category.name}</span>
        </div>
        <div className="flex items-baseline gap-1.5 shrink-0 text-2nd tabular-nums">
          <span className={over && !category.isIrregular ? "text-critical font-semibold" : "text-ink-secondary"}>
            {fmt(category.actualThisMonth)}
          </span>
          <span className="text-muted text-[12px]">of</span>
          <InlineBudget category={category} />
          {pace && <span className={`text-2nd ${PACE_TEXT[pace.tone]}`}>· {pace.label}</span>}
        </div>
      </div>

      <div className="mt-2 relative">
        <div className="relative h-2 rounded-full bg-line overflow-hidden">
          <div className="absolute inset-y-0 left-0 rounded-full grow-x" style={{ width: `${pctOfBudget}%`, background: barColor }} />
        </div>
        {showPace && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full bg-[var(--ink)] opacity-70"
            style={{ left: `calc(${elapsedPct}% - 1px)` }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-cap text-muted">
        {category.isIrregular ? (
          <span>Irregular, 12-month average</span>
        ) : !category.locked && category.confidence === "low" ? (
          <span>Still learning this category</span>
        ) : (
          !category.locked && trendCopy && <span className={trendCopy.tone}>{trendCopy.label}</span>
        )}
        {category.actualLastMonth > 0 && <span>{fmt(category.actualLastMonth)} last month</span>}
        {suggestionDiffers && (
          <span>
            {category.locked ? "Typical" : "Suggested"} {fmt(category.suggestedAmount)}/mo
            {category.hasCustomBudget && !category.locked && (
              <>
                {" · "}
                <button onClick={handleResetToSuggested} disabled={busy} className="underline decoration-dotted hover:text-ink disabled:opacity-50">
                  Use
                </button>
              </>
            )}
          </span>
        )}
      </div>
      {category.uncategorizedThisMonth != null && (
        <p className="text-cap text-muted mt-1">
          Includes {fmt(category.uncategorizedThisMonth)} not yet categorized.{" "}
          <Link href="/transactions?category=uncategorized" className="underline decoration-dotted hover:text-ink">
            Categorize it
          </Link>
        </p>
      )}
      {category.isIrregular && over && (
        <p className="text-cap text-muted mt-1">Lumpy by nature: tracked against your overall pool, not flagged month to month.</p>
      )}
    </div>
  );
}

// "Ready to Assign," in spirit: income only really has two channels
// (savings, expenses), and everything editable on this tab — the savings
// slider, fixed costs, every category budget — draws from the same pool.
// Nothing here auto-rewrites a budget the user already saved; it just makes
// the mismatch impossible to miss, with a one-click fix only for the case
// that actually needs one (over-budgeted).
function BalanceBar({
  income,
  monthlySavings,
  fixedTotal,
  discretionaryTotal,
  onTrim,
  trimming,
}: {
  income: number;
  monthlySavings: number;
  fixedTotal: number;
  discretionaryTotal: number;
  onTrim: () => void;
  trimming: boolean;
}) {
  const availablePool = income - monthlySavings - fixedTotal;
  const remaining = availablePool - discretionaryTotal;
  const balanced = Math.abs(remaining) < 1;
  const over = remaining < -1;

  const toneClasses = balanced
    ? "bg-[var(--good-soft)] border-[var(--good)]"
    : over
      ? "bg-[var(--critical-soft)] border-[var(--critical)]"
      : "bg-[var(--warning-soft)] border-[var(--warning-fill)]";
  const toneText = balanced ? "text-good" : over ? "text-critical" : "text-warning";
  const statusLabel = balanced ? "Balanced" : over ? "Over-budgeted" : "Still assigning";

  return (
    <div className={`chart-fade-in rounded-2xl border px-4 py-3 flex items-center justify-between gap-3 flex-wrap ${toneClasses}`}>
      <div>
        <div className={`text-2nd font-semibold ${toneText}`}>{statusLabel}</div>
        <div className="text-[12px] text-ink-secondary mt-0.5">
          Savings {fmt(monthlySavings)} + Fixed {fmt(fixedTotal)} + Discretionary {fmt(discretionaryTotal)} of {fmt(income)} income
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className={`text-[15px] font-semibold tabular-nums ${toneText}`}>
          {balanced ? "$0 left to assign" : over ? `${fmt(Math.abs(remaining))} over` : `${fmt(remaining)} unassigned`}
        </span>
        {over && discretionaryTotal > 0 && (
          <Button size="sm" onClick={onTrim} disabled={trimming}>
            Trim categories to fit
          </Button>
        )}
      </div>
    </div>
  );
}

interface RingSegment {
  key: string;
  label: string;
  amount: number;
  start: number; // 0-100, share of the full circle
  end: number;
  color: string;
  /** Full gap width (degrees) at this segment's start/end edge — half is eaten from each side, so two segments sharing a boundary must agree on the value there. A boundary between siblings (same parent) gets a small gap; a boundary crossing from one ring-1 parent's territory into the other's gets a bigger one, so the grouping reads visually instead of every gap looking identical. */
  gapStart: number;
  gapEnd: number;
}

// Two-level sunburst: ring 1 is income's only two real channels (savings,
// expenses); ring 2 splits each of those into what they're actually made of.
// Everything here is live off the sliders — this isn't a snapshot, it's the
// same funnel the KPI cards below and the balance bar above are reading.
function arcDash(startPct: number, endPct: number, r: number, gapStartDeg: number, gapEndDeg: number): { dasharray: string; dashoffset: number } {
  const circumference = 2 * Math.PI * r;
  const startDeg = startPct * 3.6;
  const endDeg = endPct * 3.6;
  const insetStart = startDeg + gapStartDeg / 2;
  const insetEnd = Math.max(insetStart, endDeg - gapEndDeg / 2);
  const span = insetEnd - insetStart;
  const dashLen = (circumference * span) / 360;
  const gapLen = Math.max(0, circumference - dashLen);
  const dashoffset = (-circumference * insetStart) / 360;
  return { dasharray: `${dashLen} ${gapLen}`, dashoffset };
}

function RingArc({
  segment,
  r,
  strokeWidth,
  hovered,
  onHover,
  dimmed,
  animationDelay,
}: {
  segment: RingSegment;
  r: number;
  strokeWidth: number;
  hovered: boolean;
  onHover: (key: string | null) => void;
  /** Marks ring 2 as visually subordinate to ring 1 (thinner alone isn't quite enough) — lower baseline opacity that snaps to full on hover, same as the main ring. */
  dimmed?: boolean;
  animationDelay?: string;
}) {
  const { dasharray, dashoffset } = arcDash(segment.start, segment.end, r, segment.gapStart, segment.gapEnd);
  return (
    <>
      {/* No `transform="rotate(...)"` attribute here — that lives on the
          parent <g> instead. An SVG transform *attribute* and a CSS
          `transform` (which pop-scale animates) both resolve to the same
          property, and CSS wins whenever it has a value at all; once the
          animation finished (no `forwards`), the browser didn't reliably
          hand control back to the attribute, so the arc's rotation — and
          with it, all the dasharray/dashoffset math that assumes angle 0 is
          at the top — silently broke, making the whole ring vanish. */}
      <circle
        cx={100}
        cy={100}
        r={r}
        fill="none"
        stroke={segment.color}
        strokeWidth={hovered ? strokeWidth + 3 : strokeWidth}
        strokeDasharray={dasharray}
        strokeDashoffset={dashoffset}
        opacity={hovered ? 1 : dimmed ? 0.72 : 0.94}
        className="pop-scale"
        style={{ transition: "stroke-width 0.15s ease, opacity 0.15s ease", animationDelay }}
      />
      <circle
        cx={100}
        cy={100}
        r={r}
        fill="none"
        stroke={segment.color}
        strokeWidth={strokeWidth + 14}
        strokeOpacity={0}
        strokeDasharray={dasharray}
        strokeDashoffset={dashoffset}
        style={{ pointerEvents: "stroke", cursor: "pointer" }}
        onMouseEnter={() => onHover(segment.key)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(segment.key)}
        onBlur={() => onHover(null)}
        tabIndex={0}
      />
    </>
  );
}

// Plan (the ring's figure) and Actual side by side, so the ring's legend
// carries what the Monthly savings / investing / cash tiles used to repeat.
const LEGEND_COLS = "grid grid-cols-[minmax(0,1fr)_auto_5.75rem] items-center gap-x-3";

function LegendRow({
  segment,
  total,
  hovered,
  onHover,
  child,
  actual,
}: {
  segment: RingSegment;
  total: number;
  hovered: boolean;
  onHover: (key: string | null) => void;
  child?: boolean;
  actual?: ReactNode;
}) {
  const pct = total > 0 ? Math.round((segment.amount / total) * 100) : 0;
  return (
    <div
      className={`${LEGEND_COLS} rounded-lg px-1.5 -mx-1.5 cursor-default transition-colors ${hovered ? "bg-[var(--surface-hover)]" : ""} ${
        child ? "py-1" : "py-1.5"
      }`}
      title={`${segment.label}: ${pct}% of income`}
      onMouseEnter={() => onHover(segment.key)}
      onMouseLeave={() => onHover(null)}
    >
      <span className={`flex items-center gap-2 min-w-0 ${child ? "pl-5 text-2nd text-muted" : "text-[15px] text-ink-secondary"}`}>
        <span className={`rounded-full shrink-0 ${child ? "w-2 h-2" : "w-3 h-3"}`} style={{ background: segment.color }} aria-hidden="true" />
        <span className="truncate">{segment.label}</span>
      </span>
      <span className={`font-semibold tabular-nums text-right ${child ? "text-2nd text-ink-secondary" : "text-[15px]"}`}>
        {fmt(segment.amount)}
      </span>
      <span className={`tabular-nums text-right ${child ? "text-2nd" : "text-2nd"} text-ink-secondary`}>{actual ?? <span className="text-muted">—</span>}</span>
    </div>
  );
}

// The two ring radii, defined once and shared between the gap math below
// and the <RingArc r={...}> calls that actually draw them — they have to
// agree, or the gap-normalization comment two lines down is lying.
const RING1_R = 52;
const RING2_R = 68;
// Ring 2's "Already paid" part: spread payments' slices this month.
const SPREAD_COLOR = "var(--ink-secondary)";

// Gaps are specified as an absolute arc length (SVG user units), not a
// fixed angle — a fixed-degree gap looks *smaller* on ring 1 than the same
// fixed-degree gap on ring 2, since ring 2's larger radius stretches every
// degree into more actual pixels. Converting through each ring's own
// radius keeps the gap the same visual width on both.
//
// ring 1's only boundary (Savings/Expenses, at 0/360 and at savingsPct)
// repeats at the exact same two angles in ring 2 — GAP_PARENT_UNITS keeps
// both rings' gaps matching there so they visually line up as one
// boundary, not two coincidentally-aligned ones. GAP_SIBLING_UNITS is
// deliberately much smaller: it separates two children of the *same*
// parent, which should read as a much softer split.
const GAP_PARENT_UNITS = 6;
const GAP_SIBLING_UNITS = 1.5;

function unitsToDeg(units: number, r: number): number {
  return (units / r) * (180 / Math.PI);
}

interface RingChild {
  key: string;
  label: string;
  amount: number;
  color: string;
}

function layoutChildren(children: RingChild[], rangeStart: number, rangeEnd: number, totalForRange: number): (RingChild & { start: number; end: number })[] {
  let cursor = rangeStart;
  return children.map((c) => {
    const span = totalForRange > 0 ? (c.amount / totalForRange) * (rangeEnd - rangeStart) : 0;
    const seg = { ...c, start: cursor, end: cursor + span };
    cursor += span;
    return seg;
  });
}

function withGaps(children: (RingChild & { start: number; end: number })[], r: number, allParent = false): RingSegment[] {
  const gapParent = unitsToDeg(GAP_PARENT_UNITS, r);
  const gapSibling = unitsToDeg(GAP_SIBLING_UNITS, r);
  return children.map((c, i) => ({
    ...c,
    // `allParent` is for ring 1 itself: its two boundaries (the wrap, and
    // the Savings/Expenses split) are both the *same* top-level split, just
    // crossed twice going around the circle — there's no "sibling" gap at
    // that level, so both should be the full parent-sized gap. Ring 2's
    // sub-groups (Invested/Cash under Savings, Fixed/Discretionary under
    // Expenses) are where a real, smaller sibling gap belongs, between
    // true children of the same parent.
    gapStart: allParent || i === 0 ? gapParent : gapSibling,
    gapEnd: allParent || i === children.length - 1 ? gapParent : gapSibling,
  }));
}

function IncomeRing({
  income,
  monthlySavings,
  monthlyInvestment,
  fixedTotal,
  discretionaryTotal,
  spreadSlices,
  actuals,
}: {
  income: number;
  monthlySavings: number;
  monthlyInvestment: number;
  fixedTotal: number;
  discretionaryTotal: number;
  spreadSlices: SpreadSliceInMonth[];
  /** The Actual column, by segment key; a segment left out shows "—". */
  actuals: Partial<Record<string, ReactNode>>;
}) {
  const [hovered, setHovered] = useState<string | null>(null);

  const savingsAmt = Math.max(0, Math.min(monthlySavings, income));
  const expenseAmt = Math.max(0, income - savingsAmt);
  const investedAmt = Math.max(0, Math.min(monthlyInvestment, savingsAmt));
  const cashAmt = Math.max(0, savingsAmt - investedAmt);
  const fixedAmt = Math.max(0, Math.min(fixedTotal, expenseAmt));
  // The pool geometrically can't exceed its angular share of the ring — a
  // circle can't show "110%." Over-budgeted instead recolors the whole
  // pool critical; under-assigned splits off the leftover as a neutral
  // gray "Unassigned" wedge, mirroring the balance bar above.
  const discretionaryPool = Math.max(0, expenseAmt - fixedAmt);
  const overBudget = discretionaryTotal > discretionaryPool + 0.5;
  const discretionaryAssigned = overBudget ? discretionaryPool : Math.min(discretionaryTotal, discretionaryPool);
  const unassignedAmt = overBudget ? 0 : Math.max(0, discretionaryPool - discretionaryTotal);

  const savingsPct = income > 0 ? (savingsAmt / income) * 100 : 0;
  // Unassigned is its own channel, not an expense: Expenses is only what's
  // budgeted (fixed + discretionary), so it matches the Expense budget tile.
  const hasUnassigned = unassignedAmt > 1;
  const expenseShown = hasUnassigned ? expenseAmt - unassignedAmt : expenseAmt;
  const expenseEndPct = income > 0 ? ((savingsAmt + expenseShown) / income) * 100 : 100;
  const unassignedChild: RingChild = { key: "unassigned", label: "Unassigned", amount: unassignedAmt, color: "var(--muted)" };

  const ring1 = withGaps(
    layoutChildren(
      [
        { key: "savings", label: "Savings", amount: savingsAmt, color: "var(--good)" },
        { key: "expense", label: "Expenses", amount: expenseShown, color: "var(--cat-2)" },
        ...(hasUnassigned ? [unassignedChild] : []),
      ],
      0,
      100,
      income,
    ),
    RING1_R,
    true,
  );

  const savingsRing2 = withGaps(
    layoutChildren(
      [
        { key: "invested", label: "Invested", amount: investedAmt, color: "var(--cat-1)" },
        // Not cat-4 (gold) — that reads too close to Fixed costs' amber
        // right across the ring. cat-6 (olive) sits closer to Savings'
        // green on the wheel instead: Invested's blue + this olive read as
        // two hues either side of the parent's green, the way Fixed's gold
        // + Discretionary's pink sit either side of Expenses' orange.
        { key: "cash", label: "Cash reserve", amount: cashAmt, color: "var(--cat-6)" },
      ],
      0,
      savingsPct,
      savingsAmt,
    ),
    RING2_R,
  );

  // "Already paid": slices of spread payments (paid earlier, counted a slice
  // a month) that this month's budget carries. Each slice comes out of the
  // group its category belongs to, so Fixed costs and Discretionary show
  // what's still to spend there, and the three parts still add up to
  // Expenses. Capped at the group: the ring shows budgets, and a slice
  // can't take more of a budget than there is.
  const discretionaryShown = overBudget ? discretionaryPool : discretionaryAssigned;
  const paidFromFixed = Math.min(fixedAmt, spreadSlices.filter((s) => s.fixed).reduce((sum, s) => sum + s.amount, 0));
  const paidFromDiscretionary = Math.min(discretionaryShown, spreadSlices.filter((s) => !s.fixed).reduce((sum, s) => sum + s.amount, 0));
  const alreadyPaid = paidFromFixed + paidFromDiscretionary;
  const alreadyPaidChild: RingChild[] = alreadyPaid > 0.5 ? [{ key: "paid", label: "Already paid", amount: alreadyPaid, color: SPREAD_COLOR }] : [];

  const expenseChildrenRaw: RingChild[] = overBudget
    ? [
        { key: "fixed", label: "Fixed costs", amount: fixedAmt - paidFromFixed, color: "var(--warning-fill)" },
        { key: "discretionary", label: "Discretionary — over budget", amount: discretionaryPool - paidFromDiscretionary, color: "var(--critical)" },
        ...alreadyPaidChild,
      ]
    : [
        { key: "fixed", label: "Fixed costs", amount: fixedAmt - paidFromFixed, color: "var(--warning-fill)" },
        { key: "discretionary", label: "Discretionary", amount: discretionaryAssigned - paidFromDiscretionary, color: "var(--cat-5)" },
        ...alreadyPaidChild,
      ];
  const expenseRing2 = withGaps(layoutChildren(expenseChildrenRaw, savingsPct, expenseEndPct, expenseShown), RING2_R);
  // The outer ring carries Unassigned on, same key, so hovering either lights both.
  const unassignedRing2 = hasUnassigned ? withGaps(layoutChildren([unassignedChild], expenseEndPct, 100, unassignedAmt), RING2_R) : [];

  const ring2 = [...savingsRing2, ...expenseRing2, ...unassignedRing2];
  const allSegments = [...ring1, ...ring2];
  const hoveredSegment = allSegments.find((s) => s.key === hovered) ?? null;
  const alreadyPaidTitle = spreadSlices.map((s) => `${s.name}: ${fmtCents(s.amount)}/mo through ${monthKeyLabel(s.lastMonth)}`).join("\n");

  return (
    <div className="flex flex-col sm:flex-row gap-5 items-center">
      <div className="relative w-[226px] h-[226px] shrink-0">
        <svg viewBox="0 0 200 200" className="w-full h-full">
          {/* Rotation lives here, once, on a plain <g> — not on the animated circles themselves (see the comment in RingArc for why that broke). */}
          <g transform="rotate(-90 100 100)">
            {/* channels sit at the center, like a sunburst's root level; their split carries outward into ring 2's children */}
            {ring1.map((s, i) => (
              <RingArc key={s.key} segment={s} r={RING1_R} strokeWidth={16} hovered={hovered === s.key} onHover={setHovered} animationDelay={`${i * 70}ms`} />
            ))}
            {ring2.map((s, i) => (
              <RingArc
                key={s.key}
                segment={s}
                r={RING2_R}
                strokeWidth={12}
                hovered={hovered === s.key}
                onHover={setHovered}
                dimmed
                animationDelay={`${140 + i * 70}ms`}
              />
            ))}
          </g>
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-3 text-center">
          {hoveredSegment ? (
            <>
              <span className="text-cap font-semibold text-ink leading-tight">{hoveredSegment.label}</span>
              <span className="text-[15px] font-semibold tabular-nums mt-0.5 leading-tight">{fmt(hoveredSegment.amount)}</span>
              <span className="text-cap text-muted leading-tight">{income > 0 ? Math.round((hoveredSegment.amount / income) * 100) : 0}% of income</span>
            </>
          ) : (
            <>
              <span className="text-[18px] font-semibold tabular-nums text-ink leading-tight">{fmt(income)}</span>
              <span className="text-cap text-muted mt-0.5 leading-tight">income / mo</span>
            </>
          )}
        </div>
      </div>

      <div className="flex-1 min-w-0 w-full flex flex-col gap-1.5">
        <div className={`${LEGEND_COLS} px-1.5 -mx-1.5 text-[12px] text-muted`}>
          <span />
          <span className="text-right">Plan</span>
          <span className="text-right">Actual</span>
        </div>
        <div className="chart-fade-in" style={{ animationDelay: "80ms" }}>
          <LegendRow segment={ring1[0]} total={income} hovered={hovered === ring1[0].key} onHover={setHovered} actual={actuals[ring1[0].key]} />
          {savingsRing2.map((child) => (
            <LegendRow key={child.key} segment={child} total={income} hovered={hovered === child.key} onHover={setHovered} child actual={actuals[child.key]} />
          ))}
        </div>
        <div className="chart-fade-in" style={{ animationDelay: "220ms" }}>
          <LegendRow segment={ring1[1]} total={income} hovered={hovered === ring1[1].key} onHover={setHovered} actual={actuals[ring1[1].key]} />
          {expenseRing2.map((child) => (
            <div key={child.key} title={child.key === "paid" ? alreadyPaidTitle : undefined}>
              <LegendRow segment={child} total={income} hovered={hovered === child.key} onHover={setHovered} child actual={actuals[child.key]} />
              {child.key === "discretionary" && overBudget && (
                <p className="text-[12px] text-critical ml-5 mt-0.5 mb-1">
                  {fmt(discretionaryTotal - discretionaryPool)} over what&rsquo;s actually available
                </p>
              )}
            </div>
          ))}
        </div>
        {hasUnassigned && (
          <div className="chart-fade-in" style={{ animationDelay: "300ms" }}>
            <LegendRow
              segment={ring1[2]}
              total={income}
              hovered={hovered === "unassigned"}
              onHover={setHovered}
              actual={
                <a href="#discretionary-budget" className="text-accent font-semibold underline decoration-dotted underline-offset-2">
                  Assign →
                </a>
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}

function paceLabel(tone: "good" | "warning" | "critical"): string {
  if (tone === "critical") return "Off track";
  if (tone === "warning") return "Slightly off track";
  return "On track";
}

export function BudgetDashboard({
  income,
  actualSavingsRate,
  recommendedSavingsPct,
  savingsTargetPct,
  actualMonthlyInvested,
  recommendedInvestPercent,
  investTargetAmount,
  currentInvested,
  discretionary,
  fixedCosts,
  monthElapsedPct,
  daysElapsedInBudgetMonth,
  daysInBudgetMonth,
  netWorthNow,
  yearsToYearEnd,
  yearEndLabel,
  actualSavedThisMonth,
  incomeSoFarThisMonth,
  realSpentThisMonth,
  spreadPaidThisMonth,
  stillToCount,
  spreadSlicesThisMonth,
  ytdActualSavings,
  monthsRemainingInYear,
  completedMonthsLabel,
  currentMonthShortLabel,
  previousProjections,
  currentProjections,
}: BudgetDashboardProps) {
  const [savingsPct, setSavingsPct] = useState(savingsTargetPct);
  // A saved monthly-investing $ target is expressed against the savings
  // amount *at the time it was saved* — reconstruct that same starting
  // point (income × the just-restored savingsPct) rather than the current
  // render's `monthlySavings`, which doesn't exist yet this early.
  const [investPct, setInvestPct] = useState(() => {
    const initialMonthlySavings = (income.monthly * savingsTargetPct) / 100;
    if (investTargetAmount != null && initialMonthlySavings > 0) {
      return Math.min(100, (investTargetAmount / initialMonthlySavings) * 100);
    }
    return recommendedInvestPercent;
  });
  const [savingMsg, setSavingMsg] = useState<string | null>(null);
  const [trimming, startTrim] = useTransition();

  const monthlySavings = (income.monthly * savingsPct) / 100;
  // Share of what you really save that goes into investments (6-mo average over the actual savings rate).
  const actualMonthlySavings = (income.monthly * actualSavingsRate) / 100;
  const actualInvestPct = actualMonthlySavings > 0 ? (actualMonthlyInvested / actualMonthlySavings) * 100 : null;
  const monthlyInvestment = (monthlySavings * investPct) / 100;
  const monthlyOtherSavings = Math.max(0, monthlySavings - monthlyInvestment);

  const fixedTotal = fixedCosts.reduce((s, c) => s + c.budget, 0);

  // Every discretionary category can be budgeted, but only the ones with
  // spending this month or last stay in view; the rest fold under "Show
  // more" so a long category list doesn't crowd the page.
  const activeDiscretionary = discretionary.filter((c) => c.actualThisMonth !== 0 || c.actualLastMonth !== 0);
  const quietDiscretionary = discretionary.filter((c) => c.actualThisMonth === 0 && c.actualLastMonth === 0);
  const quietBudget = quietDiscretionary.reduce((s, c) => s + c.budget, 0);
  const [showQuiet, setShowQuiet] = useState(false);
  const discretionaryTotal = discretionary.reduce((s, c) => s + c.budget, 0);
  const availablePool = income.monthly - monthlySavings - fixedTotal;

  const totalBudgetAll = fixedTotal + discretionaryTotal;
  const totalSpentAll = totalActualThisMonth({ discretionary, fixedCosts });
  // Spread slices are money already paid in an earlier month (or a lump
  // this month) that this month's budget carries. The Expense budget tile
  // leads with what's left once they're taken out; its % and pace stay on
  // all spending (slices included) against the full budget.
  const spreadThisMonth = spreadSlicesThisMonth.reduce((s, x) => s + x.amount, 0);
  const budgetAfterSpread = totalBudgetAll - spreadThisMonth;
  const pctSpentAll = totalBudgetAll > 0 ? (totalSpentAll / totalBudgetAll) * 100 : 0;
  const pace = budgetPace(totalSpentAll, totalBudgetAll, daysElapsedInBudgetMonth, daysInBudgetMonth);
  const paceFlag = { label: paceLabel(pace.tone), tone: pace.tone };
  const paceTextClass = pace.tone === "critical" ? "text-critical" : pace.tone === "warning" ? "text-warning" : "text-good";
  const paceBarColor = pace.tone === "critical" ? "var(--critical)" : pace.tone === "warning" ? "var(--warning-fill)" : "var(--good)";

  // Completed months count as really saved. This month counts as what
  // following the budget would save — the target, but never more than the
  // income you expect minus what you've really spent already, so money
  // already gone (a big payment, overspending) still lowers it. Later
  // months count at the target.
  const expectedIncomeThisMonth = Math.max(incomeSoFarThisMonth, income.monthly);
  const thisMonthExpectedSavings = Math.min(monthlySavings, expectedIncomeThisMonth - realSpentThisMonth);
  const restOfYearSavings = monthlySavings * monthsRemainingInYear;
  const yearlySavingsEstimate = ytdActualSavings + thisMonthExpectedSavings + restOfYearSavings;
  const yearlyEstimateCaption = [
    completedMonthsLabel ? `${fmt(ytdActualSavings)} saved ${completedMonthsLabel}` : null,
    `${fmt(thisMonthExpectedSavings)} expected ${currentMonthShortLabel}`,
    monthsRemainingInYear > 0 ? `${fmt(restOfYearSavings)} rest of year` : null,
  ]
    .filter(Boolean)
    .join(" + ");

  function handleTrim() {
    if (discretionaryTotal <= 0) return;
    const scale = Math.max(0, availablePool) / discretionaryTotal;
    startTrim(() => {
      discretionary.forEach((c) => setBudget(c.id, Math.max(0, Math.round(c.budget * scale))));
    });
  }

  // Net worth (not just the invested slice): the non-invested portion of
  // today's net worth accumulates the leftover cash savings linearly, on
  // top of the invested slice compounding as above.
  const otherNow = Math.max(0, netWorthNow - currentInvested);

  const netWorthProjections = useMemo(() => {
    const rates = [12, 15];
    const horizons: { label: string; years: number }[] = [
      { label: yearEndLabel, years: yearsToYearEnd },
      { label: "1 year", years: 1 },
      { label: "5 years", years: 5 },
    ];
    return horizons.map((h) => ({
      label: h.label,
      byRate: rates.map((rate) => ({ rate, value: projectNetWorth(currentInvested, otherNow, monthlyInvestment, monthlyOtherSavings, h.years, rate) })),
    }));
  }, [currentInvested, otherNow, monthlyInvestment, monthlyOtherSavings, yearsToYearEnd, yearEndLabel]);

  // Keyed by "label::rate" — last month's snapshot for the SAME horizon
  // label (e.g. "5 years") and rate, so the delta shown under each tile
  // compares like with like. A year-end horizon's label itself changes at
  // the Dec->Jan boundary ("Dec 2026" -> "Dec 2027"), which naturally (and
  // correctly) drops its delta for that one month rather than comparing
  // two different target dates. Both sides of this diff hold the SAME
  // target rate and vary only in which month's real principal they use
  // (see the prop doc comments) — deliberately never the live
  // `netWorthProjections` value below, which moves with the funnel sliders.
  const previousProjectionByKey = useMemo(
    () => new Map(previousProjections.map((p) => [`${p.horizon_label}::${p.rate_pct}`, p.projected_value])),
    [previousProjections],
  );
  const currentProjectionByKey = useMemo(
    () => new Map(currentProjections.map((p) => [`${p.horizon_label}::${p.rate_pct}`, p.projected_value])),
    [currentProjections],
  );

  const milestone = useMemo(() => nextNetWorthMilestone(netWorthNow), [netWorthNow]);
  const monthsToMilestone = useMemo(
    () => (milestone == null ? null : monthsToNetWorthTarget(milestone, currentInvested, otherNow, monthlyInvestment, monthlyOtherSavings, RATE_MID)),
    [milestone, currentInvested, otherNow, monthlyInvestment, monthlyOtherSavings],
  );

  // What following the recommended pace actually buys you, in plain
  // dollars, versus staying on today's real trajectory — the number this
  // whole tab exists to motivate someone toward.
  const wealthAt5yrActual = projectWealth(currentInvested, actualMonthlyInvested, 5, RATE_MID);
  const wealthAt5yrRecommended = projectWealth(currentInvested, monthlyInvestment, 5, RATE_MID);
  const recommendedDelta = wealthAt5yrRecommended - wealthAt5yrActual;
  const fiveYearsFromNow = new Date().getFullYear() + 5;

  // How this month's actual spend, vs. budget, ripples forward: a surplus
  // left to compound is worth more than itself by the time it reaches a
  // future horizon; a deficit costs more than itself the same way. This is
  // the direct, tangible consequence of staying under or going over —
  // separate from (and in addition to) the general recommended-vs-actual
  // comparison above.
  //
  // Two different questions, two different figures (see THE RULE at
  // applyAmortizations in budget-totals.ts): "am I within budget?" is
  // judged on spread spending, but "how much is left to compound?" is real
  // money — income so far minus what you really spent — so a month after
  // a spread payment doesn't claim spare cash that already went out.
  const monthlySurplus = totalBudgetAll - totalSpentAll;
  const realLeft = actualSavedThisMonth;
  const spreadPaidNote = spreadPaidThisMonth
    .map((p) => `includes ${p.name} ${fmt(p.paid)} paid this month (${fmt(p.counted)} counts toward budget)`)
    .join("; ");

  // Takes the percentages as explicit arguments rather than reading
  // `savingsPct`/`investPct`/`monthlySavings` from the closure — the $
  // fields call this straight out of their onCommit, in the same tick as
  // the setSavingsPct/setInvestPct that updates those, so reading the
  // outer state here would still see last render's (pre-edit) value.
  function persistFunnel(pct: number, invPct: number) {
    const savings = (income.monthly * pct) / 100;
    const investment = (savings * invPct) / 100;
    setSavingMsg(null);
    // Kept to two decimals: rounding to a whole percent would bring a typed
    // dollar amount back slightly different on the next load.
    setSavingsTarget(Math.round(pct * 100) / 100, recommendedSavingsPct);
    setInvestTarget(Math.round(investment), Math.round((income.monthly * recommendedSavingsPct * recommendedInvestPercent) / 10000));
    setSavingMsg("Saved.");
  }

  function handleSaveFunnel() {
    persistFunnel(savingsPct, investPct);
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Only worth a banner when it's real: over-budgeted, or more than 10% of income unassigned (the ring's Unassigned row covers the rest). */}
      {(availablePool - discretionaryTotal < -1 || availablePool - discretionaryTotal > income.monthly * 0.1) && (
      <BalanceBar
        income={income.monthly}
        monthlySavings={monthlySavings}
        fixedTotal={fixedTotal}
        discretionaryTotal={discretionaryTotal}
        onTrim={handleTrim}
        trimming={trimming}
      />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-5 items-start">
        <div className="flex flex-col gap-5 min-w-0">
          {/* Income, savings outlook and the month's spending pace */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <StatTile
              label="Yearly income"
              value={fmt(income.yearly)}
              caption={income.confidence === "low" ? "Still learning your income — based on limited history" : "Trailing 3-month average, annualized"}
            />
            <StatTile label="Yearly savings estimate" value={fmt(yearlySavingsEstimate)} caption={yearlyEstimateCaption} />
            <StatTile
              label="Expense budget"
              value={fmt(budgetAfterSpread)}
              tone={paceFlag.tone === "critical" ? "critical" : paceFlag.tone === "good" ? "good" : "neutral"}
              caption={
                <div className="mt-0.5">
                  {spreadThisMonth > 0.5 && (
                    <div
                      className="text-cap text-muted mb-0.5 leading-tight"
                      title={spreadSlicesThisMonth.map((s) => `${s.name}: ${fmtCents(s.amount)}`).join("\n")}
                    >
                      {fmt(totalBudgetAll)} budget − {fmt(spreadThisMonth)} spread
                    </div>
                  )}
                  <div className={`text-[12px] mb-1 tabular-nums ${paceTextClass}`} title={paceFlag.label}>
                    {Math.round(pctSpentAll)}% used · day {daysElapsedInBudgetMonth} of {daysInBudgetMonth}
                  </div>
                  <div className="w-full h-1 rounded-full bg-line overflow-hidden">
                    <div className="h-full rounded-full grow-x" style={{ width: `${Math.min(100, pctSpentAll)}%`, background: paceBarColor }} />
                  </div>
                </div>
              }
            />
          </div>

          {/* Income ring */}
          <Card>
            <h2 className="font-[var(--font-display)] text-[16.5px] font-semibold mb-3">Monthly income, by channel</h2>
            <IncomeRing
              income={income.monthly}
              monthlySavings={monthlySavings}
              monthlyInvestment={monthlyInvestment}
              fixedTotal={fixedTotal}
              discretionaryTotal={discretionaryTotal}
              spreadSlices={spreadSlicesThisMonth}
              actuals={{
                savings: (
                  <>
                    {fmt(actualSavedThisMonth)}
                    {monthElapsedPct < 100 && <span className="text-muted"> so far</span>}
                  </>
                ),
                invested: (
                  <>
                    {fmt(actualMonthlyInvested)}
                    <span className="text-muted"> 6-mo avg</span>
                  </>
                ),
                expense: fmt(totalSpentAll),
                fixed: fmt(fixedCosts.reduce((sum, c) => sum + c.actualThisMonth, 0)),
                discretionary: fmt(discretionary.reduce((sum, c) => sum + c.actualThisMonth, 0)),
              }}
            />
          </Card>

          <SpreadStillToCountNote data={stillToCount} className="-mt-2 px-1" />

          {/* Discretionary budgets */}
          <div id="discretionary-budget" className="scroll-mt-5" />
          <Card className="-mt-5">
            <h2 className="font-[var(--font-display)] text-[16.5px] font-semibold mb-1">Discretionary budget</h2>
            <p className="text-2nd text-ink-secondary mb-2">
              The spend you control month to month. Tap any budget amount to change it.
            </p>
            {monthElapsedPct < 100 && (
              <div className="flex items-center gap-1.5 text-[12px] text-muted mb-1">
                <span aria-hidden="true" className="inline-block w-0.5 h-3 rounded-full bg-[var(--ink)] opacity-70" />
                where you&rsquo;d be by today (day {daysElapsedInBudgetMonth})
              </div>
            )}
            <div className="flex flex-col">
              {activeDiscretionary.map((c) => (
                <CategoryBudgetRow key={c.id} category={c} elapsedPct={monthElapsedPct} />
              ))}
              {discretionary.length === 0 && <p className="text-[14px] text-muted py-3">No discretionary categories yet.</p>}
            </div>
            {quietDiscretionary.length > 0 && (
              <div className="mt-2 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={() => setShowQuiet((v) => !v)}
                  aria-expanded={showQuiet}
                  className="text-2nd font-semibold text-accent underline decoration-dotted"
                >
                  {showQuiet
                    ? "Show fewer"
                    : `Show ${quietDiscretionary.length} more ${quietDiscretionary.length === 1 ? "category" : "categories"}`}
                </button>
                {!showQuiet && quietBudget > 0 && (
                  <span className="text-cap text-muted"> · {fmt(quietBudget)} budgeted, no spending this month or last</span>
                )}
                {showQuiet && (
                  <div className="flex flex-col mt-1">
                    <p className="text-cap text-muted">No spending this month or last month. Their budgets still count toward the total.</p>
                    {quietDiscretionary.map((c) => (
                      <CategoryBudgetRow key={c.id} category={c} elapsedPct={monthElapsedPct} />
                    ))}
                  </div>
                )}
              </div>
            )}
            <Link href="/settings#categories" className="inline-block mt-3 text-[12px] text-muted underline">
              Add or rename a category
            </Link>
          </Card>

          {/* Fixed & committed costs */}
          {fixedCosts.length > 0 && (
            <Card>
              <h2 className="font-[var(--font-display)] text-[16.5px] font-semibold mb-1">Fixed & committed costs</h2>
              <p className="text-2nd text-ink-secondary mb-2">
                Rent, utilities and other commitments; editable for when a lease renews or a rate goes up.
              </p>
              <div className="flex flex-col">
                {fixedCosts.map((c) => (
                  <CategoryBudgetRow key={c.id} category={c} />
                ))}
              </div>
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-5 lg:sticky lg:top-5">
          {/* Savings / investment funnel */}
          <Card>
            <h2 className="font-[var(--font-display)] text-[16.5px] font-semibold mb-4">Savings & investing</h2>

            <div className="flex flex-col gap-5">
              <div>
                <Slider label="Savings rate" value={savingsPct} onChange={setSavingsPct} max={60} actual={actualSavingsRate} />
                <div className="flex items-center justify-between mt-2">
                  <span className="text-cap text-muted">or set an amount</span>
                  <DollarSyncField
                    amount={monthlySavings}
                    onCommit={(amt) => {
                      const pct = income.monthly > 0 ? Math.min(60, (amt / income.monthly) * 100) : 0;
                      setSavingsPct(pct);
                      persistFunnel(pct, investPct);
                    }}
                  />
                </div>
              </div>
              <div>
                <Slider label="% of savings invested" value={investPct} onChange={setInvestPct} max={100} actual={actualInvestPct ?? undefined} />
                <div className="flex items-center justify-between mt-2">
                  <span className="text-cap text-muted">or set an amount</span>
                  <DollarSyncField
                    amount={monthlyInvestment}
                    onCommit={(amt) => {
                      const pct = monthlySavings > 0 ? Math.min(100, (amt / monthlySavings) * 100) : 0;
                      setInvestPct(pct);
                      persistFunnel(savingsPct, pct);
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 mt-4">
              <Button size="sm" onClick={handleSaveFunnel}>
                Save as target
              </Button>
              {savingMsg && <span className="text-cap text-good">{savingMsg}</span>}
            </div>
          </Card>

          {/* Wealth / net worth projection */}
          <Card>
            <h2 className="font-[var(--font-display)] text-[16.5px] font-semibold">
              Where this puts you
              <InfoTip label="How this is projected" align="end" className="ml-1">
                Net worth today, projected forward at the plan above: what&rsquo;s invested grows at 12&ndash;15% a year,
                cash savings add up without growth. &ldquo;vs last mo.&rdquo; holds the same rate and shows how much your
                real net worth today, shaped by what you actually saved and invested, has moved this projection since last
                month. Illustrative only, not a guarantee.
              </InfoTip>
            </h2>
            <p className="text-2nd text-ink-secondary mb-2">
              At {fmt(monthlyInvestment)}/mo invested, {fmt(monthlyOtherSavings)}/mo saved
            </p>
            <table className="w-full text-2nd tabular-nums">
              <thead>
                <tr className="text-[12px] text-muted">
                  <th className="text-left font-normal pb-1" />
                  <th className="text-right font-normal pb-1">12%/yr</th>
                  <th className="text-right font-normal pb-1">15%/yr</th>
                </tr>
              </thead>
              <tbody>
                {netWorthProjections
                  // A year-end horizon in its last two months is nearly today's number.
                  .filter(({ label }) => label !== yearEndLabel || yearsToYearEnd >= 2 / 12)
                  .map(({ label, byRate }) => (
                    <tr key={label} className="border-t border-line align-top">
                      <td className="py-2 text-ink-secondary">{label === yearEndLabel ? `By ${label}` : `In ${label}`}</td>
                      {byRate.map(({ rate, value }) => {
                        // Same target rate on both sides, differing only in which
                        // month's real principal they start from — never the live
                        // `value`, which follows the sliders.
                        const previousValue = previousProjectionByKey.get(`${label}::${rate}`);
                        const currentValue = currentProjectionByKey.get(`${label}::${rate}`);
                        const delta = previousValue != null && currentValue != null ? currentValue - previousValue : null;
                        return (
                          <td key={rate} className="py-2 text-right">
                            <div className="font-semibold">{fmt(value)}</div>
                            {delta != null && Math.abs(delta) >= 1 && (
                              <div className={`text-cap ${delta >= 0 ? "text-good" : "text-critical"}`}>
                                {delta >= 0 ? "▲" : "▼"} {fmt(Math.abs(delta))} vs last mo.
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
              </tbody>
            </table>

            <div className="mt-3 pt-3 border-t border-line flex flex-col gap-2.5">
              {totalBudgetAll > 0 && Math.abs(monthlySurplus) > 1 && (() => {
                // One line that reconciles "under budget" with the pace on the
                // Expense budget tile, plus what's really been saved.
                const paceHigh = pace.tone !== "good";
                const under = monthlySurplus >= 0;
                const title = !under
                  ? `${fmt(Math.abs(monthlySurplus))} over budget`
                  : paceHigh
                    ? `${fmt(monthlySurplus)} left in budget, but spending is pacing high`
                    : `${fmt(monthlySurplus)} left in budget, on pace`;
                const tone = !under ? "critical" : paceHigh ? "warning" : "good";
                const saved =
                  realLeft > 1
                    ? `${fmt(realLeft)} actually saved so far.`
                    : realLeft < -1
                      ? `${fmt(-realLeft)} more spent than came in so far.`
                      : "nothing left to save yet.";
                return (
                  <div
                    className={`rounded-xl px-3 py-2.5 ${
                      tone === "critical" ? "bg-[var(--critical-soft)]" : tone === "warning" ? "bg-[var(--warning-soft)]" : "bg-[var(--good-soft)]"
                    }`}
                  >
                    <div className={`text-2nd font-semibold ${tone === "critical" ? "text-critical" : tone === "warning" ? "text-warning" : "text-good"}`}>
                      {title}
                    </div>
                    <div className="text-[12px] text-ink-secondary mt-0.5">
                      {Math.round(pctSpentAll)}% spent by day {daysElapsedInBudgetMonth} of {daysInBudgetMonth}; {saved}
                      {realLeft <= 1 && spreadPaidNote ? ` Spending ${spreadPaidNote}.` : ""}
                    </div>
                  </div>
                );
              })()}
              {milestone != null && (
                <div className="flex items-baseline justify-between gap-3 text-2nd">
                  <span className="text-ink-secondary">
                    Next milestone <b className="text-ink tabular-nums">{fmt(milestone)}</b>
                  </span>
                  <span className="font-semibold tabular-nums text-accent">
                    {monthsToMilestone != null ? fmtDuration(monthsToMilestone) : "not in view yet"}
                  </span>
                </div>
              )}
              {recommendedDelta > 500 && (
                <div className="flex items-baseline justify-between gap-3 text-2nd" title="vs. staying at today's actual investing pace">
                  <span className="text-ink-secondary">This plan adds, by {fiveYearsFromNow}</span>
                  <span className="font-semibold tabular-nums text-accent">+{fmt(recommendedDelta)}</span>
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
