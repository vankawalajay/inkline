"use client";

import { useState, type ComponentProps } from "react";
import Link from "next/link";

/**
 * A main-navigation link that preloads its whole page once you show
 * intent: pointer over it, focus, or a finger touching it. Until then it
 * prefetches like any Link (for a dynamic page, only up to its loading
 * skeleton), so a screen full of tabs doesn't render every page on the
 * server up front. The full page loaded on intent is kept for 5 minutes
 * (staleTimes.static), so the tap that follows shows it right away.
 */
export function NavLink({ onPointerEnter, onTouchStart, onFocus, ...props }: ComponentProps<typeof Link>) {
  const [intent, setIntent] = useState(false);
  return (
    <Link
      {...props}
      prefetch={intent ? true : null}
      onPointerEnter={(e) => {
        setIntent(true);
        onPointerEnter?.(e);
      }}
      onTouchStart={(e) => {
        setIntent(true);
        onTouchStart?.(e);
      }}
      onFocus={(e) => {
        setIntent(true);
        onFocus?.(e);
      }}
    />
  );
}
