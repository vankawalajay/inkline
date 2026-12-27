"use client";

import { useMemo, useState } from "react";
import { squarify, type TreemapItem } from "@/lib/treemap";

export interface TreemapCategory {
  name: string;
  colorSlot: number;
  total: number;
  merchants: { name: string; total: number }[];
}

const W = 600;
const H = 300;

export function SpendTreemap({
  categories,
  onDrill,
}: {
  categories: TreemapCategory[];
  /** Lists a category's transactions, or just one merchant's in it. */
  onDrill?: (category: string, merchant?: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const selectedCategory = categories.find((c) => c.name === selected) ?? null;

  const rects = useMemo(() => {
    if (!selectedCategory) {
      const items: (TreemapItem & { name: string; colorSlot: number })[] = categories.map((c) => ({
        id: c.name,
        value: c.total,
        name: c.name,
        colorSlot: c.colorSlot,
      }));
      return squarify(items, 0, 0, W, H);
    }
    const items: (TreemapItem & { name: string; colorSlot: number })[] = selectedCategory.merchants.map((m) => ({
      id: m.name,
      value: m.total,
      name: m.name,
      colorSlot: selectedCategory.colorSlot,
    }));
    return squarify(items, 0, 0, W, H);
  }, [categories, selectedCategory]);

  return (
    <div>
      <div className="flex items-center gap-1.5 mb-2 text-[12px]">
        <button
          onClick={() => setSelected(null)}
          className={selected ? "text-accent font-semibold underline" : "text-ink font-semibold"}
        >
          All categories
        </button>
        {selectedCategory && (
          <>
            <span className="text-muted">/</span>
            <span className="font-semibold">{selectedCategory.name}</span>
            {onDrill && (
              <button type="button" onClick={() => onDrill(selectedCategory.name)} className="ml-auto text-accent font-semibold hover:underline">
                See transactions
              </button>
            )}
          </>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full block rounded-lg overflow-hidden">
        {rects.map((r, i) => {
          const showLabel = r.w > 46 && r.h > 28;
          const opacity = selectedCategory ? 0.45 + (0.5 * (rects.length - i)) / rects.length : 0.85;
          return (
            <g
              key={r.item.id}
              onClick={() => (selectedCategory ? onDrill?.(selectedCategory.name, r.item.id) : setSelected(r.item.id))}
              className={selectedCategory && !onDrill ? "" : "cursor-pointer"}
              tabIndex={0}
            >
              <rect
                x={r.x}
                y={r.y}
                width={Math.max(0, r.w - 1.5)}
                height={Math.max(0, r.h - 1.5)}
                fill={`var(--cat-${r.item.colorSlot})`}
                opacity={opacity}
                rx={3}
                className="pop-scale"
                style={{ animationDelay: `${i * 45}ms` }}
              />
              {showLabel && (
                <>
                  <text x={r.x + 6} y={r.y + 15} fontSize={11} fontWeight={600} fill="white">
                    {r.item.name.length > (r.w / 6.5) ? r.item.name.slice(0, Math.floor(r.w / 6.5) - 1) + "…" : r.item.name}
                  </text>
                  <text x={r.x + 6} y={r.y + 29} fontSize={10.5} fill="white" opacity={0.9} className="font-mono">
                    ${r.item.value.toLocaleString()}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
