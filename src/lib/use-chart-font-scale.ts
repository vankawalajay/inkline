"use client";

import { useEffect, useRef, useState } from "react";
import { useMediaQuery } from "@/lib/use-browser-state";

// These charts are SVGs scaled to fill their container's width via viewBox
// (not fixed pixel dimensions) — a fontSize written in viewBox units renders
// at a different real pixel size depending on how wide the container
// actually is. A value tuned to look right on a ~650px desktop card renders
// tiny on a ~340px phone width, and a static "make it bigger on mobile"
// guess only holds for one specific viewport. This measures the real
// rendered width via ResizeObserver and returns the viewBox-unit fontSize
// that lands at a fixed target pixel size at ANY width — phone, tablet, or
// a resized desktop window alike.
export function useChartFontScale(viewBoxWidth: number, targetPx: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Before the first measurement, fall back to treating viewBox units as
  // roughly 1:1 with real pixels — true on a typical desktop card width,
  // which is what these charts were originally tuned against.
  const scale = width > 0 ? width / viewBoxWidth : 1;
  const fontSize = targetPx / scale;

  return { ref, fontSize };
}

// A chart's SVG scales to fill its container's width via viewBox, so on a
// phone-width card the same fixed viewBox height renders visibly shorter
// too (the whole thing shrinks proportionally) — a chart tuned to look
// right at a ~570px desktop card width reads as a flat, squished sliver at
// a ~340px phone width. Widening the viewBox height specifically on mobile
// (see PLOT_H_MOBILE-style constants at each chart's call site) restores a
// comparable real on-screen height instead of a proportional shrink.
export function useIsMobile(breakpointPx = 767): boolean {
  return useMediaQuery(`(max-width: ${breakpointPx}px)`);
}
