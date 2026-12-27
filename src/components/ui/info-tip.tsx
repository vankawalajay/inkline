"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A small ⓘ beside a title that opens the longer explanation on tap/click.
 * Page subtitles and card intros keep one plain line; the caveats, method
 * notes and "how this is computed" text that used to sit under them as
 * 2–7 lines of italic copy live here instead, so repeat visits don't pay
 * for text you only need once.
 */
export function InfoTip({
  children,
  label = "More about this",
  align = "start",
  className = "",
}: {
  children: ReactNode;
  label?: string;
  /** Which edge of the ⓘ the popover lines up with — "end" near the right edge of the screen. */
  align?: "start" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span ref={ref} className={`relative inline-flex align-middle ${className}`}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="ml-1.5 w-[18px] h-[18px] rounded-full border border-line-strong text-muted hover:text-ink hover:border-ink-secondary text-[11px] leading-none font-[var(--font-display)] font-semibold inline-flex items-center justify-center"
      >
        i
      </button>
      {open && (
        <span
          id={id}
          role="note"
          className={`absolute top-[calc(100%+6px)] ${align === "end" ? "right-0" : "left-0"} z-50 w-max max-w-[min(340px,calc(100vw-32px))] rounded-xl bg-ink text-paper text-cap leading-relaxed font-normal not-italic px-3 py-2.5 shadow-lg whitespace-normal text-left`}
        >
          {children}
        </span>
      )}
    </span>
  );
}
