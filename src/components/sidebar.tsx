"use client";

import { useRootAttribute } from "@/lib/use-browser-state";
import { NavLink } from "@/components/nav-link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  TrendingUp,
  Wallet,
  LineChart,
  Target,
  ArrowLeftRight,
  Receipt,
  Settings,
  ChevronLeft,
  ChevronRight,
  Plane,
} from "lucide-react";
import { SignOutButton } from "@/components/sign-out-button";
import { ThemeToggle } from "@/components/theme-toggle";

const NAV = [
  { label: "Overview", href: "/", icon: LayoutDashboard },
  { label: "Insights", href: "/insights", icon: TrendingUp },
  { label: "Budget", href: "/budget", icon: Wallet },
  { label: "Investments", href: "/investments", icon: LineChart },
  { label: "Transactions", href: "/transactions", icon: Receipt },
  { label: "Trips", href: "/trips", icon: Plane },
  { label: "IOUs", href: "/reconcile", icon: ArrowLeftRight },
  { label: "Goals", href: "/goals", icon: Target },
  { label: "Settings", href: "/settings", icon: Settings },
];

const STORAGE_KEY = "inkline:sidebar-collapsed";

// Determines its own active tab from the URL now that it lives in a shared
// layout — a fixed prop can't say which of several pages is "current" when
// the same Sidebar instance persists across all of them without remounting.
export function Sidebar({ userEmail }: { userEmail?: string | null }) {
  const pathname = usePathname();
  // Set before the first paint by the script in app/layout.tsx: a saved
  // choice wins, otherwise collapsed on tablet widths.
  const collapsed = useRootAttribute("data-sidebar-collapsed") === "1";

  function toggle() {
    const next = collapsed ? "0" : "1";
    localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.setAttribute("data-sidebar-collapsed", next);
  }

  return (
    <nav
      className={`${collapsed ? "w-[68px]" : "w-[220px]"} shrink-0 fixed left-0 top-0 h-screen z-30 border-r border-line px-3 py-5 hidden md:flex md:flex-col gap-6 bg-paper transition-[width] duration-150`}
      aria-label="Sections"
    >
      <div className={`px-1.5 flex items-center gap-1 ${collapsed ? "flex-col" : "justify-between"}`}>
        {!collapsed && (
          <span className="font-[var(--font-display)] italic text-xl font-semibold tracking-tight">
            Inkline<span className="text-accent">.</span>
          </span>
        )}
        <div className={`flex items-center gap-1 ${collapsed ? "flex-col" : ""}`}>
          <ThemeToggle />
          <button
            onClick={toggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-muted hover:bg-surface-hover hover:text-ink shrink-0"
          >
            {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        {NAV.map((item) => {
          const Icon = item.icon;
          const isActive = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <NavLink
              key={item.label}
              href={item.href}
              title={collapsed ? item.label : undefined}
              className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[14.5px] transition-colors ${
                collapsed ? "justify-center" : ""
              } ${isActive ? "bg-[var(--accent-soft)] text-accent font-semibold" : "text-ink-secondary hover:bg-surface-hover hover:text-ink"}`}
            >
              <Icon size={18} strokeWidth={isActive ? 2.25 : 1.75} className="shrink-0" />
              {!collapsed && item.label}
            </NavLink>
          );
        })}
      </div>

      <div className={`mt-auto pt-3 border-t border-line text-[12px] text-muted flex flex-col gap-2 ${collapsed ? "items-center" : ""}`}>
        {!collapsed && <span className="truncate">{userEmail}</span>}
        <SignOutButton compact={collapsed} />
      </div>
    </nav>
  );
}
