"use client";

import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

interface OptionData {
  value: string;
  label: string;
  disabled?: boolean;
}

// An <option> written as `{name} · {date}` has an array of children, not
// one string — flatten it so the custom list shows the text, not the value.
function nodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children);
  return "";
}

function extractOptions(children: ReactNode): OptionData[] {
  const opts: OptionData[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child) || child.type !== "option") return;
    const el = child as ReactElement<{ value?: string; disabled?: boolean; children?: ReactNode }>;
    const text = nodeText(el.props.children);
    opts.push({
      value: String(el.props.value ?? ""),
      label: text || String(el.props.value ?? ""),
      disabled: !!el.props.disabled,
    });
  });
  return opts;
}

const TRIGGER_CLASS =
  "w-full flex items-center justify-between gap-2 rounded-xl border border-line bg-surface text-ink text-[14px] pl-3 pr-2.5 py-2 cursor-pointer text-left focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] focus:border-accent";

/**
 * Two controls sharing one value/onChange contract, switched purely by CSS
 * breakpoint (no JS viewport detection, so no hydration mismatch): a plain
 * native <select> below `md` — the OS's own picker is the better experience
 * on a phone — and a theme-matched custom listbox at `md` and up, since a
 * native popup can never be restyled and that mismatch reads badly on a
 * larger screen where there's no mobile-picker upside to trade for it.
 */
const QUIET_TRIGGER_CLASS =
  "group w-full flex items-center gap-1 rounded-lg border border-transparent bg-transparent text-2nd leading-snug px-1.5 py-0.5 cursor-pointer text-left hover:border-line hover:bg-surface focus:outline-none focus-visible:border-accent focus-visible:bg-surface";

export function Select({
  className = "",
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  style,
  variant = "box",
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & {
  /**
   * "quiet": on desktop the value reads as plain text, and the box and
   * chevron appear only on hover or focus. For dense tables where a
   * bordered dropdown on every row is clutter. Phones keep the native select.
   */
  variant?: "box" | "quiet";
}) {
  const options = useMemo(() => extractOptions(children), [children]);
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(String(defaultValue ?? ""));
  const currentValue = isControlled ? String(value ?? "") : internalValue;
  const selected = options.find((o) => o.value === currentValue);

  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [coords, setCoords] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  function fireChange(next: string) {
    if (!isControlled) setInternalValue(next);
    onChange?.({ target: { value: next } } as unknown as ChangeEvent<HTMLSelectElement>);
  }

  function openPanel() {
    if (disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const PREFERRED_HEIGHT = 256; // matches the panel's old max-h-64
      const GAP = 4;
      const spaceBelow = window.innerHeight - rect.bottom - GAP;
      const spaceAbove = rect.top - GAP;
      // Flip upward only when there's genuinely more room that way — never
      // flip into an even tighter squeeze than staying put would've been.
      if (spaceBelow < PREFERRED_HEIGHT && spaceAbove > spaceBelow) {
        setCoords({ bottom: window.innerHeight - rect.top + GAP, left: rect.left, width: rect.width, maxHeight: Math.min(PREFERRED_HEIGHT, spaceAbove) });
      } else {
        setCoords({ top: rect.bottom + GAP, left: rect.left, width: rect.width, maxHeight: Math.min(PREFERRED_HEIGHT, spaceBelow) });
      }
    }
    const idx = options.findIndex((o) => o.value === currentValue);
    setHighlight(idx >= 0 ? idx : 0);
    setOpen(true);
  }

  function selectAt(idx: number) {
    const opt = options[idx];
    if (!opt || opt.disabled) return;
    fireChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  // Closing on scroll/resize rather than repositioning — this is a compact
  // filter control, not a long-lived panel, so losing an in-progress scroll
  // is an acceptable trade for not tracking a stale portal position.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (wrapperRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onScrollOrResize(e: Event) {
      // Scrolling the option list itself fires a capture-phase 'scroll' too
      // (target = the panel, not window) — only outside scroll should close.
      if (panelRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open]);

  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>(`[data-idx="${highlight}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, highlight]);

  function handleTriggerKeyDown(e: React.KeyboardEvent) {
    if (disabled) return;
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openPanel();
      return;
    }
  }

  function handlePanelKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((i) => {
        let next = i;
        do next = (next + 1) % options.length;
        while (options[next]?.disabled && next !== i);
        return next;
      });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((i) => {
        let next = i;
        do next = (next - 1 + options.length) % options.length;
        while (options[next]?.disabled && next !== i);
        return next;
      });
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      selectAt(highlight);
    }
  }

  return (
    <div ref={wrapperRef} className={`relative inline-block ${className}`}>
      {/* Native — mobile only */}
      <div className="relative md:hidden">
        <select
          {...rest}
          value={value}
          defaultValue={defaultValue}
          disabled={disabled}
          onChange={onChange}
          style={style}
          className="w-full appearance-none rounded-xl border border-line bg-surface text-ink text-[14px] pl-3 pr-8 py-2 cursor-pointer focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] focus:border-accent disabled:opacity-60"
        >
          {children}
        </select>
        <ChevronDown aria-hidden="true" size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
      </div>

      {/* Custom — desktop only */}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openPanel())}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="listbox"
        aria-label={rest["aria-label"] && `${rest["aria-label"]}: ${selected?.label ?? ""}`}
        aria-expanded={open}
        style={style}
        className={`hidden md:flex ${variant === "quiet" ? QUIET_TRIGGER_CLASS : TRIGGER_CLASS} disabled:opacity-60 disabled:cursor-not-allowed`}
      >
        <span className="truncate">{selected?.label ?? ""}</span>
        <ChevronDown
          aria-hidden="true"
          size={14}
          className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""} ${
            variant === "quiet" && !open ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" : ""
          }`}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            id={listboxId}
            tabIndex={-1}
            onKeyDown={handlePanelKeyDown}
            style={{
              position: "fixed",
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              minWidth: coords.width,
              maxHeight: coords.maxHeight,
            }}
            className="z-[70] overflow-y-auto rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] py-1"
            autoFocus
          >
            {options.map((opt, idx) => (
              <div
                key={opt.value + idx}
                data-idx={idx}
                role="option"
                aria-selected={opt.value === currentValue}
                onMouseEnter={() => setHighlight(idx)}
                onClick={() => selectAt(idx)}
                className={`px-3 py-1.5 text-[14px] truncate ${opt.disabled ? "text-muted cursor-not-allowed" : "cursor-pointer text-ink"} ${
                  idx === highlight && !opt.disabled ? "bg-[var(--accent-soft)] text-accent" : ""
                }`}
              >
                {opt.label}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
