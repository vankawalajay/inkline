"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buildSearchParams } from "@/lib/query-string";

export function Pagination({
  page,
  totalPages,
  totalCount,
  pageSize,
}: {
  page: number;
  totalPages: number;
  totalCount: number;
  pageSize: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  if (totalCount === 0) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(totalCount, page * pageSize);

  function go(next: number) {
    const qs = buildSearchParams(searchParams, { page: next <= 1 ? null : String(next) });
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  return (
    <div className="flex items-center justify-between text-2nd text-ink-secondary">
      <span>
        {start.toLocaleString()}&ndash;{end.toLocaleString()} of {totalCount.toLocaleString()}
      </span>
      <div className="flex items-center gap-1">
        <button
          onClick={() => go(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
          className="w-7 h-7 flex items-center justify-center rounded-lg border border-line disabled:opacity-40 hover:bg-surface-hover"
        >
          <ChevronLeft size={15} />
        </button>
        <span className="px-2 tabular-nums">
          Page {page} of {totalPages}
        </span>
        <button
          onClick={() => go(page + 1)}
          disabled={page >= totalPages}
          aria-label="Next page"
          className="w-7 h-7 flex items-center justify-center rounded-lg border border-line disabled:opacity-40 hover:bg-surface-hover"
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
