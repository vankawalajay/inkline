"use client";

import { ChevronUp, ChevronDown } from "lucide-react";
import type { InputHTMLAttributes } from "react";

// Native number-input spinner arrows are unstyleable, theme-mismatched
// browser chrome — this hides them (globals.css .no-native-spinner) and
// draws a themed pair of step buttons in their place. Value stays a plain
// string (like every other numeric field in this app — see
// DollarSyncField in budget-dashboard.tsx), so callers keep doing their
// own parsing on submit rather than this component silently coercing
// "" to 0 mid-typing.
export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  className = "",
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "min" | "max" | "step"> & {
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  function bump(delta: number) {
    const next = (Number(value) || 0) + delta;
    const clamped = min != null && next < min ? min : max != null && next > max ? max : next;
    // Round to the step's own precision so repeated 0.1 bumps don't drift
    // into 33.099999999999994-style floating point noise.
    const decimals = String(step).split(".")[1]?.length ?? 0;
    onChange(clamped.toFixed(decimals));
  }

  return (
    <div className={`relative inline-flex items-stretch ${className}`}>
      <input
        type="number"
        inputMode="decimal"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
        className="no-native-spinner w-full rounded-xl border border-line bg-paper pl-3 pr-6 py-2 text-[14px] tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] focus:border-accent"
      />
      <div className="absolute right-1 top-1/2 -translate-y-1/2 flex flex-col">
        <button
          type="button"
          tabIndex={-1}
          aria-label="Increase"
          onClick={() => bump(step)}
          className="w-4 h-[11px] flex items-center justify-center rounded-sm text-muted hover:text-accent hover:bg-[var(--accent-soft)]"
        >
          <ChevronUp size={11} strokeWidth={2.5} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Decrease"
          onClick={() => bump(-step)}
          className="w-4 h-[11px] flex items-center justify-center rounded-sm text-muted hover:text-accent hover:bg-[var(--accent-soft)]"
        >
          <ChevronDown size={11} strokeWidth={2.5} />
        </button>
      </div>
    </div>
  );
}
