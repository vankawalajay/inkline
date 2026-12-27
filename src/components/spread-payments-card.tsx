"use client";

import { useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { monthKeyLabel, type SpreadScheduleItem } from "@/lib/budget-totals";
import { formatUsd } from "@/lib/format";

// Spread payments as a slice timeline: every payment is a row of month
// blocks on one shared month axis, so you can see at a glance how far
// through each one you are and when each runs out. Solid = counted in a
// past month, outlined = this month's slice, tinted = still to count.

const MONTH_LETTER = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthIndex(key: string): number {
  const [y, m] = key.split("-").map(Number);
  return y * 12 + (m - 1);
}

function keyOfIndex(i: number): string {
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

function money(n: number, cents = false): string {
  return formatUsd(n, { cents });
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTH_SHORT[m - 1]} ${d}, ${y}`;
}

export function SpreadPaymentsCard({ items, activeMonthKey }: { items: SpreadScheduleItem[]; activeMonthKey: string }) {
  const [hover, setHover] = useState<{ id: string; month: number } | null>(null);
  if (items.length === 0) return null;

  const first = Math.min(...items.map((i) => monthIndex(i.startMonth)));
  const last = Math.max(...items.map((i) => monthIndex(i.endMonth)));
  const now = monthIndex(activeMonthKey);
  const columns = last - first + 1;
  const cols = Array.from({ length: columns }, (_, k) => first + k);
  // Every month gets a letter up to two years; past that, every third.
  const labelEvery = columns > 24 ? 3 : 1;

  const total = items.reduce((s, i) => s + i.total, 0);
  const thisMonth = items.reduce((s, i) => s + i.thisMonth, 0);
  const remaining = items.reduce((s, i) => s + i.remaining, 0);
  const grid = { display: "grid", gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, columnGap: 2 } as const;

  return (
    <Card>
      <div className="flex items-center justify-between">
        <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Spread payments</div>
        <Link href="/budget" className="text-2nd text-accent font-semibold">
          Budget &rarr;
        </Link>
      </div>
      <div className="font-[var(--font-display)] italic text-2nd text-muted">Paid once, counted toward the budget a slice a month</div>

      <div className="grid grid-cols-3 gap-2 mt-3">
        {[
          { label: "Total spread", value: money(total) },
          { label: `${MONTH_SHORT[now % 12]} slice`, value: money(thisMonth) },
          { label: "Still to count", value: money(remaining) },
        ].map((f) => (
          <div key={f.label} className="rounded-xl bg-[var(--surface-hover)] px-2.5 py-2">
            <div className="text-cap text-muted">{f.label}</div>
            <div className="font-mono tabular-nums text-[16px] font-semibold">{f.value}</div>
          </div>
        ))}
      </div>

      {/* Month axis, shared by every row below. */}
      <div className="mt-4" style={grid} aria-hidden="true">
        {cols.map((c) => {
          const isNow = c === now;
          const isJan = c % 12 === 0;
          const show = isNow || isJan || (c - first) % labelEvery === 0;
          return (
            <div key={c} className="text-center leading-none">
              <div className={`text-[9.5px] ${isNow ? "text-accent font-bold" : "text-muted"}`}>{show ? MONTH_LETTER[c % 12] : ""}</div>
              <div className="text-[8.5px] text-muted h-2.5 mt-0.5">{isJan || c === first ? `'${String(Math.floor(c / 12)).slice(2)}` : ""}</div>
            </div>
          );
        })}
      </div>

      <ul className="flex flex-col mt-1">
        {items.map((item) => {
          const start = monthIndex(item.startMonth);
          const end = monthIndex(item.endMonth);
          const hovered = hover?.id === item.id ? hover.month : null;
          return (
            <li key={item.id} className="py-2 border-t border-line first:border-t-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[14px] font-semibold truncate" title={item.name}>
                  {item.name}
                </span>
                <span className="font-mono tabular-nums text-2nd shrink-0">{money(item.total, true)}</span>
              </div>
              <div className="mt-1.5" style={grid} onMouseLeave={() => setHover(null)}>
                {cols.map((c) => {
                  if (c < start || c > end) return <div key={c} />;
                  const state = c < now ? "counted" : c === now ? "now" : "ahead";
                  return (
                    <div
                      key={c}
                      onMouseEnter={() => setHover({ id: item.id, month: c })}
                      className="h-3 rounded-[3px] cursor-default transition-transform"
                      style={{
                        background: state === "ahead" ? "var(--accent-soft)" : "var(--accent)",
                        opacity: state === "counted" ? 0.55 : 1,
                        outline: state === "now" ? "2px solid var(--accent)" : undefined,
                        outlineOffset: state === "now" ? 1.5 : undefined,
                        transform: hovered === c ? "scaleY(1.35)" : undefined,
                      }}
                      aria-label={`${monthKeyLabel(keyOfIndex(c))}: ${money(item.monthly, true)}`}
                    />
                  );
                })}
              </div>
              <div className="flex justify-between gap-3 mt-1.5 text-cap text-muted tabular-nums">
                <span className="truncate">
                  {shortDate(item.startDate)} &rarr; {monthKeyLabel(item.endMonth)} · {item.months} mo
                </span>
                <span className="shrink-0">
                  {hovered != null ? (
                    <>
                      {monthKeyLabel(keyOfIndex(hovered))}: <b className="text-ink-secondary">{money(item.monthly, true)}</b>
                      {hovered < now ? " counted" : hovered === now ? " this month" : " to count"}
                    </>
                  ) : item.thisMonth > 0 ? (
                    <>
                      <b className="text-ink-secondary">{money(item.thisMonth, true)}</b> this month
                    </>
                  ) : (
                    `${money(item.monthly, true)}/mo`
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 pt-2.5 border-t border-line text-cap text-muted">
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-2.5 rounded-[3px] bg-accent opacity-55" aria-hidden="true" /> Counted
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-2.5 rounded-[3px] bg-accent outline-2 outline-accent outline-offset-1" aria-hidden="true" /> This month
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-2.5 rounded-[3px] bg-[var(--accent-soft)]" aria-hidden="true" /> Still to count
        </span>
      </div>
    </Card>
  );
}
