"use client";

import { useEffect, useRef, useState } from "react";
import { useMediaQuery } from "@/lib/use-browser-state";

const NUM_RE = /-?[\d,]+(\.\d+)?/;

interface NumParts {
  prefix: string;
  suffix: string;
  num: number;
  decimals: number;
  hasCommas: boolean;
}

function parseValue(s: string): NumParts | null {
  const m = NUM_RE.exec(s);
  if (!m) return null;
  const numStr = m[0];
  return {
    prefix: s.slice(0, m.index),
    suffix: s.slice(m.index + numStr.length),
    num: parseFloat(numStr.replace(/,/g, "")),
    decimals: m[1] ? m[1].length - 1 : 0,
    hasCommas: numStr.includes(","),
  };
}

function formatNum(n: number, decimals: number, hasCommas: boolean): string {
  const fixed = n.toFixed(decimals);
  if (!hasCommas) return fixed;
  const [int, dec] = fixed.split(".");
  const withCommas = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return dec ? `${withCommas}.${dec}` : withCommas;
}

/**
 * Ticks a KPI's numeric portion up (or down) from its previous displayed
 * value to a new one — first mount ticks from 0. Only strings with an
 * extractable number animate ("$1,234", "-36%", "12.6 mo"); anything else
 * ("Settled up", "Not connected") just renders as-is. Respects
 * prefers-reduced-motion by skipping straight to the final value.
 */
export function AnimatedNumber({ value, duration = 500 }: { value: React.ReactNode; duration?: number }) {
  const strValue = typeof value === "string" ? value : null;
  const parsed = strValue ? parseValue(strValue) : null;
  const [display, setDisplay] = useState(strValue ?? "");
  const fromRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  useEffect(() => {
    if (!parsed) return;
    if (reducedMotion) {
      fromRef.current = parsed.num;
      return;
    }
    const to = parsed.num;
    // First mount only: start close to the final value instead of 0, so a
    // large KPI (net worth, etc.) doesn't count through its whole range —
    // just enough of a run-up to still read as "counting". Later value
    // changes (period nav) tween from the real previous displayed number.
    const from = fromRef.current ?? to * 0.8;
    const start = performance.now();
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);

    function tick(now: number) {
      const t = Math.min(1, (now - start) / duration);
      // Ease-out: fast at the start, crawling in at the end.
      const eased = 1 - Math.pow(1 - t, 4);
      const current = from + (to - from) * eased;
      setDisplay(`${parsed!.prefix}${formatNum(current, parsed!.decimals, parsed!.hasCommas)}${parsed!.suffix}`);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        fromRef.current = to;
        rafRef.current = null;
      }
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
    // Only the string form of `value` should retrigger the tween.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strValue, duration, reducedMotion]);

  if (!parsed || reducedMotion) return <>{value}</>;
  return <>{display}</>;
}
