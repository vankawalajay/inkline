"use client";

import { useEffect, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { SignOutButton } from "@/components/sign-out-button";
import { useMobileActions } from "@/components/mobile-actions-context";

// Mobile-only top bar (md:hidden) — the sidebar's wordmark/theme/sign-out
// chrome plus the current page's sync actions (via MobileActionsProvider)
// collapse into one hamburger menu here, since there's no room for a sidebar
// on a phone width. Instagram-style: no solid background (just a blur, so
// content shows through), and hides on scroll-down / reappears on any
// scroll-up (not only at the very top) rather than staying pinned.
export function MobileTopBar({ userEmail }: { userEmail?: string | null }) {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(true);
  const lastScrollY = useRef(0);
  const actions = useMobileActions();

  useEffect(() => {
    lastScrollY.current = window.scrollY;
    function onScroll() {
      const y = window.scrollY;
      const goingDown = y > lastScrollY.current;
      setVisible(!goingDown || y < 40);
      lastScrollY.current = y;
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`md:hidden fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4 py-3.5 backdrop-blur-md transition-transform duration-300 ${
        visible ? "translate-y-0" : "-translate-y-full"
      }`}
    >
      <span className="font-[var(--font-display)] italic text-2xl font-semibold tracking-tight [text-shadow:0_1px_12px_var(--paper)]">
        Inkline<span className="text-accent">.</span>
      </span>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Close menu" : "Open menu"}
        className="w-12 h-12 flex items-center justify-center rounded-full text-ink-secondary hover:bg-surface-hover hover:text-ink"
      >
        {open ? <X size={26} /> : <Menu size={26} />}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="absolute right-4 top-[calc(100%+6px)] z-50 w-64 bg-surface border border-line rounded-2xl shadow-[var(--shadow-card)] p-3 flex flex-col gap-3">
            {actions && (
              // The sync-button components (SyncButton, etc.) right-align
              // their own button+status text via `items-end`/`text-right` —
              // correct when they sit at the end of a desktop header row,
              // wrong once stacked full-width in this menu. Override those
              // two utility classes specifically (higher-specificity
              // descendant selector, no !important needed) rather than
              // reaching into each button component.
              <div
                className="flex flex-col gap-2.5 pb-3 border-b border-line [&_.items-end]:items-stretch [&_.text-right]:text-left"
                onClick={() => setOpen(false)}
              >
                {actions}
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-muted truncate">{userEmail}</span>
              <div className="flex items-center gap-2 shrink-0">
                <ThemeToggle />
                <SignOutButton />
              </div>
            </div>
          </div>
        </>
      )}
    </header>
  );
}
