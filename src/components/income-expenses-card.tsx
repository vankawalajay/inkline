"use client";

import { useState, type ReactNode } from "react";
import { CashFlowChart, type MonthFlow } from "@/components/cash-flow-chart";
import { Card } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { formatUsd } from "@/lib/format";
import { useDrilldown } from "@/components/drilldown";
import { monthRange } from "@/lib/drilldown";

type View = "budget" | "cash";

const VIEWS: { value: View; label: string; title: string }[] = [
  {
    value: "budget",
    label: "Budget view",
    title:
      "Income and spending as your budget counts them: refunds net out, Splitwise counts only your share. Bars spread multi-month payments; Saved uses what you really spent.",
  },
  {
    value: "cash",
    label: "Cash view",
    title:
      "Every dollar that actually came into or left your accounts, on the day it moved. Transfers between your own accounts and card payments aren't counted; money you invest shows as Invested.",
  },
];

/**
 * Overview's Income & expenses card. Two readings of the same six months on
 * one chart: the budget view (what the budget and streak judge) and the
 * cash view (raw money in/out — what your bank balance actually felt).
 * Same scale and bar pairs either way, so switching is a direct comparison.
 *
 * The figures for one month sit in a strip under the chart instead of a
 * floating tooltip: the current month by default, the hovered/tapped one
 * otherwise — so the numbers are readable without hovering, on a phone too.
 */
