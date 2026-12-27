"use client";

import { useState } from "react";
import { NavLink } from "@/components/nav-link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, TrendingUp, LineChart, Receipt, Settings, Target, ArrowLeftRight, Wallet, MoreHorizontal, Plane } from "lucide-react";

// `short` is the caption under the icon: a slot is ~57px on a phone, too
// narrow for "Investments" / "Transactions" at a readable size.
const PRIMARY = [
  { label: "Overview", short: "Overview", href: "/", icon: LayoutDashboard },
  { label: "Insights", short: "Insights", href: "/insights", icon: TrendingUp },
  { label: "Budget", short: "Budget", href: "/budget", icon: Wallet },
  { label: "Investments", short: "Invest", href: "/investments", icon: LineChart },
  { label: "Transactions", short: "Activity", href: "/transactions", icon: Receipt },
];

// Same relative order as the desktop sidebar's NAV, minus whichever of
// those five are already in PRIMARY.
const MORE = [
  { label: "Trips", href: "/trips", icon: Plane },
  { label: "IOUs", href: "/reconcile", icon: ArrowLeftRight },
  { label: "Goals", href: "/goals", icon: Target },
  { label: "Settings", href: "/settings", icon: Settings },
];

// PRIMARY's 5 slots plus one more for the "More" button itself.
const SLOT_COUNT = PRIMARY.length + 1;

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

// Mobile-only (md:hidden) floating pill nav — icon over a short label,
// translucent + blurred, floating a bit above the bottom edge rather
// than flush against it. Only 5 slots fit comfortably at this size, so the
// less-visited sections (Trips, IOUs, Goals) live behind the 6th "More"
// slot instead of a cramped 7-wide bar. The active slot's highlight is one
// shared element that slides between positions (iOS-style) instead of each
// icon independently popping its own background on and off.
export function BottomNav() {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = MORE.some((item) => isActive(pathname, item.href));

  const primaryIndex = PRIMARY.findIndex((item) => isActive(pathname, item.href));
  const activeSlot = primaryIndex !== -1 ? primaryIndex : moreActive ? PRIMARY.length : null;

  return (
    <nav
      className="md:hidden fixed bottom-4 left-4 right-4 z-40 bg-paper/55 backdrop-blur-md border border-line/70 rounded-full shadow-lg px-2 py-1.5"
      aria-label="Sections"
    >
      <div className="relative flex items-center">
        {activeSlot !== null && (
          <div
            className="absolute inset-y-0 rounded-full bg-[var(--accent-soft)] transition-[left] duration-300 ease-out"
            style={{ left: `calc(${activeSlot} * 100% / ${SLOT_COUNT})`, width: `calc(100% / ${SLOT_COUNT})` }}
            aria-hidden="true"
          />
        )}

        {PRIMARY.map((item) => {
          const Icon = item.icon;
          const active = isActive(pathname, item.href);
          return (
            <NavLink
              key={item.href}
              href={item.href}
              aria-label={item.label}
              className={`relative z-10 flex-1 flex flex-col items-center justify-center gap-0.5 h-12 rounded-full transition-colors ${
                active ? "text-accent" : "text-ink-secondary hover:text-ink"
              }`}
            >
              <Icon size={19} strokeWidth={active ? 2.25 : 1.75} />
              <span className={`text-axis leading-none ${active ? "font-semibold" : ""}`}>{item.short}</span>
            </NavLink>
          );
        })}

        <button
          onClick={() => setMoreOpen((v) => !v)}
          aria-label="More sections"
          className={`relative z-10 flex-1 flex flex-col items-center justify-center gap-0.5 h-12 rounded-full transition-colors ${
            moreOpen || moreActive ? "text-accent" : "text-ink-secondary hover:text-ink"
          }`}
        >
          <MoreHorizontal size={19} strokeWidth={moreOpen || moreActive ? 2.25 : 1.75} />
          <span className={`text-axis leading-none ${moreOpen || moreActive ? "font-semibold" : ""}`}>More</span>
        </button>

        {moreOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMoreOpen(false)} aria-hidden="true" />
            <div className="absolute right-1 bottom-[calc(100%+10px)] z-50 w-44 bg-surface border border-line rounded-2xl shadow-[var(--shadow-card)] p-2 flex flex-col gap-1">
              {MORE.map((item) => {
                const Icon = item.icon;
                const active = isActive(pathname, item.href);
                return (
                  <NavLink
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[14px] ${
                      active ? "bg-[var(--accent-soft)] text-accent font-semibold" : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
                    }`}
                  >
                    <Icon size={17} strokeWidth={active ? 2.25 : 1.75} />
                    {item.label}
                  </NavLink>
                );
              })}
            </div>
          </>
        )}
      </div>
    </nav>
  );
}
