import type { ButtonHTMLAttributes } from "react";

const VARIANT_CLASS = {
  primary: "bg-accent text-paper",
  secondary: "border border-line bg-surface text-ink",
} as const;

// Replaces the two button className strings that were hand-copied verbatim
// across sync-button.tsx, splitwise-sync-button.tsx, ticker-price-sync-
// button.tsx, fx-rate-sync-button.tsx, analyze-spending-button.tsx, and
// several page files.
export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANT_CLASS; size?: "sm" | "md" }) {
  const sizeClass = size === "sm" ? "text-2nd px-3 py-1.5" : "text-[14px] px-4 py-2";
  return (
    <button
      className={`rounded-xl font-semibold disabled:opacity-60 transition-colors ${VARIANT_CLASS[variant]} ${sizeClass} ${className}`}
      {...props}
    />
  );
}
