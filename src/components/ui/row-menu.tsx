"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";

export interface RowMenuItem {
  label: string;
  onSelect: () => void;
  /** Shows a ✓ — for on/off settings listed in the menu. */
  checked?: boolean;
  /** Destructive (Delete): red, and set apart at the bottom. */
  danger?: boolean;
}

/**
 * A ⋯ button that opens a small menu of row actions, so a row shows its
 * state instead of a strip of always-visible buttons. Portaled with fixed
 * positioning so a scrolling or overflow-hidden parent can't clip it.
 */
export function RowMenu({ items, disabled, label = "More actions" }: { items: RowMenuItem[]; disabled?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(e: MouseEvent) {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onScroll(e: Event) {
      if (menuRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  function toggle() {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      const right = Math.max(8, window.innerWidth - r.right);
      setPos(window.innerHeight - r.bottom > 300 ? { top: r.bottom + 4, right } : { bottom: window.innerHeight - r.top + 4, right });
    }
    setOpen((v) => !v);
  }

  const regular = items.filter((i) => !i.danger);
  const danger = items.filter((i) => i.danger);

  const itemButton = (item: RowMenuItem) => (
    <button
      key={item.label}
      type="button"
      role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={item.checked}
      onClick={() => {
        setOpen(false);
        item.onSelect();
      }}
      className={`flex items-center justify-between gap-4 text-left text-2nd px-3 py-2 rounded-lg hover:bg-surface-hover focus:bg-surface-hover focus:outline-none ${
        item.danger ? "text-critical" : "text-ink"
      }`}
    >
      {item.label}
      {item.checked && <span className="text-accent font-semibold">✓</span>}
    </button>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        disabled={disabled}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`w-8 h-8 inline-flex items-center justify-center rounded-lg border transition-colors disabled:opacity-40 ${
          open ? "border-line bg-surface-hover text-ink" : "border-transparent text-ink-secondary hover:border-line hover:bg-surface-hover hover:text-ink"
        }`}
      >
        <MoreHorizontal size={16} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ position: "fixed", top: pos.top, bottom: pos.bottom, right: pos.right }}
            className="z-50 min-w-[210px] bg-surface border border-line rounded-xl shadow-[var(--shadow-card)] p-1 flex flex-col"
          >
            {regular.map(itemButton)}
            {danger.length > 0 && regular.length > 0 && <div className="my-1 border-t border-line" />}
            {danger.map(itemButton)}
          </div>,
          document.body,
        )}
    </>
  );
}
