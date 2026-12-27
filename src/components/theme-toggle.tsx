"use client";

import { Sun, Moon } from "lucide-react";
import { useMediaQuery, useRootAttribute } from "@/lib/use-browser-state";

const STORAGE_KEY = "inkline:theme";

export function ThemeToggle() {
  // The saved choice, or the device's own setting when there isn't one.
  const chosen = useRootAttribute("data-theme");
  const deviceIsDark = useMediaQuery("(prefers-color-scheme: dark)");
  const theme = chosen ?? (deviceIsDark ? "dark" : "light");

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.setAttribute("data-theme", next);
  }

  return (
    <button
      onClick={toggle}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Light mode" : "Dark mode"}
      className="w-7 h-7 flex items-center justify-center rounded-lg text-muted hover:bg-surface-hover hover:text-ink shrink-0"
    >
      {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
    </button>
  );
}
