"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import {
  createCategory,
  deleteCategory,
  addMatchWord,
  removeMatchWord,
  updateCategoryKind,
  updateCategoryIrregular,
  updateCategoryTripEligible,
  updateCategoryColor,
} from "@/app/(dashboard)/settings/category-actions";
import { RowMenu, type RowMenuItem } from "@/components/ui/row-menu";
import { InfoTip } from "@/components/ui/info-tip";
import type { CategoryKind } from "@/lib/database.types";

export interface MatchWordRow {
  id: string;
  word: string;
}
export interface CategoryRow {
  id: string;
  name: string;
  color_slot: number;
  is_commitment: boolean;
  is_system: boolean;
  is_irregular: boolean;
  trip_eligible: boolean;
  kind: CategoryKind;
  matchWords: MatchWordRow[];
}

// Twelve colours (globals.css --cat-1…12). Slots 7–12 need the
// 20261219110000_twelve_category_colors migration; until it's applied the
// database refuses them and the row shows that error.
const COLOR_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** The first colour no category uses yet, else the least-used one. */
function freeColorSlot(categories: { color_slot: number }[]): number {
  const counts = new Map(COLOR_SLOTS.map((s) => [s, 0]));
  for (const c of categories) counts.set(c.color_slot, (counts.get(c.color_slot) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0])[0][0];
}

const KIND_LABELS: Record<CategoryKind, string> = {
  income: "Income",
  expense: "Expense",
  transfer: "Transfer",
  investment: "Investment",
};

// A category only says what money was for. Whether a row is a transfer or
// an investment move is its "Counts as" value on the Transactions page, so
// new categories are only ever spending or income.
const PICKABLE_KINDS: CategoryKind[] = ["expense", "income"];

