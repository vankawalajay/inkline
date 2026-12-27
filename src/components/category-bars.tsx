import { formatUsd } from "@/lib/format";
import { DrillTrigger } from "@/components/drilldown";
import type { DrillFilter } from "@/lib/drilldown";

export interface CategoryAmount {
  name: string;
  amount: number;
  colorSlot: number;
  /** From the Budget tab, if the user has set one — rendered as a tick mark on the bar so an overshoot is visible at a glance. */
  budget?: number;
  /** Draws the bar as stacked parts (e.g. spread slices by category), with a small key under it. */
  segments?: { name: string; amount: number; colorSlot: number }[];
  /** Clicking the row lists these transactions. */
  drill?: DrillFilter;
}

function slotColor(slot: number): string {
  return slot > 0 ? `var(--cat-${slot})` : "var(--muted)";
}

export function CategoryBars({ items }: { items: CategoryAmount[] }) {
  const max = Math.max(1, ...items.map((c) => Math.max(c.amount, c.budget ?? 0)));

  return (
    <div className="flex flex-col gap-2.5 mt-3">
      {items.map((c, i) => (
        <Row key={c.name} drill={c.drill}>
          <div className="text-2nd text-ink-secondary truncate">{c.name}</div>
          <div className="relative h-4 rounded bg-line overflow-hidden">
            {c.segments ? (
              <div className="h-full flex grow-x" style={{ width: `${(c.amount / max) * 100}%`, animationDelay: `${i * 70}ms` }}>
                {c.segments.map((sg) => (
                  <div
                    key={sg.name}
                    className="h-full first:rounded-l"
                    style={{ width: `${(sg.amount / Math.max(1, c.amount)) * 100}%`, background: slotColor(sg.colorSlot) }}
                    title={`${sg.name}: ${formatUsd(sg.amount)}`}
                  />
                ))}
              </div>
            ) : (
              <div
                className="h-full rounded-l grow-x"
                style={{ width: `${(c.amount / max) * 100}%`, background: slotColor(c.colorSlot), animationDelay: `${i * 70}ms` }}
              />
            )}
            {c.budget != null && c.budget > 0 && (
              <div
                className="absolute inset-y-0 w-[2px] bg-[var(--ink)]"
                style={{ left: `${Math.min(100, (c.budget / max) * 100)}%` }}
                title={`Budget: ${formatUsd(c.budget)}`}
              />
            )}
          </div>
          <div className="font-mono text-xs text-right tabular-nums">{formatUsd(c.amount)}</div>
          {c.segments && c.segments.length > 0 && (
            <div className="col-start-2 col-span-2 flex flex-wrap gap-x-3 gap-y-0.5 text-cap text-muted">
              {c.segments.map((sg) => (
                <span key={sg.name} className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: slotColor(sg.colorSlot) }} />
                  {sg.name} <span className="font-mono tabular-nums">{formatUsd(sg.amount)}</span>
                </span>
              ))}
            </div>
          )}
        </Row>
      ))}
    </div>
  );
}

const ROW_CLASS = "grid grid-cols-[128px_1fr_62px] items-center gap-x-2.5 gap-y-1";

function Row({ drill, children }: { drill?: DrillFilter; children: React.ReactNode }) {
  if (!drill) return <div className={`${ROW_CLASS} w-full`}>{children}</div>;
  return (
    <DrillTrigger filter={drill} className={`${ROW_CLASS} w-[calc(100%+0.75rem)] rounded-md -mx-1.5 px-1.5 py-0.5 -my-0.5 hover:bg-surface-hover`}>
      {children}
    </DrillTrigger>
  );
}
