import { monthKeyLabel, type SpreadStillToCount } from "@/lib/budget-totals";
import { formatUsd } from "@/lib/format";

function money(v: number): string {
  return formatUsd(v);
}

function range(first: string, last: string): string {
  if (first === last) return monthKeyLabel(first);
  const [a, b] = [monthKeyLabel(first), monthKeyLabel(last)];
  return first.slice(0, 4) === last.slice(0, 4) ? `${a.slice(0, 3)}–${b}` : `${a}–${b}`;
}

/**
 * Money already paid that the budget will count in later months — said out
 * loud so a light month for the budget doesn't read as spare cash.
 */
export function SpreadStillToCountNote({ data, className = "" }: { data: SpreadStillToCount | null; className?: string }) {
  if (!data) return null;
  const shown = data.items.slice(0, 2);
  const rest = data.items.length - shown.length;
  return (
    <p
      className={`text-cap text-muted ${className}`}
      title={data.items.map((i) => `${i.name}: ${money(i.amount)} through ${monthKeyLabel(i.lastMonth)}`).join("\n")}
    >
      {money(data.total)} of spread payments still to count ({range(data.firstMonth, data.lastMonth)}):{" "}
      {shown.map((i) => `${i.name} ${money(i.amount)}`).join(", ")}
      {rest > 0 ? `, and ${rest} more` : ""}. Already paid, so it isn&rsquo;t money to spend.
    </p>
  );
}
