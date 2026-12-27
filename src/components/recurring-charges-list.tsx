"use client";

import { useMemo, useState } from "react";
import type { RecurringCharge } from "@/lib/recurring-charges";

const PAGE_SIZE = 10;

export function RecurringChargesList({ charges, monthlyTotal }: { charges: RecurringCharge[]; monthlyTotal: number }) {
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(charges.length / PAGE_SIZE));
  const clampedPage = Math.min(page, pageCount - 1);
  const pageCharges = useMemo(
    () => charges.slice(clampedPage * PAGE_SIZE, clampedPage * PAGE_SIZE + PAGE_SIZE),
    [charges, clampedPage],
  );

  return (
    <div>
      <div className="flex justify-between items-baseline mb-1 pb-2.5 border-b border-line">
        <span className="text-xs text-ink-secondary">Estimated recurring monthly cost</span>
        <span className="font-mono tabular-nums text-[15px] font-semibold">${monthlyTotal.toLocaleString()}</span>
      </div>
      <p className="text-cap text-muted mb-2.5">The total only counts merchants seen 3+ times. Ones seen twice show &ldquo;Monthly?&rdquo; until a third charge confirms them.</p>
      {/* overflow-x-auto contains the scroll to this table specifically —
          without it, a long raw ACH descriptor in the Merchant column (e.g.
          "CITY POWER CO DES:BILLPAY ID:...") forces the table wider than
          the viewport, and that width leaks out to the whole page on
          mobile (throwing off the fixed bottom nav's own sizing too). */}
      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-2nd">
          <thead>
            <tr className="text-left text-muted uppercase tracking-wide text-axis">
              <th className="pb-2 pr-3">Merchant</th>
              <th className="pb-2 pr-3 hidden lg:table-cell w-[24%]">Account</th>
              <th className="pb-2 pr-3 w-[88px]">Cadence</th>
              <th className="pb-2 pr-3 text-right hidden md:table-cell w-[56px]">Seen</th>
              <th className="pb-2 text-right w-[92px]">Last amount</th>
            </tr>
          </thead>
          <tbody>
            {pageCharges.map((c) => {
              const confident = c.cadence === "Monthly" && c.count >= 3;
              return (
                <tr key={c.name + c.accountName} className="border-t border-line">
                  <td className="py-3 pr-3 min-w-0">
                    <div className="font-semibold truncate" title={c.name}>{c.name}</div>
                    <div className="text-cap text-muted truncate">
                      {c.categoryName}
                      <span className="lg:hidden">
                        {c.categoryName ? " · " : ""}
                        {c.accountName}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 pr-3 text-muted truncate hidden lg:table-cell">{c.accountName}</td>
                  <td className="py-3 pr-3">
                    <span
                      className={`text-axis px-1.5 py-0.5 rounded whitespace-nowrap ${
                        confident
                          ? "bg-[var(--accent-soft)] text-accent"
                          : c.cadence === "Monthly"
                            ? "border border-line text-ink-secondary"
                            : "text-muted"
                      }`}
                      title={c.cadence === "Monthly" && !confident ? "Only seen twice — not counted in the total yet" : undefined}
                    >
                      {c.cadence}
                      {c.cadence === "Monthly" && !confident ? "?" : ""}
                    </span>
                  </td>
                  <td className="py-3 pr-3 text-right text-muted hidden md:table-cell">{c.count}&times;</td>
                  <td className="py-3 text-right font-mono tabular-nums">${c.lastAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                </tr>
              );
            })}
            {charges.length === 0 && (
              <tr>
                <td colSpan={5} className="py-4 text-center text-muted">
                  Not enough history yet to detect recurring charges.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {pageCount > 1 && (
        <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-line">
          <span className="text-cap text-muted">
            {clampedPage * PAGE_SIZE + 1}–{Math.min(charges.length, (clampedPage + 1) * PAGE_SIZE)} of {charges.length}
          </span>
          <div className="flex gap-1.5">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={clampedPage === 0}
              className="px-2.5 py-1 text-cap font-semibold rounded-md border border-line text-ink-secondary hover:bg-surface-hover disabled:opacity-40 disabled:hover:bg-transparent"
            >
              Prev
            </button>
            <button
              onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
              disabled={clampedPage >= pageCount - 1}
              className="px-2.5 py-1 text-cap font-semibold rounded-md border border-line text-ink-secondary hover:bg-surface-hover disabled:opacity-40 disabled:hover:bg-transparent"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