export function IncomeExpensesCard({
  budgetMonths,
  cashMonths,
  investedByMonth,
  expectedIncome,
  budgetExpense,
}: {
  budgetMonths: MonthFlow[];
  /** income = cash in, expense = cash out (positive magnitudes). */
  cashMonths: MonthFlow[];
  /** Net money moved into investments each month, same order as the months. */
  investedByMonth: number[];
  expectedIncome?: number;
  budgetExpense?: number;
}) {
  const [view, setView] = useState<View>("budget");
  const [hovered, setHovered] = useState<number | null>(null);
  const isCash = view === "cash";
  const inLabel = isCash ? "Cash in" : "Income";
  const outLabel = isCash ? "Cash out" : "Expenses";
  const months = isCash ? cashMonths : budgetMonths;
  const lastIndex = months.length - 1;
  const index = hovered != null && hovered <= lastIndex ? hovered : lastIndex;
  const m = months[index];

  // Same average the dashed line is drawn at: complete months only.
  const complete = months.filter((x) => !x.isPartial);
  const avgSource = complete.length > 0 ? complete : months;
  const avgOut = avgSource.length > 0 ? avgSource.reduce((s, x) => s + x.expense, 0) / avgSource.length : 0;
  const hasTargets = !isCash && (expectedIncome != null || budgetExpense != null);

  // A bar opens the transactions behind it. Budget view: income and
  // spending by report date; Cash view: money in/out by posted date.
  const drill = useDrilldown();
  function openBar(i: number, side: "in" | "out") {
    const mo = months[i];
    if (!mo?.monthKey) return;
    const [y, mm] = mo.monthKey.split("-").map(Number);
    const { from, to } = monthRange(new Date(y, mm - 1, 1));
    const real = mo.realExpense ?? mo.expense;
    const spreadDiffers = !isCash && side === "out" && Math.abs(real - mo.expense) >= 1;
    drill({
      title: `${side === "in" ? inLabel : outLabel} · ${mo.label}${mo.year != null ? ` ${mo.year}` : ""}`,
      kind: isCash ? (side === "in" ? "cash_in" : "cash_out") : side === "in" ? "income" : "spend",
      from,
      to,
      note: spreadDiffers
        ? `The bar counts ${formatUsd(mo.expense)}: payments spread over several months count a slice a month.`
        : undefined,
    });
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2 mb-1">
        <div>
          <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Income & expenses</div>
          <div className="font-[var(--font-display)] italic text-2nd text-muted">
            Last 6 months
            <InfoTip label={`About the ${isCash ? "cash" : "budget"} view`} className="ml-1">
              {VIEWS.find((v) => v.value === view)!.title}
            </InfoTip>
          </div>
        </div>
        <div role="group" aria-label="Chart view" className="inline-flex rounded-xl border border-line overflow-hidden shrink-0">
          {VIEWS.map((v) => (
            <button
              key={v.value}
              type="button"
              aria-pressed={view === v.value}
              title={v.title}
              onClick={() => setView(v.value)}
              className={`px-2.5 py-1 text-2nd font-semibold ${
                view === v.value ? "bg-accent text-paper" : "text-ink-secondary hover:bg-surface-hover"
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-3.5 gap-y-1 mt-1.5 mb-1 text-2nd text-ink-secondary">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: "var(--cat-1)" }} />
          {inLabel}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: "var(--cat-2)" }} />
          {outLabel}
        </span>
        {hasTargets && (
          <span className="flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-sm border border-dashed"
              style={{ background: "color-mix(in srgb, var(--ink) 12%, transparent)", borderColor: "var(--ink-secondary)" }}
            />
            Still expected / budget left
          </span>
        )}
        {months.length > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3.5 border-t-[1.5px] border-dashed border-[var(--ink-secondary)]" />
            Avg {isCash ? "out" : "spend"} {formatUsd(avgOut)}/mo
          </span>
        )}
      </div>
      <CashFlowChart
        months={months}
        expectedIncome={isCash ? undefined : expectedIncome}
        budgetExpense={isCash ? undefined : budgetExpense}
        labels={isCash ? { in: "Cash in", out: "Cash out", net: "Net" } : undefined}
        detail="strip"
        activeIndex={index}
        onHover={setHovered}
        onBarClick={openBar}
      />
      {m && (
        <div className="mt-2 pt-2.5 border-t border-line">
          <div className="flex items-baseline justify-between gap-2 mb-1.5">
            <div className="text-2nd font-semibold text-ink">
              {m.label}
              {m.year != null ? ` ${m.year}` : ""}
              {m.isPartial && <span className="font-normal italic text-muted"> so far</span>}
            </div>
            {hovered == null && months.length > 1 && (
              <div className="text-[12px] text-muted">Tap a bar for its transactions</div>
            )}
          </div>
          {isCash ? (
            <CashStrip m={m} invested={investedByMonth[index] ?? 0} />
          ) : (
            <BudgetStrip m={m} expectedIncome={expectedIncome} budgetExpense={budgetExpense} />
          )}
        </div>
      )}
    </Card>
  );
}

function Figure({ label, value, note, tone }: { label: string; value: string; note?: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] text-muted">{label}</div>
      <div
        className={`text-[15px] font-semibold tabular-nums ${
          tone === "bad" ? "text-critical" : tone === "good" ? "text-good" : "text-ink"
        }`}
      >
        {value}
      </div>
      {note && <div className="text-[12px] text-muted leading-snug">{note}</div>}
    </div>
  );
}

function BudgetStrip({
  m,
  expectedIncome,
  budgetExpense,
}: {
  m: MonthFlow;
  expectedIncome?: number;
  budgetExpense?: number;
}) {
  const real = m.realExpense ?? m.expense;
  const spreadDiffers = m.realExpense != null && Math.abs(m.realExpense - m.expense) >= 1;
  const budget = m.budget === undefined ? budgetExpense : (m.budget ?? undefined);
  const saved = m.income - real;
  const rate = m.income > 0 ? Math.round((saved / m.income) * 100) : null;
  const over = budget != null && m.expense > budget ? m.expense - budget : 0;

  return (
    <div className="grid grid-cols-3 gap-3">
      <Figure
        label="Income"
        value={formatUsd(m.income)}
        note={m.isPartial && expectedIncome != null ? `of ~${formatUsd(expectedIncome)} expected` : undefined}
      />
      <Figure
        label="Spent"
        value={formatUsd(real)}
        note={
          <>
            {spreadDiffers && <span className="block">budget counts {formatUsd(m.expense)}</span>}
            {budget != null &&
              (over > 0 ? (
                <span className="text-critical">{formatUsd(over)} over {formatUsd(budget)}</span>
              ) : (
                <span>of {formatUsd(budget)} budget</span>
              ))}
          </>
        }
      />
      <Figure
        label="Saved"
        value={formatUsd(saved)}
        tone={saved < 0 ? "bad" : undefined}
        note={rate != null ? `${rate}% of income` : undefined}
      />
    </div>
  );
}

function CashStrip({ m, invested }: { m: MonthFlow; invested: number }) {
  const net = m.income - m.expense;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      <Figure label="Cash in" value={formatUsd(m.income)} />
      <Figure label="Cash out" value={formatUsd(m.expense)} />
      <Figure label="Net" value={formatUsd(net, { sign: true })} tone={net < 0 ? "bad" : undefined} />
      <Figure label="Invested" value={formatUsd(invested, { sign: true })} />
    </div>
  );
}
