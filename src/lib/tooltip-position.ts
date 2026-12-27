// A tooltip centered on its anchor point overflows the viewport once the
// anchor sits within ~15% of either edge — most visible on narrow (mobile)
// widths, where a chart's rightmost point (today, the latest value) is
// exactly where users hover most. Anchoring to the near edge instead of
// centering there keeps the tooltip on-screen without needing to measure
// its actual rendered pixel width.
export function edgeAwareTranslateX(fraction: number): string {
  if (fraction <= 0.15) return "0%";
  if (fraction >= 0.85) return "-100%";
  return "-50%";
}
