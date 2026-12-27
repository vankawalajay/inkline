"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { refreshAllPages } from "@/app/(dashboard)/cache-actions";
import type { GoalKind } from "@/lib/database.types";
import { AnalyzeSpendingButton } from "@/components/analyze-spending-button";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { DateInput } from "@/components/ui/date-input";
import { formatUsd } from "@/lib/format";
import Link from "next/link";

export interface GoalRow {
  id: string;
  kind: GoalKind;
  label: string;
  target_value: number;
  suggested_value: number | null;
  target_date: string | null;
}

export interface SuggestionRow {
  id: string;
  category_id: string | null;
  category_name: string | null;
  title: string;
  detail: string;
  suggested_target: number | null;
}

const KIND_LABELS: Record<GoalKind, string> = {
  savings_rate: "Savings rate",
  monthly_investing: "Monthly investing",
  custom: "Custom",
  emergency_buffer: "Emergency buffer",
  net_worth_target: "Net worth target",
};

function monthsBetween(from: Date, to: Date): number {
  return Math.max(1, (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth()));
}

export function GoalsManager({
  goals,
  suggestions,
  suggestedBuffer,
  monthlyEssential,
  currentLiquid,
  netWorth,
  actuals,
}: {
  goals: GoalRow[];
  suggestions: SuggestionRow[];
  suggestedBuffer: number;
  monthlyEssential: number;
  currentLiquid: number;
  netWorth: number;
  /** Savings rate over the last 90 days; net investing in the last completed month. */
  actuals: { savingsRate: number; investedLastMonth: number; lastMonthLabel: string };
}) {
  const supabase = createClient();
  const router = useRouter();

  const emergencyGoal = goals.find((g) => g.kind === "emergency_buffer");
  const netWorthGoals = goals.filter((g) => g.kind === "net_worth_target");
  const otherGoals = goals.filter((g) => g.kind !== "emergency_buffer" && g.kind !== "net_worth_target");
  const effectiveTarget = emergencyGoal?.target_value ?? suggestedBuffer;
  const monthsCovered = monthlyEssential > 0 ? currentLiquid / monthlyEssential : 0;
  const targetMonths = monthlyEssential > 0 ? effectiveTarget / monthlyEssential : 3;
  const progressPct = targetMonths > 0 ? Math.min(100, (monthsCovered / targetMonths) * 100) : 0;
  const bufferMet = effectiveTarget > 0 && currentLiquid >= effectiveTarget;
  const bufferMultiple = effectiveTarget > 0 ? currentLiquid / effectiveTarget : 0;

  const [editingBuffer, setEditingBuffer] = useState(false);
  const [bufferInput, setBufferInput] = useState(String(effectiveTarget));
  const [savingBuffer, setSavingBuffer] = useState(false);

  async function saveBuffer() {
    const value = parseFloat(bufferInput.replace(/[$,]/g, ""));
    if (Number.isNaN(value) || value <= 0) return;
    setSavingBuffer(true);
    if (emergencyGoal) {
      await supabase.from("goals").update({ target_value: value, suggested_value: suggestedBuffer }).eq("id", emergencyGoal.id);
    } else {
      await supabase
        .from("goals")
        .insert({ kind: "emergency_buffer", label: "Emergency buffer", target_value: value, suggested_value: suggestedBuffer });
    }
    setSavingBuffer(false);
    setEditingBuffer(false);
    void refreshAllPages();
    router.refresh();
  }

  async function resetBufferToSuggested() {
    setSavingBuffer(true);
    if (emergencyGoal) {
      await supabase.from("goals").update({ target_value: suggestedBuffer, suggested_value: suggestedBuffer }).eq("id", emergencyGoal.id);
    } else {
      await supabase
        .from("goals")
        .insert({ kind: "emergency_buffer", label: "Emergency buffer", target_value: suggestedBuffer, suggested_value: suggestedBuffer });
    }
    setSavingBuffer(false);
    void refreshAllPages();
    router.refresh();
  }

  const [newKind, setNewKind] = useState<GoalKind>("custom");
  const [newLabel, setNewLabel] = useState("");
  const [newTarget, setNewTarget] = useState("");
  const [newTargetDate, setNewTargetDate] = useState("");

  async function addGoal() {
    if (!newLabel.trim() || !newTarget.trim()) return;
    if (newKind === "net_worth_target" && !newTargetDate) return;
    const value = parseFloat(newTarget.replace(/[$,%]/g, ""));
    if (Number.isNaN(value)) return;
    await supabase.from("goals").insert({
      kind: newKind,
      label: newLabel.trim(),
      target_value: value,
      target_date: newKind === "net_worth_target" ? newTargetDate : null,
    });
    setNewLabel("");
    setNewTarget("");
    setNewTargetDate("");
    void refreshAllPages();
    router.refresh();
  }

  async function addSuggestionAsGoal(s: SuggestionRow) {
    await supabase.from("goals").insert({
      kind: "custom",
      label: s.title,
      target_value: s.suggested_target ?? 0,
    });
    void refreshAllPages();
    router.refresh();
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
      <Card>
        <div className="flex items-baseline justify-between">
          <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Emergency buffer</div>
          {!editingBuffer && (
            <button
              onClick={() => {
                setBufferInput(String(effectiveTarget));
                setEditingBuffer(true);
              }}
              className="text-[12px] text-accent font-semibold"
            >
              Edit target
            </button>
          )}
        </div>
        <p className="font-[var(--font-display)] italic text-2nd text-muted mt-1">
          Cash set aside for essentials (rent, utilities and other fixed costs)
          {monthlyEssential > 0 ? `, which run about ${formatUsd(monthlyEssential)}/mo` : ""}.
        </p>

        {editingBuffer ? (
          <div className="flex items-center gap-2 mt-3">
            <span className="text-[14px] text-muted">$</span>
            <input
              autoFocus
              value={bufferInput}
              onChange={(e) => setBufferInput(e.target.value)}
              className="rounded-xl border border-line bg-paper px-2.5 py-1.5 text-[14px] w-32"
            />
            <button onClick={saveBuffer} disabled={savingBuffer} className="text-[12px] text-accent font-semibold disabled:opacity-40">
              Save
            </button>
            <button onClick={() => setEditingBuffer(false)} className="text-[12px] text-muted">
              Cancel
            </button>
            {emergencyGoal && emergencyGoal.target_value !== suggestedBuffer && (
              <button onClick={resetBufferToSuggested} disabled={savingBuffer} className="text-[12px] text-muted underline">
                Reset to suggested (${suggestedBuffer.toLocaleString()})
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-baseline gap-2 mt-3 flex-wrap">
              <div className="font-[var(--font-display)] text-[27px] font-semibold tabular-nums">{formatUsd(currentLiquid)}</div>
              <div className="text-2nd text-muted">
                {bufferMet ? `${bufferMultiple.toFixed(1)}× your ${formatUsd(effectiveTarget)} target` : `of ${formatUsd(effectiveTarget)} target`}
                {monthlyEssential > 0 ? ` (${targetMonths.toFixed(1)} months of essentials)` : ""}
              </div>
            </div>
            <div className="w-full h-2 rounded-full bg-line overflow-hidden mt-2">
              <div className="h-full rounded-full grow-x" style={{ width: `${progressPct}%`, background: bufferMet ? "var(--good)" : "var(--accent)" }} />
            </div>
            <div className="text-2nd text-ink-secondary mt-1.5">
              {monthlyEssential <= 0 ? (
                "Not enough categorized essential spend yet to compute this"
              ) : bufferMet ? (
                <>
                  {formatUsd(currentLiquid - effectiveTarget)} above target.{" "}
                  <Link href="/budget" className="text-accent font-semibold underline decoration-dotted underline-offset-2">
                    Worth moving some to investing?
                  </Link>
                </>
              ) : (
                `${formatUsd(effectiveTarget - currentLiquid)} to go · ${monthsCovered.toFixed(1)} of ${targetMonths.toFixed(1)} months covered`
              )}
            </div>
          </>
        )}
      </Card>

      {netWorthGoals.map((g) => {
        const targetDate = g.target_date ? new Date(g.target_date + "T00:00:00") : null;
        const monthsLeft = targetDate ? monthsBetween(new Date(), targetDate) : null;
        const remaining = g.target_value - netWorth;
        const monthlyPace = monthsLeft && remaining > 0 ? remaining / monthsLeft : null;
        const pct = Math.min(100, Math.max(0, (netWorth / g.target_value) * 100));
        const passed = targetDate ? targetDate < new Date() : false;

        return (
          <Card key={g.id}>
            <div className="font-[var(--font-display)] text-[16.5px] font-semibold">{g.label}</div>
            <p className="font-[var(--font-display)] italic text-2nd text-muted mt-1">
              Recomputed against your actual current net worth every time you check. Not a plan projected once and
              left to go stale.
            </p>
            <div className="flex items-baseline gap-2 mt-3">
              <div className="font-[var(--font-display)] text-[27px] font-semibold tabular-nums">
                ${netWorth.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </div>
              <div className="text-2nd text-muted">
                of ${g.target_value.toLocaleString(undefined, { maximumFractionDigits: 0 })} by{" "}
                {targetDate?.toLocaleDateString("en-US", { month: "short", year: "numeric" })}
              </div>
            </div>
            <div className="w-full h-2 rounded-full bg-line overflow-hidden mt-2">
              <div className="h-full bg-accent rounded-full grow-x" style={{ width: `${pct}%` }} />
            </div>
            <div className="text-2nd text-ink-secondary mt-1.5">
              {passed
                ? "Target date has passed"
                : remaining <= 0
                  ? "Already there"
                  : monthlyPace != null
                    ? `~${formatUsd(monthlyPace)}/mo average growth to get there`
                    : ""}
            </div>
          </Card>
        );
      })}

      <Card>
        <div className="font-[var(--font-display)] text-[16.5px] font-semibold mb-1">Your goals</div>
        {otherGoals.length > 0 ? (
          <div className="flex flex-col">
            {otherGoals.map((g) => {
              // Savings rate and monthly investing have a real actual to measure against.
              const actual =
                g.kind === "savings_rate" ? actuals.savingsRate : g.kind === "monthly_investing" ? actuals.investedLastMonth : null;
              const fmtValue = (v: number) => (g.kind === "savings_rate" ? `${Math.round(v)}%` : formatUsd(v));
              const met = actual != null && actual >= g.target_value;
              const pct = actual != null && g.target_value > 0 ? Math.max(0, Math.min(100, (actual / g.target_value) * 100)) : 0;
              return (
                <div key={g.id} className="py-2.5 border-t border-line first:border-t-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold">{g.label}</div>
                      {g.label !== KIND_LABELS[g.kind] && <div className="text-[12px] text-muted">{KIND_LABELS[g.kind]}</div>}
                    </div>
                    <div className="text-[14px] tabular-nums shrink-0">
                      {actual != null ? (
                        <>
                          <b className={met ? "text-good" : "text-ink"}>{fmtValue(actual)}</b>
                          <span className="text-muted"> of {fmtValue(g.target_value)}</span>
                        </>
                      ) : (
                        fmtValue(g.target_value)
                      )}
                    </div>
                  </div>
                  {actual != null && (
                    <>
                      <div className="w-full h-1.5 rounded-full bg-line overflow-hidden mt-1.5">
                        <div className="h-full rounded-full grow-x" style={{ width: `${pct}%`, background: met ? "var(--good)" : "var(--accent)" }} />
                      </div>
                      <div className="text-[12px] text-muted mt-1">
                        {g.kind === "savings_rate" ? "last 90 days" : actuals.lastMonthLabel}
                        {met ? " · met" : ` · ${fmtValue(g.target_value - actual)} short`}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-2nd text-muted mb-2">No goals set yet. Add one below.</p>
        )}

        <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-line">
          <Select value={newKind} onChange={(e) => setNewKind(e.target.value as GoalKind)} className="w-auto">
            <option value="custom">Custom</option>
            <option value="savings_rate">Savings rate</option>
            <option value="monthly_investing">Monthly investing</option>
            <option value="net_worth_target">Net worth target</option>
          </Select>
          <input
            placeholder={newKind === "net_worth_target" ? "e.g. House down payment" : "Label"}
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            className="flex-1 min-w-[100px] rounded-xl border border-line bg-paper px-2.5 py-1.5 text-[14px]"
          />
          <input
            placeholder={newKind === "savings_rate" ? "e.g. 20" : newKind === "net_worth_target" ? "e.g. 300000" : "e.g. 500"}
            value={newTarget}
            onChange={(e) => setNewTarget(e.target.value)}
            className="rounded-xl border border-line bg-paper px-2.5 py-1.5 text-[14px] w-28"
          />
          {newKind === "net_worth_target" && (
            <DateInput value={newTargetDate} onChange={(e) => setNewTargetDate(e.target.value)} />
          )}
          <Button variant="primary" onClick={addGoal}>
            Add
          </Button>
        </div>
      </Card>

      <Card>
        <div className="flex items-start justify-between gap-4 mb-1">
          <div>
            <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Suggested goals</div>
            <p className="font-[var(--font-display)] italic text-2nd text-muted mt-1">
              Claude looks for categories that genuinely moved vs. their own trend, and recurring charges worth a
              second look. Never just &ldquo;this is your biggest category.&rdquo;
            </p>
          </div>
          <AnalyzeSpendingButton />
        </div>

        {suggestions.length > 0 ? (
          <div className="flex flex-col gap-2.5 mt-3">
            {suggestions.map((s) => (
              <div key={s.id} className="border-t border-line pt-2.5 first:border-t-0 first:pt-0 flex items-start justify-between gap-3">
                <div>
                  <div className="text-[14px] font-semibold">{s.title}</div>
                  <div className="text-2nd text-ink-secondary mt-0.5">{s.detail}</div>
                </div>
                <button onClick={() => addSuggestionAsGoal(s)} className="text-[12px] text-accent font-semibold whitespace-nowrap">
                  Add as goal
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-2nd text-muted mt-3">No suggestions yet. Click Analyze to check.</p>
        )}
      </Card>
    </div>
  );
}