function CategoryRowView({ category }: { category: CategoryRow }) {
  const router = useRouter();
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newWord, setNewWord] = useState("");
  const [wordBusy, setWordBusy] = useState(false);
  const [wordMessage, setWordMessage] = useState<string | null>(null);
  const [kindBusy, setKindBusy] = useState(false);
  const [irregularBusy, setIrregularBusy] = useState(false);
  const [tripBusy, setTripBusy] = useState(false);
  const [wordsOpen, setWordsOpen] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const [colorBusy, setColorBusy] = useState(false);

  async function handleColorChange(slot: number) {
    setColorBusy(true);
    setError(null);
    const result = await updateCategoryColor(category.id, slot);
    setColorBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't update this category");
      return;
    }
    router.refresh();
  }

  async function handleTripEligibleChange(checked: boolean) {
    setTripBusy(true);
    setError(null);
    const result = await updateCategoryTripEligible(category.id, checked);
    setTripBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't update this category");
      return;
    }
    router.refresh();
  }

  async function handleIrregularChange(checked: boolean) {
    setIrregularBusy(true);
    setError(null);
    const result = await updateCategoryIrregular(category.id, checked);
    setIrregularBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't update this category");
      return;
    }
    router.refresh();
  }

  async function handleKindChange(kind: CategoryKind) {
    setKindBusy(true);
    setError(null);
    const result = await updateCategoryKind(category.id, kind);
    setKindBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't update this category");
      return;
    }
    router.refresh();
  }

  async function handleDelete() {
    setBusy(true);
    setError(null);
    const result = await deleteCategory(category.id);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't delete this category");
      setDeleteConfirm(false);
      return;
    }
    router.refresh();
  }

  async function handleAddWord() {
    if (!newWord.trim()) return;
    setWordBusy(true);
    setWordMessage(null);
    const result = await addMatchWord(category.id, newWord);
    setWordBusy(false);
    if (!result.ok) {
      setWordMessage(result.error ?? "Couldn't add that word");
      return;
    }
    setNewWord("");
    setWordMessage(
      result.applied ? `Added — and applied to ${result.applied} existing transaction${result.applied === 1 ? "" : "s"}.` : "Added.",
    );
    router.refresh();
  }

  async function handleRemoveWord(wordId: string) {
    await removeMatchWord(wordId);
    router.refresh();
  }

  const kindLine = [
    category.is_system ? (category.kind === "expense" ? "Built-in" : `${KIND_LABELS[category.kind]} · built-in`) : KIND_LABELS[category.kind],
    category.is_commitment ? "Fixed" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Every setting lives in the ⋯ menu; the row only shows the flags that are on.
  const menu: RowMenuItem[] = [
    ...(!category.is_system
      ? PICKABLE_KINDS.filter((k) => k !== category.kind).map((k) => ({ label: `Make it ${KIND_LABELS[k].toLowerCase()}`, onSelect: () => handleKindChange(k) }))
      : []),
    ...(category.kind === "expense"
      ? [{ label: "Irregular (12-month average)", checked: category.is_irregular, onSelect: () => handleIrregularChange(!category.is_irregular) }]
      : []),
    ...(category.kind === "expense" && !category.is_commitment
      ? [{ label: "Attaches to trips", checked: category.trip_eligible, onSelect: () => handleTripEligibleChange(!category.trip_eligible) }]
      : []),
    { label: "Auto-file words…", onSelect: () => setWordsOpen((v) => !v) },
    ...(!category.is_system ? [{ label: "Delete…", danger: true, onSelect: () => setDeleteConfirm(true) }] : []),
  ];

  return (
    <div className="py-2 border-t border-line first:border-t-0">
      <div className="flex items-center gap-2">
        {/* Double-click (or Enter) the dot to pick a colour. The button is
            bigger than the dot so it's easy to hit; touch-manipulation keeps
            a double-tap from zooming the page on phones. */}
        <button
          type="button"
          onDoubleClick={() => setColorOpen((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setColorOpen((v) => !v);
            }
          }}
          title="Double-click to change colour"
          aria-label={`${category.name} colour, double-click to change`}
          aria-expanded={colorOpen}
          className="-m-1.5 p-1.5 rounded-full shrink-0 touch-manipulation cursor-pointer hover:bg-surface-hover"
        >
          <span className="block w-2.5 h-2.5 rounded-full" style={{ background: `var(--cat-${category.color_slot})` }} />
        </button>
        <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-[14px] font-semibold truncate">{category.name}</span>
          <span className="text-[12px] text-muted">{kindLine}</span>
          {category.kind === "expense" && category.is_irregular && (
            <span className={CHIP_STATIC} title="Lumpy spend (gifting, travel), averaged over 12 months">
              Irregular
            </span>
          )}
          {category.kind === "expense" && !category.is_commitment && category.trip_eligible && (
            <span className={CHIP_STATIC} title="Attaches to a trip automatically when it falls inside the trip's dates">
              Trip
            </span>
          )}
          {category.matchWords.length > 0 && (
            <button type="button" onClick={() => setWordsOpen((v) => !v)} aria-expanded={wordsOpen} className={`${CHIP_STATIC} hover:text-ink`}>
              {category.matchWords.length} word{category.matchWords.length === 1 ? "" : "s"}
            </button>
          )}
        </div>
        {deleteConfirm ? (
          <span className="flex items-center gap-2 shrink-0">
            <span className="text-[12px] text-critical">Delete {category.name}?</span>
            <button onClick={handleDelete} disabled={busy} className="text-[12px] font-semibold text-critical">
              Delete
            </button>
            <button onClick={() => setDeleteConfirm(false)} className="text-[12px] text-muted">
              Cancel
            </button>
          </span>
        ) : (
          <RowMenu items={menu} disabled={kindBusy || irregularBusy || tripBusy || colorBusy} label={`${category.name} settings`} />
        )}
      </div>
      {colorOpen && (
        <div className="mt-2 ml-4.5 pl-3 border-l border-line flex flex-wrap items-center gap-1.5">
          {COLOR_SLOTS.map((slot) => (
            <button
              key={slot}
              type="button"
              aria-label={`Colour ${slot}`}
              aria-pressed={category.color_slot === slot}
              disabled={colorBusy}
              onClick={() => handleColorChange(slot)}
              className={`w-6 h-6 rounded-full shrink-0 ${category.color_slot === slot ? "ring-2 ring-offset-2 ring-offset-surface ring-accent" : ""}`}
              style={{ background: `var(--cat-${slot})` }}
            />
          ))}
          <button type="button" onClick={() => setColorOpen(false)} className="text-[12px] text-muted ml-1">
            Done
          </button>
        </div>
      )}
      {error && <p className="text-[12px] text-critical mt-1">{error}</p>}

      {wordsOpen && (
        <div className="mt-2.5 ml-4.5 pl-3 border-l border-line">
          <p className="text-cap text-muted mb-2">
            Any uncategorized transaction whose merchant contains one of these words gets filed here automatically.
          </p>
          {category.matchWords.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {category.matchWords.map((w) => (
                <span key={w.id} className="flex items-center gap-1.5 text-[12px] px-2 py-1 rounded-full border border-line bg-paper">
                  {w.word}
                  <button
                    onClick={() => handleRemoveWord(w.id)}
                    aria-label={`Remove "${w.word}"`}
                    className="text-muted hover:text-critical leading-none"
                  >
                    &times;
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex gap-2 max-w-md">
            <input
              value={newWord}
              onChange={(e) => setNewWord(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddWord();
                }
              }}
              placeholder="e.g. netflix"
              className="flex-1 min-w-0 rounded-lg border border-line bg-paper px-2.5 py-1.5 text-2nd"
            />
            <Button size="sm" onClick={handleAddWord} disabled={wordBusy || !newWord.trim()}>
              {wordBusy ? "Adding…" : "Add"}
            </Button>
          </div>
          {wordMessage && <p className="text-cap text-ink-secondary mt-1.5">{wordMessage}</p>}
        </div>
      )}
    </div>
  );
}

const CHIP_STATIC = "text-[11px] px-1.5 py-0.5 rounded-md border border-line text-ink-secondary shrink-0";

export function CategoriesManager({ categories }: { categories: CategoryRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [colorSlot, setColorSlot] = useState(() => freeColorSlot(categories));
  const [isCommitment, setIsCommitment] = useState(false);
  const [isIrregular, setIsIrregular] = useState(false);
  const [kind, setKind] = useState<CategoryKind>("expense");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sorted = [...categories].sort((a, b) => {
    if (a.is_system !== b.is_system) return a.is_system ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  async function handleCreate() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const result = await createCategory(name, colorSlot, isCommitment, kind, isIrregular);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't create this category");
      return;
    }
    setName("");
    setIsCommitment(false);
    setIsIrregular(false);
    setColorSlot(freeColorSlot([...categories, { color_slot: colorSlot }]));
    setKind("expense");
    router.refresh();
  }

  return (
    <section className="flex flex-col gap-5">
      <div>
        <h2 className="font-[var(--font-display)] text-[20px] font-semibold tracking-tight">Categories</h2>
        <p className="font-[var(--font-display)] italic text-muted text-2nd mt-0.5 max-w-2xl">
          Your categories. Double-click a dot to change its colour; ⋯ holds the rest.
          <InfoTip label="About categories" className="ml-1">
            Add your own categories and teach any of them to auto-file transactions by word. Irregular: lumpy spend,
            averaged over 12 months. Attaches to trips: joins a trip automatically when it falls inside the
            trip&rsquo;s dates. Built-in categories power Splitwise reconciliation and transfer detection, so those
            can&rsquo;t be deleted. Double-click a colour dot to change its colour.
          </InfoTip>
        </p>
      </div>

      <Card>
        <div className="flex flex-col gap-3 pb-4 mb-1 border-b border-line">
          <h3 className="text-2nd font-semibold text-ink-secondary">Add a category</h3>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              placeholder="New category, e.g. Pet care"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full sm:flex-1 rounded-xl border border-line bg-paper px-3 py-2 text-[14px]"
            />
            <Button variant="primary" onClick={handleCreate} disabled={busy || !name.trim()} className="w-full sm:w-auto shrink-0">
              {busy ? "Adding…" : "Add"}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {COLOR_SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  aria-label={`Color ${slot}`}
                  onClick={() => setColorSlot(slot)}
                  className={`w-6 h-6 rounded-full transition-transform shrink-0 ${colorSlot === slot ? "ring-2 ring-offset-2 ring-offset-surface ring-accent scale-110" : ""}`}
                  style={{ background: `var(--cat-${slot})` }}
                />
              ))}
            </div>
            <Select value={kind} onChange={(e) => setKind(e.target.value as CategoryKind)} className="w-auto max-w-[160px]">
              {PICKABLE_KINDS.map((v) => [v, KIND_LABELS[v]] as const).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </Select>
            {kind === "expense" && (
              <>
                <label className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
                  <input type="checkbox" checked={isCommitment} onChange={(e) => setIsCommitment(e.target.checked)} />
                  Fixed commitment
                </label>
                <label className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
                  <input type="checkbox" checked={isIrregular} onChange={(e) => setIsIrregular(e.target.checked)} />
                  Irregular
                </label>
              </>
            )}
          </div>
          {error && <p className="text-2nd text-critical">{error}</p>}
        </div>

        <div className="flex flex-col">
          {sorted.map((c) => (
            <CategoryRowView key={c.id} category={c} />
          ))}
        </div>
      </Card>
    </section>
  );
}
