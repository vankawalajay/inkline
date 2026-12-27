import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { AnimatedNumber } from "@/components/ui/animated-number";

const TONE_CLASS = {
  neutral: "",
  good: "text-good",
  critical: "text-critical",
} as const;

// Replaces the 19 hand-rolled KPI blocks that used to repeat the same
// className strings across every page. Label is italic serif rather than
// uppercase-tracked sans — the uppercase-label treatment is one of the more
// recognizable generic-SaaS-dashboard defaults.
export function StatTile({
  label,
  value,
  caption,
  tone = "neutral",
  action,
  className = "",
  delta,
  deltaTone = "neutral",
}: {
  label: string;
  value: ReactNode;
  caption?: ReactNode;
  tone?: keyof typeof TONE_CLASS;
  action?: ReactNode;
  className?: string;
  delta?: ReactNode;
  deltaTone?: keyof typeof TONE_CLASS;
}) {
  return (
    <Card pad="tight" className={`!p-3 md:!p-4 ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="font-[var(--font-display)] italic text-cap md:text-2nd text-muted">{label}</div>
        {action}
      </div>
      <div className={`font-[var(--font-display)] text-[21px] md:text-[32px] font-semibold mt-1 md:mt-1.5 tabular-nums ${TONE_CLASS[tone]}`}>
        <AnimatedNumber value={value} />
      </div>
      {caption && <div className="text-cap md:text-2nd text-ink-secondary mt-0.5 md:mt-1">{caption}</div>}
      {delta && (
        <div className={`text-cap md:text-[12px] font-semibold mt-0.5 tabular-nums ${TONE_CLASS[deltaTone]}`}>{delta}</div>
      )}
    </Card>
  );
}
