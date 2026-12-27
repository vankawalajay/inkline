/** A pulsing placeholder block — composed into page-shaped skeletons for loading.tsx files. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-[var(--line)] ${className}`} />;
}

/** Generic "a header + a row of KPI tiles + a couple of big card blocks" shape — close enough to every dashboard page that one skeleton covers all of them without needing a bespoke layout per route. */
export function PageSkeleton({ kpiCount = 0 }: { kpiCount?: number }) {
  return (
    <div className="px-8 pt-6 pb-10">
      <Skeleton className="h-7 w-48 mb-2" />
      <Skeleton className="h-4 w-96 max-w-full mb-6" />

      {kpiCount > 0 && (
        <div className="grid gap-3.5 mb-3.5" style={{ gridTemplateColumns: `repeat(${kpiCount}, minmax(0, 1fr))` }}>
          {Array.from({ length: kpiCount }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
      )}

      <div className="flex flex-col gap-3.5">
        <Skeleton className="h-64 rounded-2xl" />
        <div className="grid grid-cols-2 gap-3.5">
          <Skeleton className="h-48 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    </div>
  );
}
