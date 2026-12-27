import type { SplitwiseFriendBalance } from "@/lib/splitwise";
import { Card } from "@/components/ui/card";

// High enough that a personal friend list (a few dozen at most) never hits
// it in practice — the cap exists to protect against a pathological case,
// not to hide real data the card has room for.
const MAX_ROWS = 40;

export function SplitwiseBalancesSummary({ balances }: { balances: SplitwiseFriendBalance[] }) {
  const nonzero = balances.filter((b) => b.amount !== 0);

  if (nonzero.length === 0) {
    return (
      <Card>
        <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Balances</div>
        <p className="text-2nd text-muted mt-2">Settled up. Nobody owes anybody right now.</p>
      </Card>
    );
  }

  const sorted = [...nonzero].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  const shown = sorted.slice(0, MAX_ROWS);
  const rest = sorted.length - shown.length;
  const max = Math.max(1, ...sorted.map((b) => Math.abs(b.amount)));

  return (
    <Card>
      <div className="font-[var(--font-display)] text-[16.5px] font-semibold">By friend</div>
      <div className="font-[var(--font-display)] italic text-2nd text-muted mb-1">Live from Splitwise</div>

      <div className="flex gap-3.5 mt-3 mb-2">
        <div className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
          <span className="w-2.5 h-2.5 rounded-sm bg-good" />
          Owed to you
        </div>
        <div className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
          <span className="w-2.5 h-2.5 rounded-sm bg-critical" />
          You owe
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {shown.map((b, i) => {
          const pct = (Math.abs(b.amount) / max) * 50;
          return (
            <div key={b.id} className="grid grid-cols-[104px_1fr_66px] items-center gap-2.5">
              <div className="text-2nd text-ink-secondary truncate">{b.name}</div>
              <div className="relative h-4 rounded-full bg-line overflow-hidden">
                <div className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
                {b.amount > 0 ? (
                  <div
                    className="absolute inset-y-0 left-1/2 rounded-r-full grow-x"
                    style={{ width: `${pct}%`, background: "var(--good)", animationDelay: `${i * 60}ms` }}
                  />
                ) : (
                  <div
                    className="absolute inset-y-0 right-1/2 rounded-l-full grow-x-right"
                    style={{ width: `${pct}%`, background: "var(--critical)", animationDelay: `${i * 60}ms` }}
                  />
                )}
              </div>
              <div className="font-mono text-2nd text-right tabular-nums">
                ${Math.abs(b.amount).toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </div>
            </div>
          );
        })}
      </div>

      {rest > 0 && <div className="text-[12px] text-muted mt-2">+{rest} more on Splitwise</div>}
    </Card>
  );
}
