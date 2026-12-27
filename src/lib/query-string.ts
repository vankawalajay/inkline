/**
 * Applies filter/pagination updates to the current URL search params.
 * A null value deletes that key (clears the filter); anything else sets it.
 * Shared by the filter bar and pagination controls so both build query
 * strings the same way.
 */
export function buildSearchParams(current: URLSearchParams, updates: Record<string, string | null>): string {
  const next = new URLSearchParams(current);
  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === "") next.delete(key);
    else next.set(key, value);
  }
  return next.toString();
}
