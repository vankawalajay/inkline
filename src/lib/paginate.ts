/**
 * A single Supabase `.select()` caps out at the project's default row limit
 * (1000) regardless of how much actually matches the filter — a year of
 * transactions across several synced + backfilled accounts blows past that
 * easily. With an ascending sort the overflow silently drops the NEWEST
 * rows, not the oldest, which is the worse failure mode: no error, just a
 * quietly-truncated "recent" window feeding charts or AI analysis.
 */
export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  pageSize = 1000,
  /** Pages requested at once. A few years of data fits in one round of 3; a short page ends it, so at most a couple of requests come back empty. */
  pagesPerRound = 3,
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  for (;;) {
    const round = await Promise.all(
      Array.from({ length: pagesPerRound }, (_, i) => fetchPage(from + i * pageSize, from + (i + 1) * pageSize - 1)),
    );
    for (const { data, error } of round) {
      if (error || !data) return rows;
      rows.push(...data);
      if (data.length < pageSize) return rows;
    }
    from += pagesPerRound * pageSize;
  }
}
