import { Fragment } from "react";
import { InfoTip } from "@/components/ui/info-tip";
import { formatUsd } from "@/lib/format";

export type CalendarMonthStatus = "under" | "over" | "none" | "current";

export interface CalendarMonth {
  year: number;
  monthIdx: number; // 0-11
  status: CalendarMonthStatus;
  actual: number;
  /** The expense budget for that month, as it stood then (see totalBudgetForMonth). */
  budget?: number;
  /** Only set when status is "current" — a live prediction (see budgetPace), not a confirmed result yet. */
  paceTone?: "good" | "warning" | "critical";
}

const MONTH_LABELS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function fmt(n: number): string {
  return formatUsd(n);
}

const STATUS_COLOR: Record<Exclude<CalendarMonthStatus, "current">, string> = {
  under: "var(--good)",
  over: "var(--critical)",
  none: "var(--line)",
};

const PACE_COLOR: Record<"good" | "warning" | "critical", string> = {
  good: "var(--good)",
  warning: "var(--warning-fill)",
  critical: "var(--critical)",
};

const PACE_LABEL: Record<"good" | "warning" | "critical", string> = {
  good: "On track (predicted)",
  warning: "Slightly off track (predicted)",
  critical: "Off track (predicted)",
};

export function BudgetStreakCalendar({ months, budgetTotal, streak }: { months: CalendarMonth[]; budgetTotal: number; streak: number }) {
  if (months.length === 0) return null;

  const years = [...new Set(months.map((m) => m.year))].sort((a, b) => a - b);
  const byYearMonth = new Map(months.map((m) => [`${m.year}-${m.monthIdx}`, m]));
  // The legend's "in progress" swatch mirrors whatever the current month's
  // cell is actually showing, rather than always defaulting to green —
  // otherwise a yellow/red in-progress cell reads against a legend that
  // claims it's green.
  const currentPaceTone = months.find((m) => m.status === "current")?.paceTone ?? "good";

  return (
    <div>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <p className="text-2nd text-ink-secondary">
          Each month vs its budget
          <InfoTip label="How months are judged" className="ml-1">
            Each month is judged against the budget you had that month (today&rsquo;s is {fmt(budgetTotal)}). Months
            before you set a budget are grey.
          </InfoTip>
        </p>
        {streak > 0 && (
          <span className="text-[12px] font-semibold text-good bg-[var(--good-soft)] rounded-full px-2.5 py-1 shrink-0">
            {streak}-month streak under budget
          </span>
        )}
      </div>

      {/* One grid for the whole thing (not a flex row per year) so columns
          share a single definition and stay aligned, and so the cell
          columns are free to grow with the card on a wide screen — capped
          per-cell via max-width, rather than the grid sizing to its
          smallest possible content and leaving the rest of the card empty. */}
      <div className="overflow-x-auto">
        <div className="grid gap-y-1 gap-x-1" style={{ gridTemplateColumns: "32px repeat(12, minmax(14px, 1fr))" }}>
          <span />
          {MONTH_LABELS.map((m, i) => (
            <span key={i} className="text-center text-axis text-muted">
              {m}
            </span>
          ))}
          {years.map((year) => (
            <Fragment key={year}>
              <span className="text-axis text-ink-secondary font-mono tabular-nums self-center">{year}</span>
              {MONTH_LABELS.map((_, monthIdx) => {
                const cell = byYearMonth.get(`${year}-${monthIdx}`);
                const status = cell?.status ?? "none";
                // The in-progress month is a live prediction, not a
                // confirmed result — same good/warning/critical hue as
                // everywhere else pace shows up, but faded well below the
                // solid under/over cells so it never reads as "already
                // decided."
                const isCurrent = status === "current";
                const background = isCurrent ? PACE_COLOR[cell?.paceTone ?? "good"] : STATUS_COLOR[status as Exclude<CalendarMonthStatus, "current">];
                const opacity = status === "none" ? 0.4 : isCurrent ? 0.45 : 1;
                const title = cell
                  ? cell.status === "current"
                    ? `${MONTH_NAMES[monthIdx]} ${year} — in progress, ${fmt(cell.actual)} so far (${
                        cell.paceTone === "critical" ? "off track" : cell.paceTone === "warning" ? "slightly off track" : "on track"
                      })`
                    : cell.status === "none"
                      ? cell.actual > 0 && cell.budget == null
                        ? `${MONTH_NAMES[monthIdx]} ${year} — ${fmt(cell.actual)} spent, no budget set yet`
                        : `${MONTH_NAMES[monthIdx]} ${year} — no data`
                      : `${MONTH_NAMES[monthIdx]} ${year} — ${fmt(cell.actual)}, ${cell.status === "under" ? "under" : "over"} the ${fmt(cell.budget ?? budgetTotal)} budget for that month`
                  : undefined;
                return (
                  <span
                    key={`${year}-${monthIdx}`}
                    title={title}
                    className="w-full max-w-8 aspect-square rounded-[5px] mx-auto pop-scale"
                    style={{
                      background,
                      opacity,
                      animationDelay: `${(year - years[0]) * 60 + monthIdx * 12}ms`,
                    }}
                  />
                );
              })}
            </Fragment>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-3 mt-3 text-cap text-muted">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: "var(--good)" }} /> Under
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: "var(--critical)" }} /> Over
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: PACE_COLOR[currentPaceTone], opacity: 0.45 }} /> {PACE_LABEL[currentPaceTone]}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-[3px] opacity-40" style={{ background: "var(--line)" }} /> No budget or data
        </span>
      </div>
    </div>
  );
}
