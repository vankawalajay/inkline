"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";

const WEEKDAY_LABELS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTH_LABELS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toISODate(y: number, m: number, d: number): string {
  return `${y}-${pad2(m + 1)}-${pad2(d)}`;
}

// Parsed as plain y/m/d components, never through `new Date(iso)` — that
// path reads a date-only string as UTC midnight and can display a day off
// depending on the browser's local timezone.
function parseISODate(iso: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) };
}

function formatDisplay(iso: string): string {
  const parsed = parseISODate(iso);
  if (!parsed) return "";
  return `${MONTH_LABELS[parsed.m].slice(0, 3)} ${parsed.d}, ${parsed.y}`;
}

const TRIGGER_CLASS =
  "w-full flex items-center justify-between gap-2 rounded-xl border border-line bg-surface text-[14px] pl-3 pr-2.5 py-2 cursor-pointer text-left focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] focus:border-accent";

/**
 * Same native-mobile/custom-desktop split as ui/select.tsx: a plain native
 * <input type="date"> below `md` (the OS's own date picker is the better
 * experience on a phone), a theme-matched calendar popover at `md` and up.
 */
export function DateInput({
  className = "",
  value,
  onChange,
  disabled,
  ...rest
}: InputHTMLAttributes<HTMLInputElement>) {
  const isoValue = typeof value === "string" ? value : "";
  const selected = useMemo(() => parseISODate(isoValue), [isoValue]);
  const today = useMemo(() => {
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth(), d: now.getDate() };
  }, []);

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState((selected ?? today).y);
  const [viewMonth, setViewMonth] = useState((selected ?? today).m);
  const [coords, setCoords] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  function fireChange(iso: string) {
    onChange?.({ target: { value: iso } } as unknown as ChangeEvent<HTMLInputElement>);
  }

  function openPanel() {
    if (disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const PANEL_HEIGHT = 320; // fixed-size calendar grid, doesn't scroll
      const GAP = 4;
      const spaceBelow = window.innerHeight - rect.bottom - GAP;
      const spaceAbove = rect.top - GAP;
      if (spaceBelow < PANEL_HEIGHT && spaceAbove > spaceBelow) {
        setCoords({ bottom: window.innerHeight - rect.top + GAP, left: rect.left });
      } else {
        setCoords({ top: rect.bottom + GAP, left: rect.left });
      }
    }
    const base = selected ?? today;
    setViewYear(base.y);
    setViewMonth(base.m);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (wrapperRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onScrollOrResize(e: Event) {
      if (panelRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open]);

  function shiftMonth(delta: number) {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    setViewMonth(m);
    setViewYear(y);
  }

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const cells: (number | null)[] = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  return (
    <div ref={wrapperRef} className={`relative inline-block ${className}`}>
      {/* Native — mobile only */}
      <input
        type="date"
        value={value}
        onChange={onChange}
        disabled={disabled}
        {...rest}
        className="md:hidden w-full rounded-xl border border-line bg-surface text-ink text-[14px] px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] focus:border-accent disabled:opacity-60"
      />

      {/* Custom — desktop only */}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openPanel())}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`hidden md:flex ${TRIGGER_CLASS} disabled:opacity-60 disabled:cursor-not-allowed`}
      >
        <span className={isoValue ? "text-ink" : "text-muted"}>{isoValue ? formatDisplay(isoValue) : "mm/dd/yyyy"}</span>
        <CalendarIcon aria-hidden="true" size={14} className="shrink-0 text-muted" />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={panelRef}
            style={{ position: "fixed", top: coords.top, bottom: coords.bottom, left: coords.left }}
            className="z-50 w-64 rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] p-3"
          >
            <div className="flex items-center justify-between mb-2">
              <button type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month" className="w-6 h-6 flex items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-ink">
                <ChevronLeft size={14} />
              </button>
              <span className="text-2nd font-semibold">
                {MONTH_LABELS[viewMonth]} {viewYear}
              </span>
              <button type="button" onClick={() => shiftMonth(1)} aria-label="Next month" className="w-6 h-6 flex items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-ink">
                <ChevronRight size={14} />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-0.5 text-center">
              {WEEKDAY_LABELS.map((w) => (
                <div key={w} className="text-axis text-muted py-1">
                  {w}
                </div>
              ))}
              {cells.map((day, idx) => {
                if (day === null) return <div key={`b${idx}`} />;
                const isSelected = selected && selected.y === viewYear && selected.m === viewMonth && selected.d === day;
                const isToday = today.y === viewYear && today.m === viewMonth && today.d === day;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => {
                      fireChange(toISODate(viewYear, viewMonth, day));
                      setOpen(false);
                    }}
                    className={`w-8 h-8 rounded-lg text-2nd tabular-nums ${
                      isSelected
                        ? "bg-accent text-paper font-semibold"
                        : isToday
                          ? "border border-accent text-accent"
                          : "text-ink hover:bg-surface-hover"
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>

            {isoValue && (
              <button
                type="button"
                onClick={() => {
                  fireChange("");
                  setOpen(false);
                }}
                className="mt-2 text-[12px] text-muted hover:text-critical underline"
              >
                Clear
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
