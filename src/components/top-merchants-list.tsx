import { formatUsd } from "@/lib/format";

export interface MerchantTotal {
  name: string;
  total: number;
  count: number;
}

export function TopMerchantsList({ merchants, onSelect }: { merchants: MerchantTotal[]; onSelect?: (name: string) => void }) {
  const max = Math.max(1, ...merchants.map((m) => m.total));

  return (
    <div className="flex flex-col gap-2.5 mt-1">
      {merchants.map((m, i) => (
        <button
          type="button"
          key={m.name}
          onClick={onSelect ? () => onSelect(m.name) : undefined}
          disabled={!onSelect}
          title={onSelect ? "See these transactions" : undefined}
          className="grid grid-cols-[16px_minmax(0,1fr)_52px_56px] sm:grid-cols-[16px_minmax(0,15rem)_minmax(0,1fr)_64px] items-center gap-2.5 text-left rounded-md -mx-1.5 px-1.5 py-0.5 -my-0.5 enabled:hover:bg-surface-hover enabled:cursor-pointer"
        >
          <span className="text-cap text-muted font-mono tabular-nums">{i + 1}</span>
          <span className="text-2nd truncate">{m.name}</span>
          <div className="h-3.5 rounded bg-line overflow-hidden">
            <div
              className="h-full rounded-l bg-accent grow-x"
              style={{ width: `${(m.total / max) * 100}%`, animationDelay: `${i * 50}ms` }}
            />
          </div>
          <span className="text-cap font-mono tabular-nums text-right">{formatUsd(m.total)}</span>
        </button>
      ))}
      {merchants.length === 0 && <p className="text-xs text-muted">No spend recorded yet.</p>}
    </div>
  );
}
