"use client";

import { useState, type ReactNode } from "react";
import { Menu, X } from "lucide-react";
import { useSetMobileActions } from "@/components/mobile-actions-context";

/**
 * Wraps a page header's sync/manage buttons — collapsed into a hamburger
 * menu on BOTH desktop and mobile now (desktop used to show these inline;
 * a header full of buttons on every data page added up to more chrome than
 * the actions were worth). `status` (e.g. <ConnectionsStatus />) renders
 * pinned above `children` inside the same menu on both breakpoints, so
 * "is SimpleFIN/Splitwise/Claude actually still running" is always one
 * click away, not just tucked into one page.
 */
export function PageActions({ children, status, className = "" }: { children?: ReactNode; status?: ReactNode; className?: string }) {
  const content = (
    <>
      {status && <div className="pb-2.5 mb-0.5 border-b border-line">{status}</div>}
      {children}
    </>
  );
  useSetMobileActions(content);

  const [open, setOpen] = useState(false);

  return (
    <div className={`relative hidden md:block ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Close menu" : "Open menu"}
        aria-expanded={open}
        className="w-10 h-10 flex items-center justify-center rounded-xl border border-line bg-surface text-ink-secondary hover:bg-surface-hover hover:text-ink"
      >
        {open ? <X size={18} /> : <Menu size={18} />}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            className="absolute right-0 top-[calc(100%+6px)] z-50 w-72 bg-surface border border-line rounded-2xl shadow-[var(--shadow-card)] p-3 flex flex-col gap-2.5"
            onClick={() => setOpen(false)}
          >
            {content}
          </div>
        </>
      )}
    </div>
  );
}
