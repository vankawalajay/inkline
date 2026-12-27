"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import {
  amortizeTransaction,
  bulkApplyCategoryByMerchant,
  countUncategorizedByMerchant,
  fetchSplitwiseRowDetail,
  markTransactionSplit,
  removeAmortization,
  removeTransactionSplit,
  renameAndCategorize,
  setSplitwiseCategoryMapping,
  setTransactionEffectiveDate,
  setFlow,
  unlinkSplitwiseMatch,
  updateTransactionCategory,
  updateTransactionSplit,
  type SplitwiseRowDetail,
} from "@/app/(dashboard)/transactions/actions";
import { addTransactionToTrip, removeTransactionFromTrip } from "@/app/(dashboard)/trips/actions";
import { confirmMatch, rejectMatch } from "@/app/(dashboard)/reconcile/actions";
import { formatTripDates } from "@/lib/trips";
import { FLOW_LABELS, FLOWS, flowBadge, flowOf, isCashFlow, one, type Flow } from "@/lib/tx-helpers";
import { Select } from "@/components/ui/select";
import { SplitAmountFields } from "@/components/split-amount-fields";
import { formatUsd } from "@/lib/format";

/** Money that moved between your own accounts (or into investments) — never spending or income. */
const MOVED_FLOWS = new Set<Flow>(["transfer", "card_payment", "invest_in", "invest_out"]);

/** What a row can be set to by hand. "Covered" only comes from a Splitwise match or a split. */
const PICKABLE_FLOWS = FLOWS.filter((f) => f !== "covered");

function shortDate(s: string): string {
  return parseLocalDate(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function dollars(v: number): string {
  return formatUsd(Math.abs(v), { cents: true });
}

// `new Date("2026-08-14")` parses a date-only string as UTC midnight, then
// .toLocaleDateString() renders it back in the browser's local timezone —
// west of UTC, that can display the day before the real posted date.
// Parsing the string's own y/m/d sidesteps the round-trip entirely.
function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

interface Category {
  id: string;
  name: string;
  color_slot: number;
  excludes_from_cashflow?: boolean;
  kind?: string;
}

// Transfers, Loan, Reimbursement, Settle-up, Splitwise covered, Split
// expense — these are bookkeeping artifacts the app assigns itself
// (setFlow, mark_transaction_split, confirm_splitwise_match), never a
// real answer to "what did you spend this on." Keeping them out of every
// "classify this transaction" picker keeps that list meaningful for actual
// categorization instead of mixing spend categories with plumbing.
function classifiable(categories: Category[]): Category[] {
  return categories.filter((c) => c.kind !== "transfer");
}

// Reimbursement and Splitwise covered are real, everyday manual
// classifications — a friend Zelles you back informally, or you know a
// charge is Splitwise-covered before any automated match exists yet — not
// pure bookkeeping plumbing like Transfers/Loan/Settle-up/Split expense,
// which are only ever assigned by a specific automated flow
// (mark_transfers / confirm_splitwise_match / the split panel) and would
// get out of sync with that flow's own state if hand-picked instead.
const MANUALLY_ASSIGNABLE_TRANSFER_CATEGORIES = new Set(["Reimbursement", "Splitwise covered"]);

function pickableCategories(categories: Category[]): Category[] {
  return categories.filter((c) => c.kind !== "transfer" || MANUALLY_ASSIGNABLE_TRANSFER_CATEGORIES.has(c.name));
}

// A row already carrying a system/transfer-kind category not in the
// pickable set above (e.g. Transfers) still needs that category rendered
// as the select's current value. Without it, the <select>'s value matches
// no <option>, and the browser silently falls back to the first one
// ("Uncategorized") — making an already-categorized row look like it lost
// its category, even though nothing in the database changed. Only affects
// the two selects that display a row's OWN current category; the
// Splitwise remap and split-category pickers are choosing a category
// fresh for something else and should stay classifiable()-only.
function categoryOptionsFor(categories: Category[], current: Category | null): Category[] {
  const base = pickableCategories(categories);
  if (current && !base.some((c) => c.id === current.id)) return [...base, current];
  return base;
}

interface TransactionRow {
  id: string;
  posted_date: string;
  effective_date?: string | null;
  merchant: string;
  display_name: string | null;
  amount: number;
  account_id: string | null;
  source: string;
  /** How the row counts — see flowOf() in tx-helpers. */
  flow?: string | null;
  flow_source?: string | null;
  flow_reason?: string | null;
  transfer_partner_id?: string | null;
  is_pending?: boolean;
  category_id: string | null;
  linked_transaction_id?: string | null;
  splitwise_total?: number | null;
  split_total_amount?: number | null;
  note?: string | null;
  category: Category | Category[] | null;
  account: AccountRef | AccountRef[] | null;
  /** A possible transfer with more than one candidate for its other side. */
  flow_review?: boolean | null;
  /** Budget-only spreading (an insurance payment covering six months, say) — see applyAmortizations() in budget-totals.ts. Never affects the real transaction itself. */
  amortization?: { months: number } | { months: number }[] | null;
  /** On a business trip — left out of regular spending. */
  is_reimbursable?: boolean;
  trip_links?: { trip_id: string; status: string }[] | null;
}

interface AccountRef {
  name: string;
  type?: string;
}

/** The other leg of a matched transfer — folded into this row by filter_transactions_v2. */
export interface PartnerLeg {
  id: string;
  posted_date: string;
  amount: number;
  flow: string | null;
  account: AccountRef | AccountRef[] | null;
}

/** The real card charge a share row (Splitwise or a split) stands in for. */
export interface CoveredCharge {
  id: string;
  posted_date: string;
  amount: number;
  merchant: string;
  linked_transaction_id: string | null;
  account: AccountRef | AccountRef[] | null;
}

/** A Splitwise entry that might be this row, waiting for a yes/no. */
export interface PendingSuggestion {
  id: string;
  transaction_id: string;
  splitwise_description: string;
  splitwise_date: string;
  counterparty: string | null;
  splitwise_amount: number;
  match_type: string;
}

interface Related {
  partner: PartnerLeg | null;
  coveredCharge: CoveredCharge | null;
  suggestion: PendingSuggestion | null;
  /** Keep this row on screen even after a refresh filters it out (see TransactionsTable). */
  pin?: (t: TransactionRow) => void;
  unpin?: (id: string) => void;
}

export interface TripOption {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  kind: string;
}

// Two presentations (a dense table for desktop, stacked cards for mobile)
// share one row's worth of interactive state via this hook rather than
// duplicating the rename/category/transfer/Splitwise logic in both places.
// Both are always mounted (toggled with hidden/md:* classes, not JS), so
// each keeps its own independent instance of this state — fine, since only
// one is ever visible/interactive at a given breakpoint.
function useTransactionRow(t: TransactionRow, categories: Category[], trips: TripOption[], rel: Related) {
  const [pending, startTransition] = useTransition();
  const [showBulkPrompt, setShowBulkPrompt] = useState(false);
  const [bulkCandidateCount, setBulkCandidateCount] = useState(0);
  const [bulkDone, setBulkDone] = useState<number | null>(null);
  // Tracks the just-picked category independent of `t`, since `t` is a
  // server-rendered prop that won't reflect this change until the
  // revalidated page comes back — bulk-apply needs the value NOW.
  const [pendingCategoryId, setPendingCategoryId] = useState(t.category_id);
  const [renaming, setRenaming] = useState(false);
  const [nameInput, setNameInput] = useState(t.display_name ?? "");
  const [renameNote, setRenameNote] = useState<string | null>(null);
  const category = one(t.category);
  const account = one(t.account);

  const [swExpanded, setSwExpanded] = useState(false);
  const [swDetail, setSwDetail] = useState<SplitwiseRowDetail | undefined>(undefined);
  const [swPending, startSwTransition] = useTransition();
  const [swRemapApplied, setSwRemapApplied] = useState<number | null>(null);
  const [swUnlinked, setSwUnlinked] = useState(false);

  const kind = splitwiseKind(t);

  // The table only ever holds one page of transactions, so "how many other
  // rows share this merchant and are still uncategorized" can't be computed
  // client-side from props anymore — asked of the server, right after a
  // category is picked, same as the Splitwise detail panel's lazy fetch.
  function handleCategoryChange(categoryId: string) {
    const resolved = categoryId || null;
    setPendingCategoryId(resolved);
    // Pinned first, synchronously: filtered to Uncategorized, the refresh
    // this save triggers drops the row, and with it the bulk prompt below.
    if (resolved) rel.pin?.(t);
    startTransition(async () => {
      await updateTransactionCategory(t.id, resolved);
      if (resolved) {
        const count = await countUncategorizedByMerchant(t.merchant, t.id);
        if (count > 0) {
          setBulkCandidateCount(count);
          setShowBulkPrompt(true);
        } else {
          rel.unpin?.(t.id);
        }
      }
    });
  }

  function handleBulkApply() {
    if (!pendingCategoryId) return;
    startTransition(async () => {
      const count = await bulkApplyCategoryByMerchant(t.merchant, pendingCategoryId);
      setBulkDone(count);
      setShowBulkPrompt(false);
      // Long enough to read "Applied to N rows" before the row lets go.
      setTimeout(() => rel.unpin?.(t.id), 2500);
    });
  }

  function handleBulkDismiss() {
    setShowBulkPrompt(false);
    rel.unpin?.(t.id);
  }

  const moved = MOVED_FLOWS.has(flowOf(t));
  const { partner, coveredCharge, suggestion } = rel;

  // A share row (from Splitwise, or a split's "your share" row) is the one
  // that counts; the card charge it covers is folded into it.
  const isShareRow = t.account_id == null && (t.source === "splitwise" || t.flow_reason === "split" || t.split_total_amount != null);
  const hasDetail = partner != null || isShareRow;

  const [flowExpanded, setFlowExpanded] = useState(false);
  const [detailExpanded, setDetailExpanded] = useState(false);

  // Automatic (null) hands the row back to classify_flows(); anything else
  // sticks through every future sync.
  function handleSetFlow(flow: Flow | null) {
    startTransition(async () => {
      await setFlow(t.id, flow);
      setFlowExpanded(false);
    });
  }

  // "Not a transfer" has to be explicit (spending/income), or the next sync
  // would just pair it again. setFlow() releases the other leg too.
  function handleNotTransfer() {
    const onCard = one(t.account)?.type === "credit_card";
    handleSetFlow(t.amount < 0 ? "spend" : onCard ? "refund" : "income");
  }

  function handleDetailToggle() {
    const next = !detailExpanded;
    setDetailExpanded(next);
    if (next && t.source === "splitwise" && swDetail === undefined) {
      startSwTransition(async () => setSwDetail(await fetchSplitwiseRowDetail(t.id)));
    }
  }

  const [suggestionState, setSuggestionState] = useState<"confirmed" | "rejected" | null>(null);
  const [suggestionPending, startSuggestionTransition] = useTransition();

  function handleSuggestion(confirm: boolean) {
    if (!suggestion) return;
    startSuggestionTransition(async () => {
      await (confirm ? confirmMatch(suggestion.id) : rejectMatch(suggestion.id));
      setSuggestionState(confirm ? "confirmed" : "rejected");
    });
  }

  function startRenaming() {
    setNameInput(t.display_name ?? t.merchant);
    setRenameNote(null);
    setRenaming(true);
  }

  function commitRename() {
    const trimmed = nameInput.trim();
    setRenaming(false);
    if (!trimmed || trimmed === (t.display_name ?? t.merchant)) return;
    if (!pendingCategoryId) {
      setRenameNote("Pick a category first, then double-click the name to try again.");
      return;
    }
    startTransition(async () => {
      const applied = await renameAndCategorize(t.id, pendingCategoryId, trimmed);
      setRenameNote(`Saved. This exact account + amount will use this name automatically (${applied} rows updated).`);
    });
  }

  function handleSwToggle() {
    const next = !swExpanded;
    setSwExpanded(next);
    if (next && swDetail === undefined) {
      startSwTransition(async () => {
        const detail = await fetchSplitwiseRowDetail(t.id);
        setSwDetail(detail);
      });
    }
  }

  // On a share row the confirmed match lives on the covered card charge,
  // so that's the row to unlink.
  function handleUnlink() {
    const target = isShareRow && coveredCharge ? coveredCharge.id : t.id;
    startSwTransition(async () => {
      await unlinkSplitwiseMatch(target);
      setSwUnlinked(true);
    });
  }

  function handleRemap(categoryId: string) {
    if (!categoryId || swDetail?.kind !== "materialized" || !swDetail.splitwiseCategoryName) return;
    startSwTransition(async () => {
      const count = await setSplitwiseCategoryMapping(swDetail.splitwiseCategoryName!, categoryId);
      setSwRemapApplied(count);
    });
  }

  // Available regardless of whether Splitwise is connected at all — gated
  // purely on whether THIS row is already claimed by something else (a
  // confirmed Splitwise match, an existing manual split, income, or a
  // transfer). split_total_amount == null excludes a row that IS ITSELF
  // already someone's net share — without it, "Mark as split" would offer
  // to split an already-split row.
  const canSplit =
    t.amount < 0 && !moved && t.source !== "splitwise" && t.linked_transaction_id == null && t.split_total_amount == null;
  // The row carrying the real, counted amount for a split — editing/
  // removing a split happens from here, never from the original row (which
  // is hidden from the list entirely once superseded — see
  // isSupersededHidden in TransactionsTable). Everything the edit panel
  // needs (current amount, category, the original total) is already on
  // this row's own props, so unlike the old design there's nothing to
  // fetch before it can render. (The original row is folded into this one
  // server-side by filter_transactions_v2.)
  const isSplitShare = t.split_total_amount != null;

  const [splitExpanded, setSplitExpanded] = useState(false);
  const [splitPending, startSplitTransition] = useTransition();

  // While actively composing a new split, the row's own category picker
  // becomes moot — mark_transaction_split() immediately overwrites this
  // row's category to "Split expense" the moment "Split it" is clicked,
  // regardless of what's chosen here. Disabling it (rather than leaving
  // two seemingly-independent dropdowns visible) makes it clear the real
  // category choice now lives in the split panel below.
  const categoryLockedBySplit = canSplit && splitExpanded;

  function handleSplitToggle() {
    setSplitExpanded((v) => !v);
  }

  function handleMarkSplit(shareAmount: number, categoryId: string | null) {
    startSplitTransition(async () => {
      await markTransactionSplit(t.id, shareAmount, categoryId);
      setSplitExpanded(false);
    });
  }

  function handleUpdateSplit(shareAmount: number, categoryId: string | null) {
    startSplitTransition(async () => {
      await updateTransactionSplit(t.id, shareAmount, categoryId);
      setSplitExpanded(false);
    });
  }

  function handleRemoveSplit() {
    startSplitTransition(async () => {
      await removeTransactionSplit(t.id);
      setSplitExpanded(false);
    });
  }

  // Budget-only "spread this over N months" (an insurance payment covering six
  // months, say) — never touches the real transaction, only what
  // buildExpenseCategoryBudgets() counts toward each month's budget. Any
  // real expense can be marked, independent of transfer/split state —
  // unlike those, it's not "claiming" the row for anything else.
  const amortization = one(t.amortization);
  const [amortizeExpanded, setAmortizeExpanded] = useState(false);
  const [amortizeInput, setAmortizeInput] = useState(String(amortization?.months ?? 6));
  const [amortizePending, startAmortizeTransition] = useTransition();

  function handleAmortizeToggle() {
    setAmortizeInput(String(amortization?.months ?? 6));
    setAmortizeExpanded((v) => !v);
  }

  function handleSaveAmortize() {
    const months = parseInt(amortizeInput, 10);
    if (!Number.isFinite(months) || months < 2 || months > 24) return;
    startAmortizeTransition(async () => {
      await amortizeTransaction(t.id, months);
      setAmortizeExpanded(false);
    });
  }

  function handleRemoveAmortize() {
    startAmortizeTransition(async () => {
      await removeAmortization(t.id);
      setAmortizeExpanded(false);
    });
  }

  const excluded = !isCashFlow(t);

  const currentTripId = (t.trip_links ?? []).find((l) => l.status === "included")?.trip_id ?? null;
  const currentTrip = trips.find((tr) => tr.id === currentTripId) ?? null;
  const canTrip = trips.length > 0 && !moved;
  const [tripExpanded, setTripExpanded] = useState(false);
  const [tripPending, startTripTransition] = useTransition();

  function handleTripToggle() {
    setTripExpanded((v) => !v);
  }

  function handleAddToTrip(tripId: string) {
    startTripTransition(async () => {
      await addTransactionToTrip(tripId, t.id);
      setTripExpanded(false);
    });
  }

  function handleRemoveFromTrip() {
    if (!currentTripId) return;
    startTripTransition(async () => {
      await removeTransactionFromTrip(currentTripId, t.id);
      setTripExpanded(false);
    });
  }

  // "Counts toward" — a hand-set override for which date this row's spend
  // reports against (Overview/Insights/Budget/Goals), independent of
  // posted_date (never touched here, stays exactly what the statement
  // says). Available on any row, not gated like split/transfer, since
  // there's no "already claimed by something else" concern — it's just a
  // reporting-month correction.
  const [dateEditing, setDateEditing] = useState(false);
  const [dateInput, setDateInput] = useState(t.effective_date ?? t.posted_date);
  const [datePending, startDateTransition] = useTransition();

  function startDateEdit() {
    setDateInput(t.effective_date ?? t.posted_date);
    setDateEditing(true);
  }

  function saveEffectiveDate() {
    setDateEditing(false);
    if (!dateInput || dateInput === t.posted_date) {
      if (t.effective_date != null) startDateTransition(() => setTransactionEffectiveDate(t.id, null));
      return;
    }
    if (dateInput === t.effective_date) return;
    startDateTransition(() => setTransactionEffectiveDate(t.id, dateInput));
  }

  function clearEffectiveDate() {
    startDateTransition(() => setTransactionEffectiveDate(t.id, null));
  }

  return {
    pending,
    category,
    account,
    kind,
    excluded,
    showBulkPrompt,
    bulkCandidateCount,
    bulkDone,
    pendingCategoryId,
    handleCategoryChange,
    handleBulkApply,
    handleBulkDismiss,
    renaming,
    setRenaming,
    nameInput,
    setNameInput,
    renameNote,
    startRenaming,
    commitRename,
    moved,
    partner,
    coveredCharge,
    suggestion,
    isShareRow,
    hasDetail,
    flowExpanded,
    setFlowExpanded,
    detailExpanded,
    handleDetailToggle,
    handleSetFlow,
    handleNotTransfer,
    suggestionState,
    suggestionPending,
    handleSuggestion,
    swExpanded,
    swDetail,
    swPending,
    swRemapApplied,
    swUnlinked,
    handleSwToggle,
    handleUnlink,
    handleRemap,
    isSplitShare,
    canSplit,
    splitExpanded,
    splitPending,
    handleSplitToggle,
    handleMarkSplit,
    handleUpdateSplit,
    handleRemoveSplit,
    categoryLockedBySplit,
    dateEditing,
    setDateEditing,
    dateInput,
    setDateInput,
    datePending,
    startDateEdit,
    saveEffectiveDate,
    clearEffectiveDate,
    amortization,
    amortizeExpanded,
    amortizeInput,
    setAmortizeInput,
    amortizePending,
    handleAmortizeToggle,
    handleSaveAmortize,
    handleRemoveAmortize,
    currentTrip,
    canTrip,
    tripExpanded,
    tripPending,
    handleTripToggle,
    handleAddToTrip,
    handleRemoveFromTrip,
  };
}

// One row per real-world event: filter_transactions_v2 has already folded
// each covered card charge into its share row and each transfer's second
// leg into the first; those folded rows arrive here as partners/covered so
// each row can show them in its detail panel.
export function TransactionsTable({
  transactions,
  categories,
  trips = [],
  partners = {},
  covered = {},
  suggestions = {},
}: {
  transactions: TransactionRow[];
  categories: Category[];
  trips?: TripOption[];
  /** Keyed by the partner's own id (= a row's transfer_partner_id). */
  partners?: Record<string, PartnerLeg>;
  /** Keyed by the share row's id (= the covered charge's linked_transaction_id). */
  covered?: Record<string, CoveredCharge>;
  /** Keyed by transaction id. */
  suggestions?: Record<string, PendingSuggestion>;
}) {
  // Rows just categorized stay put (same spot, same row state) until their
  // "apply to N more?" prompt is answered or dismissed — otherwise, filtered
  // to Uncategorized, the refresh after the save removes the row and the
  // prompt with it before you can click.
  const [pinned, setPinned] = useState<{ row: TransactionRow; index: number }[]>([]);
  const pin = (row: TransactionRow) =>
    setPinned((p) => (p.some((x) => x.row.id === row.id) ? p : [...p, { row, index: transactions.findIndex((x) => x.id === row.id) }]));
  const unpin = (id: string) => setPinned((p) => p.filter((x) => x.row.id !== id));
  const present = new Set(transactions.map((t) => t.id));
  const visible = [...transactions];
  for (const { row, index } of [...pinned].sort((a, b) => a.index - b.index)) {
    if (!present.has(row.id)) visible.splice(Math.min(Math.max(index, 0), visible.length), 0, row);
  }
  const relatedOf = (t: TransactionRow): Related => ({
    partner: (t.transfer_partner_id && partners[t.transfer_partner_id]) || null,
    coveredCharge: covered[t.id] ?? null,
    suggestion: suggestions[t.id] ?? null,
    pin,
    unpin,
  });

  return (
    <div>
      <div className="hidden lg:block overflow-x-auto">
        <table className="w-full text-2nd">
          <thead>
            <tr className="text-left font-[var(--font-display)] italic text-muted text-[12px]">
              <th className="pb-2 pr-3 font-normal">Date</th>
              <th className="pb-2 pr-3 font-normal">Merchant</th>
              <th className="pb-2 pr-3 font-normal">Account</th>
              <th className="pb-2 pr-3 font-normal">Category</th>
              <th className="pb-2 pr-3 text-right font-normal">Amount</th>
              <th className="pb-2 font-normal" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {visible.map((t) => (
              <Row key={t.id} t={t} rel={relatedOf(t)} categories={categories} trips={trips} />
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-muted">
                  No transactions match your filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="lg:hidden flex flex-col gap-2.5">
        {visible.map((t) => (
          <TransactionCard key={t.id} t={t} rel={relatedOf(t)} categories={categories} trips={trips} />
        ))}
        {visible.length === 0 && <p className="py-6 text-center text-muted text-2nd">No transactions match your filters.</p>}
      </div>
    </div>
  );
}

type SplitwiseKind = "materialized" | "linked" | "settled" | null;

function splitwiseKind(t: TransactionRow): SplitwiseKind {
  if (t.source === "splitwise") return "materialized";
  // A manually-split original row also carries linked_transaction_id (see
  // "Split expense" below) — that's a different feature with no Splitwise
  // suggestion behind it, so it must not fall into this classification.
  if (t.linked_transaction_id != null && t.flow_reason !== "split") return "linked";
  // Covers real Settle-up rows AND confirmed expense matches with no
  // materialized counterpart (money fronted that's fully owed back, e.g. a
  // loan) — confirm_splitwise_match() leaves a "Splitwise: ..." note on
  // both, since neither sets linked_transaction_id.
  if (t.flow === "settle_up" || t.note?.startsWith("Splitwise:")) return "settled";
  return null;
}

type RowState = ReturnType<typeof useTransactionRow>;

interface MenuItem {
  label: string;
  onSelect: () => void;
}

// Everything you can do to a row beyond picking a category lives here, so a
// row shows its state (tags) instead of four always-visible buttons. Portaled
// with fixed positioning: the desktop table sits in an overflow-x-auto
// container that would otherwise clip the menu on the last rows.
function RowMenu({ items, disabled }: { items: MenuItem[]; disabled?: boolean }) {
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
      setPos(window.innerHeight - r.bottom > 280 ? { top: r.bottom + 4, right } : { bottom: window.innerHeight - r.top + 4, right });
    }
    setOpen((v) => !v);
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        disabled={disabled}
        aria-label="More actions"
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
            className="z-50 min-w-[200px] bg-surface border border-line rounded-xl shadow-[var(--shadow-card)] p-1 flex flex-col"
          >
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className="text-left text-2nd px-3 py-2 rounded-lg text-ink hover:bg-surface-hover focus:bg-surface-hover focus:outline-none"
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

function menuItems(t: TransactionRow, r: RowState): MenuItem[] {
  const items: (MenuItem | false)[] = [
    { label: "Change how it counts", onSelect: () => r.setFlowExpanded((v) => !v) },
    r.hasDetail && { label: r.detailExpanded ? "Hide details" : "Show details", onSelect: r.handleDetailToggle },
    (r.canSplit || r.isSplitShare) && { label: r.isSplitShare ? "Edit split" : "Split with others", onSelect: r.handleSplitToggle },
    t.amount < 0 && { label: r.amortization ? "Edit spread" : "Spread over months", onSelect: r.handleAmortizeToggle },
    r.canTrip && { label: r.currentTrip ? "Change trip" : "Add to trip", onSelect: r.handleTripToggle },
  ];
  return items.filter((i): i is MenuItem => i !== false);
}

const TAG = "text-[11px] px-1.5 py-0.5 rounded-md border";
const TAG_ON = `${TAG} border-accent text-accent bg-[var(--accent-soft)]`;

/** Why a row counts the way it does, from flow_reason. */
function flowReasonText(t: TransactionRow, partner: PartnerLeg | null): string {
  switch (t.flow_reason) {
    case "pair": {
      const name = one(partner?.account ?? null)?.name;
      return name ? `matched with a transfer on ${name}` : "matched with a transfer between your accounts";
    }
    case "splitwise":
      return "linked to Splitwise";
    case "split":
      return "you split this";
    case "account":
      return "activity inside an investment account";
    case "category":
      return "from its category";
    case "text":
      return "from its description";
    case "default":
      return "default for its amount";
    case "manual":
      return "set by you";
    default:
      return "not classified yet";
  }
}

// "Counts as …" for every row that isn't plain spending or income; tap it
// to change how the row counts.
function FlowChip({ t, r }: { t: TransactionRow; r: RowState }) {
  const label = flowBadge(t) ?? (flowOf(t) === "refund" ? FLOW_LABELS.refund : null);
  if (!label) return null;
  return (
    <button
      type="button"
      onClick={() => r.setFlowExpanded((v) => !v)}
      aria-expanded={r.flowExpanded}
      title={`Counts as ${label}: ${flowReasonText(t, r.partner)}. Click to change.`}
      className={TAG_ON}
    >
      {label}
      {t.flow_source === "manual" ? " · set by you" : ""}
    </button>
  );
}

// The row's active states, each one tappable to reopen its own editor.
function StatusTags({ t, r }: { t: TransactionRow; r: RowState }) {
  const hasAny =
    t.is_pending || flowBadge(t) || flowOf(t) === "refund" || t.flow_review || r.isSplitShare || r.amortization || r.currentTrip ||
    t.is_reimbursable || (t.effective_date && t.effective_date !== t.posted_date);
  if (!hasAny) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-1">
      {t.is_pending && <span className={`${TAG} border-transparent font-semibold text-warning bg-[var(--warning-soft)]`}>Pending</span>}
      <FlowChip t={t} r={r} />
      {t.flow_review && (
        <button
          type="button"
          onClick={() => r.setFlowExpanded(true)}
          title="This looks like money moving between your accounts, but more than one row could be the other side, so it wasn't paired. Say how it counts."
          className={`${TAG} border-transparent font-semibold text-warning bg-[var(--warning-soft)]`}
        >
          Possible transfer?
        </button>
      )}
      {r.isSplitShare && (
        <button type="button" onClick={r.handleSplitToggle} className={TAG_ON}>
          Split with others
        </button>
      )}
      {r.amortization && (
        <button type="button" onClick={r.handleAmortizeToggle} className={TAG_ON}>
          Spread {r.amortization.months}mo
        </button>
      )}
      {r.currentTrip && (
        <button type="button" onClick={r.handleTripToggle} className={`${TAG_ON} max-w-[200px] truncate`}>
          Trip: {r.currentTrip.name}
        </button>
      )}
      {t.effective_date && t.effective_date !== t.posted_date && (
        <button
          type="button"
          onClick={r.clearEffectiveDate}
          disabled={r.datePending}
          title="Clear override — count this toward its posted date again"
          className={`${TAG} border-line text-ink-secondary disabled:opacity-40`}
        >
          Counts: {parseLocalDate(t.effective_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })} ×
        </button>
      )}
      {t.is_reimbursable && <span className="text-cap text-muted">Business trip · not counted as spending</span>}
    </div>
  );
}

// Which account(s) the money moved through. A transfer reads "From → To";
// a share row shows the card that actually paid, tagged with where the
// share came from. Either one opens the row's detail panel.
function AccountCell({ t, r, compact }: { t: TransactionRow; r: RowState; compact?: boolean }) {
  const link = `text-accent font-semibold underline decoration-dotted text-left ${compact ? "truncate min-w-0" : ""}`;
  if (r.partner) {
    // Wraps rather than truncates on a phone, so the "To" side stays visible.
    const pairLink = `text-accent font-semibold underline decoration-dotted text-left ${compact ? "min-w-0 break-words" : ""}`;
    const mine = one(t.account)?.name ?? "—";
    const theirs = one(r.partner.account)?.name ?? "—";
    const [from, to] = t.amount < 0 ? [mine, theirs] : [theirs, mine];
    return (
      <button type="button" onClick={r.handleDetailToggle} aria-expanded={r.detailExpanded} title="Show both sides" className={pairLink}>
        {from} → {to}
      </button>
    );
  }
  if (r.isShareRow) {
    const payer = one(r.coveredCharge?.account ?? null)?.name;
    return (
      <span className={`inline-flex items-center gap-1.5 ${compact ? "min-w-0" : ""}`}>
        <button type="button" onClick={r.handleDetailToggle} aria-expanded={r.detailExpanded} title="Show the full charge" className={link}>
          {payer ?? (t.source === "splitwise" ? "Paid on Splitwise" : "—")}
        </button>
        {payer && t.source === "splitwise" && <span className={`${TAG} border-line text-ink-secondary shrink-0`}>Splitwise</span>}
      </span>
    );
  }
  return <span className={compact ? "truncate" : "text-ink-secondary"}>{one(t.account)?.name ?? "—"}</span>;
}

// A matched transfer shows its size without a sign: it's money moving
// between your accounts, not money in or out.
function AmountCell({ t, r, className }: { t: TransactionRow; r: RowState; className: string }) {
  const total = r.coveredCharge ? Math.abs(r.coveredCharge.amount) : (t.split_total_amount ?? t.splitwise_total ?? null);
  const showShareOf = r.isShareRow && total != null && Math.abs(total - Math.abs(t.amount)) > 0.005;
  return (
    <div className={className}>
      {r.partner ? (
        <span className="text-ink-secondary">{dollars(t.amount)}</span>
      ) : (
        <span className={t.amount >= 0 ? "text-good" : ""}>
          {t.amount >= 0 ? "+" : "-"}
          {dollars(t.amount)}
        </span>
      )}
      {showShareOf && <div className="text-cap text-muted font-sans">your share of {dollars(total!)}</div>}
    </div>
  );
}

function SuggestionLine({ r }: { r: RowState }) {
  const s = r.suggestion;
  if (!s) return null;
  if (r.suggestionState) {
    return (
      <div className="mt-1.5 text-cap text-good">
        {r.suggestionState === "confirmed" ? "Linked to Splitwise." : "Got it: not that Splitwise entry."}
      </div>
    );
  }
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-cap rounded-lg border border-line bg-paper px-2 py-1.5">
      <span className="text-ink-secondary min-w-0">
        Splitwise: <span className="font-semibold text-ink">{s.splitwise_description}</span> · {shortDate(s.splitwise_date)}
        {s.counterparty && <> · {s.counterparty}</>} · {dollars(s.splitwise_amount)}
      </span>
      <span className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => r.handleSuggestion(true)}
          disabled={r.suggestionPending}
          className="font-semibold text-accent border border-accent rounded-md px-1.5 py-0.5 bg-[var(--accent-soft)] disabled:opacity-40"
        >
          Confirm
        </button>
        <button
          type="button"
          onClick={() => r.handleSuggestion(false)}
          disabled={r.suggestionPending}
          className="font-semibold text-ink-secondary border border-line rounded-md px-1.5 py-0.5 disabled:opacity-40"
        >
          Not a match
        </button>
      </span>
    </div>
  );
}

function NameField({ t, r, className }: { t: TransactionRow; r: RowState; className: string }) {
  if (!r.renaming) {
    return (
      <div onDoubleClick={r.startRenaming} title="Double-click to rename" className={`${className} font-semibold cursor-text truncate`}>
        {t.display_name ?? t.merchant}
      </div>
    );
  }
  return (
    <input
      type="text"
      autoFocus
      value={r.nameInput}
      onChange={(e) => r.setNameInput(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={r.commitRename}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          r.commitRename();
        } else if (e.key === "Escape") {
          r.setRenaming(false);
        }
      }}
      className="font-semibold rounded-lg border border-accent bg-paper px-1.5 py-0.5 text-[14px] w-full max-w-xs"
    />
  );
}

function DateField({ t, r }: { t: TransactionRow; r: RowState }) {
  if (!r.dateEditing) {
    return (
      <span
        onDoubleClick={r.startDateEdit}
        title="Double-click to change which month this counts toward"
        className="cursor-text rounded px-0.5 -mx-0.5 hover:bg-surface-hover"
      >
        {parseLocalDate(t.posted_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
      </span>
    );
  }
  return (
    <input
      type="date"
      autoFocus
      value={r.dateInput}
      onChange={(e) => r.setDateInput(e.target.value)}
      onBlur={r.saveEffectiveDate}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          r.saveEffectiveDate();
        } else if (e.key === "Escape") {
          r.setDateEditing(false);
        }
      }}
      className="text-[12px] rounded-lg border border-accent bg-paper px-1 py-0.5 w-[130px] text-ink"
    />
  );
}

function CategoryField({ r, categories, quiet }: { r: RowState; categories: Category[]; quiet?: boolean }) {
  return (
    <>
      <Select
        value={r.pendingCategoryId ?? ""}
        disabled={r.pending || r.categoryLockedBySplit}
        onChange={(e) => r.handleCategoryChange(e.target.value)}
        className={`w-auto max-w-full ${quiet ? "-ml-1.5" : ""}`}
        variant={quiet ? "quiet" : "box"}
        style={r.category ? { color: `var(--cat-${r.category.color_slot})` } : quiet ? { color: "var(--muted)" } : undefined}
      >
        <option value="">Uncategorized</option>
        {categoryOptionsFor(categories, r.category).map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
    </>
  );
}

function SplitwiseBadge({ r }: { r: RowState }) {
  if (r.swUnlinked) return <span className="text-cap text-ink-secondary">Unlinked</span>;
  if (!r.kind || r.kind === "materialized") return null;
  return (
    <button type="button" onClick={r.handleSwToggle} className={TAG_ON}>
      {r.kind === "linked" ? "Linked" : "Matched"}
    </button>
  );
}

function BulkPrompt({ t, r }: { t: TransactionRow; r: RowState }) {
  return (
    <>
      {r.showBulkPrompt && (
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-cap">
          <button onClick={r.handleBulkApply} disabled={r.pending} className="text-accent font-semibold underline text-left">
            Apply to {r.bulkCandidateCount} more &ldquo;{t.merchant}&rdquo;?
          </button>
          <button onClick={r.handleBulkDismiss} disabled={r.pending} className="text-muted underline decoration-dotted">
            Not now
          </button>
        </div>
      )}
      {r.bulkDone !== null && <div className="mt-1 text-cap text-good">Applied to {r.bulkDone} rows</div>}
      {r.renameNote && (
        <div className={`mt-1 text-cap ${r.renameNote.startsWith("Pick a category") ? "text-critical" : "text-good"}`}>{r.renameNote}</div>
      )}
    </>
  );
}

// The expandable editors (Splitwise detail, split, spread, trip), shared by
// the table row and the card; each caller supplies its own wrapper.
function RowPanels({
  t,
  r,
  categories,
  trips,
  wrap,
}: {
  t: TransactionRow;
  r: RowState;
  categories: Category[];
  trips: TripOption[];
  wrap: (node: ReactNode, key: string) => ReactNode;
}) {
  return (
    <>
      {r.flowExpanded &&
        wrap(<FlowPanel t={t} pending={r.pending} onPick={r.handleSetFlow} onClose={() => r.setFlowExpanded(false)} />, "flow")}
      {r.detailExpanded &&
        r.hasDetail &&
        wrap(<DetailPanel t={t} r={r} categories={categories} />, "detail")}
      {r.swExpanded &&
        r.kind &&
        r.kind !== "materialized" &&
        !r.swUnlinked &&
        wrap(
          <SplitwiseDetailPanel
            detail={r.swDetail}
            pending={r.swPending}
            categories={categories}
            remapApplied={r.swRemapApplied}
            onRemap={r.handleRemap}
            onUnlink={r.handleUnlink}
          />,
          "sw",
        )}
      {r.splitExpanded &&
        (r.canSplit || r.isSplitShare) &&
        wrap(
          <SplitPanel
            isExisting={r.isSplitShare}
            totalAmount={r.isSplitShare ? t.split_total_amount! : Math.abs(t.amount)}
            currentShareAmount={r.isSplitShare ? Math.abs(t.amount) : undefined}
            defaultCategoryId={t.category_id}
            pending={r.splitPending}
            categories={categories}
            onCreate={r.handleMarkSplit}
            onUpdate={r.handleUpdateSplit}
            onRemove={r.handleRemoveSplit}
          />,
          "split",
        )}
      {r.amortizeExpanded &&
        wrap(
          <AmortizePanel
            totalAmount={Math.abs(t.amount)}
            months={r.amortizeInput}
            onMonthsChange={r.setAmortizeInput}
            pending={r.amortizePending}
            isExisting={r.amortization != null}
            onSave={r.handleSaveAmortize}
            onRemove={r.handleRemoveAmortize}
          />,
          "spread",
        )}
      {r.tripExpanded &&
        r.canTrip &&
        wrap(
          <TripPanel
            date={t.effective_date ?? t.posted_date}
            trips={trips}
            currentTrip={r.currentTrip}
            pending={r.tripPending}
            onAdd={r.handleAddToTrip}
            onRemove={r.handleRemoveFromTrip}
          />,
          "trip",
        )}
    </>
  );
}

interface RowProps {
  t: TransactionRow;
  rel: Related;
  categories: Category[];
  trips: TripOption[];
}

function Row({ t, rel, categories, trips }: RowProps) {
  const r = useTransactionRow(t, categories, trips, rel);

  return (
    <>
      <tr className={`border-t border-line ${r.excluded ? "opacity-70" : ""}`}>
        <td className="py-2.5 pr-3 text-ink-secondary whitespace-nowrap align-top">
          <DateField t={t} r={r} />
        </td>
        <td className="py-2.5 pr-3 align-top min-w-0">
          <NameField t={t} r={r} className="max-w-[340px]" />
          {t.display_name && <div className="text-cap text-muted truncate max-w-[340px]">{t.merchant}</div>}
          <StatusTags t={t} r={r} />
          <SuggestionLine r={r} />
        </td>
        <td className="py-2.5 pr-3 align-top whitespace-nowrap">
          <AccountCell t={t} r={r} />
          <div className="mt-0.5">
            <SplitwiseBadge r={r} />
          </div>
        </td>
        {/* 3px less on top: the quiet select's border + padding, so its text shares the row's first baseline. */}
        <td className="pt-[7px] pb-2.5 pr-3 align-top">
          <CategoryField r={r} categories={categories} quiet />
          {r.categoryLockedBySplit && <div className="mt-1 text-cap text-muted">Set the category below</div>}
          <BulkPrompt t={t} r={r} />
        </td>
        <td className="py-2.5 pr-2 align-top whitespace-nowrap">
          <AmountCell t={t} r={r} className="text-right font-mono tabular-nums" />
        </td>
        <td className="py-1 align-top text-right w-10">
          <RowMenu items={menuItems(t, r)} disabled={r.pending} />
        </td>
      </tr>
      <RowPanels
        t={t}
        r={r}
        categories={categories}
        trips={trips}
        wrap={(node, key) => (
          <tr key={key} className="border-t border-line">
            <td colSpan={6} className="py-3 px-3 bg-paper">
              {node}
            </td>
          </tr>
        )}
      />
    </>
  );
}

function TransactionCard({ t, rel, categories, trips }: RowProps) {
  const r = useTransactionRow(t, categories, trips, rel);

  return (
    <div className={`rounded-2xl border border-line bg-surface p-3 ${r.excluded ? "opacity-70" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <NameField t={t} r={r} className="text-[14.5px]" />
          <div className="text-[12px] text-muted flex items-baseline gap-1 min-w-0">
            <span className="shrink-0 whitespace-nowrap">
              <DateField t={t} r={r} />
            </span>
            <span aria-hidden="true">·</span>
            <AccountCell t={t} r={r} compact />
          </div>
          {t.display_name && <div className="text-cap text-muted truncate">{t.merchant}</div>}
        </div>
        <AmountCell t={t} r={r} className="text-right font-mono tabular-nums text-[14.5px] shrink-0" />
      </div>

      <StatusTags t={t} r={r} />
      <SuggestionLine r={r} />

      <div className="flex items-center gap-2 mt-2">
        <div className="min-w-0">
          <CategoryField r={r} categories={categories} />
        </div>
        <SplitwiseBadge r={r} />
        <div className="ml-auto shrink-0">
          <RowMenu items={menuItems(t, r)} disabled={r.pending} />
        </div>
      </div>
      {r.categoryLockedBySplit && <div className="mt-1 text-cap text-muted">Set the category below</div>}
      <BulkPrompt t={t} r={r} />

      <RowPanels
        t={t}
        r={r}
        categories={categories}
        trips={trips}
        wrap={(node, key) => (
          <div key={key} className="mt-2.5 pt-2.5 border-t border-line">
            {node}
          </div>
        )}
      />
    </div>
  );
}

// Trips whose dates cover this transaction come first, then the rest by
// how close they are — the right trip is almost always one of the top two.
function TripPanel({
  date,
  trips,
  currentTrip,
  pending,
  onAdd,
  onRemove,
}: {
  date: string;
  trips: TripOption[];
  currentTrip: TripOption | null;
  pending: boolean;
  onAdd: (tripId: string) => void;
  onRemove: () => void;
}) {
  const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
  const gap = (tr: TripOption) =>
    date >= tr.start_date && date <= tr.end_date ? -1 : Math.min(daysApart(date, tr.start_date), daysApart(date, tr.end_date));
  const options = trips.filter((tr) => tr.id !== currentTrip?.id).sort((a, b) => gap(a) - gap(b));
  const [selected, setSelected] = useState(options[0]?.id ?? "");

  return (
    <div className="flex flex-col gap-2.5">
      {currentTrip && (
        <div className="flex items-center gap-2 flex-wrap text-2nd text-ink-secondary">
          <span>
            Part of <span className="font-semibold text-ink">{currentTrip.name}</span> ({formatTripDates(currentTrip.start_date, currentTrip.end_date)})
          </span>
          <button
            onClick={onRemove}
            disabled={pending}
            className="text-[12px] font-semibold text-critical border border-critical rounded-lg px-2 py-1 disabled:opacity-40"
          >
            Remove from trip
          </button>
        </div>
      )}
      {options.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[12px] text-ink-secondary shrink-0">{currentTrip ? "Move to" : "Trip"}</span>
          <Select value={selected} onChange={(e) => setSelected(e.target.value)} className="w-auto">
            {options.map((tr) => (
              <option key={tr.id} value={tr.id}>
                {tr.name} · {formatTripDates(tr.start_date, tr.end_date)}
                {gap(tr) < 0 ? " (dates match)" : ""}
              </option>
            ))}
          </Select>
          <button
            onClick={() => selected && onAdd(selected)}
            disabled={pending || !selected}
            className="text-2nd font-semibold text-accent border border-accent rounded-lg px-2.5 py-1.5 bg-[var(--accent-soft)] disabled:opacity-40"
          >
            {currentTrip ? "Move" : "Add"}
          </button>
        </div>
      )}
    </div>
  );
}

function SplitwiseDetailPanel({
  detail,
  pending,
  categories,
  remapApplied,
  onRemap,
  onUnlink,
}: {
  detail: SplitwiseRowDetail | undefined;
  pending: boolean;
  categories: Category[];
  remapApplied: number | null;
  onRemap: (categoryId: string) => void;
  onUnlink: () => void;
}) {
  if (detail === undefined) {
    return <div className="text-2nd text-muted">Loading…</div>;
  }
  if (detail === null) {
    return <div className="text-2nd text-muted">No further Splitwise detail found for this row.</div>;
  }

  if (detail.kind === "materialized") {
    return (
      <div className="text-2nd">
        <div className="text-ink-secondary">
          Splitwise category: <span className="font-semibold text-ink">{detail.splitwiseCategoryName ?? "None"}</span>
          {detail.cost != null && <> · full expense ${detail.cost.toFixed(2)}</>}
        </div>
        {detail.splitwiseCategoryName ? (
          <div className="mt-2 flex items-center gap-1.5">
            <span className="text-muted">Always map &ldquo;{detail.splitwiseCategoryName}&rdquo; to:</span>
            <Select
              defaultValue=""
              disabled={pending}
              onChange={(e) => e.target.value && onRemap(e.target.value)}
              className="w-auto"
            >
              <option value="" disabled>
                Pick a category…
              </option>
              {classifiable(categories).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <div className="mt-1 text-muted">
            Splitwise didn&rsquo;t categorize this expense, so there&rsquo;s nothing to remap. It&rsquo;ll pick up a
            category the normal way once you categorize a matching transaction.
          </div>
        )}
        {remapApplied !== null && (
          <div className="mt-1 text-good">Applied to {remapApplied} existing row{remapApplied === 1 ? "" : "s"}.</div>
        )}
      </div>
    );
  }

  if (detail.kind === "linked") {
    return (
      <div className="text-2nd">
        <div className="text-ink-secondary">
          Covered by Splitwise: <span className="font-semibold text-ink">{detail.merchant}</span> ·{" "}
          {parseLocalDate(detail.posted_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · your share $
          {Math.abs(detail.amount).toFixed(2)}
          {detail.splitwise_total != null && <> of ${detail.splitwise_total.toFixed(2)}</>}
        </div>
        <button
          onClick={onUnlink}
          disabled={pending}
          className="mt-2 text-cap font-semibold text-critical border border-critical rounded-lg px-2 py-1 disabled:opacity-40"
        >
          Unlink: not a match
        </button>
      </div>
    );
  }

  return (
    <div className="text-2nd">
      <div className="text-ink-secondary">
        Matched Splitwise entry: <span className="font-semibold text-ink">{detail.splitwise_description}</span> ·{" "}
        {parseLocalDate(detail.splitwise_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
        {detail.counterparty && <> · {detail.counterparty}</>}
      </div>
      <button
        onClick={onUnlink}
        disabled={pending}
        className="mt-2 text-cap font-semibold text-critical border border-critical rounded-lg px-2 py-1 disabled:opacity-40"
      >
        Unlink: not a match
      </button>
    </div>
  );
}

function SplitPanel({
  isExisting,
  totalAmount,
  currentShareAmount,
  defaultCategoryId,
  pending,
  categories,
  onCreate,
  onUpdate,
  onRemove,
}: {
  isExisting: boolean;
  /** The original bank charge (composing a fresh split) or the split's own stored total (editing one) — both already known synchronously from the row's own props, nothing to fetch. */
  totalAmount: number;
  /** This row's current share amount — only meaningful (and only passed) when isExisting. */
  currentShareAmount?: number;
  /** The row's category at the moment this panel was opened — its own picker is disabled while composing a split (see categoryLockedBySplit), so this carries over whatever was already chosen instead of starting blank. */
  defaultCategoryId: string | null;
  pending: boolean;
  categories: Category[];
  onCreate: (shareAmount: number, categoryId: string | null) => void;
  onUpdate: (shareAmount: number, categoryId: string | null) => void;
  onRemove: () => void;
}) {
  const [share, setShare] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<string>(defaultCategoryId ?? "");

  return (
    <div className="flex flex-col gap-2.5">
      {isExisting && currentShareAmount != null && (
        <div className="text-2nd text-ink-secondary">
          Currently: your ${currentShareAmount.toFixed(2)} of ${totalAmount.toFixed(2)}
        </div>
      )}

      <SplitAmountFields totalAmount={totalAmount} onShareChange={setShare} />

      <div className="flex items-center gap-1.5">
        <span className="text-[12px] text-ink-secondary shrink-0">Category</span>
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-auto">
          <option value="">Uncategorized</option>
          {classifiable(categories).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => share != null && (isExisting ? onUpdate(share, categoryId || null) : onCreate(share, categoryId || null))}
          disabled={pending || share == null}
          className="text-2nd font-semibold text-accent border border-accent rounded-lg px-2.5 py-1.5 bg-[var(--accent-soft)] disabled:opacity-40"
        >
          {isExisting ? "Save" : "Split it"}
        </button>
        {isExisting && (
          <button
            onClick={onRemove}
            disabled={pending}
            className="text-2nd font-semibold text-critical border border-critical rounded-lg px-2.5 py-1.5 disabled:opacity-40"
          >
            Remove split
          </button>
        )}
      </div>
    </div>
  );
}

// Budget-only "spread this over N months" — the real transaction never
// moves, so unlike SplitPanel there's no amount/category to choose, just
// how many months (starting this one) share the $ figure for budget
// purposes. The month count itself isn't surfaced elsewhere (no "why 6?"
// reasoning stored) — same "record the result, not how it was derived"
// principle the split feature already uses.
function AmortizePanel({
  totalAmount,
  months,
  onMonthsChange,
  pending,
  isExisting,
  onSave,
  onRemove,
}: {
  totalAmount: number;
  months: string;
  onMonthsChange: (v: string) => void;
  pending: boolean;
  isExisting: boolean;
  onSave: () => void;
  onRemove: () => void;
}) {
  const parsed = parseInt(months, 10);
  const perMonth = Number.isFinite(parsed) && parsed > 0 ? totalAmount / parsed : null;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="text-2nd text-ink-secondary">
        Count ${totalAmount.toFixed(2)} toward your monthly budget over several months instead of all at once — the real
        transaction (date, amount, account) stays exactly as it is.
      </div>

      <div className="flex items-center gap-1.5">
        <span className="text-[12px] text-ink-secondary shrink-0">Months</span>
        <input
          type="number"
          min={2}
          max={24}
          value={months}
          onChange={(e) => onMonthsChange(e.target.value)}
          className="w-20 rounded-lg border border-line bg-paper px-2 py-1 text-2nd tabular-nums"
        />
        {perMonth != null && <span className="text-[12px] text-muted">≈ ${perMonth.toFixed(2)}/mo</span>}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={onSave}
          disabled={pending || perMonth == null}
          className="text-2nd font-semibold text-accent border border-accent rounded-lg px-2.5 py-1.5 bg-[var(--accent-soft)] disabled:opacity-40"
        >
          Save
        </button>
        {isExisting && (
          <button
            onClick={onRemove}
            disabled={pending}
            className="text-2nd font-semibold text-critical border border-critical rounded-lg px-2.5 py-1.5 disabled:opacity-40"
          >
            Remove spread
          </button>
        )}
      </div>
    </div>
  );
}

// Choices for how a row counts. "Automatic" hands it back to
// classify_flows(); any other pick sticks through every sync.
function FlowPanel({
  t,
  pending,
  onPick,
  onClose,
}: {
  t: TransactionRow;
  pending: boolean;
  onPick: (flow: Flow | null) => void;
  onClose: () => void;
}) {
  const current = flowOf(t);
  const manual = t.flow_source === "manual";
  const btn = (on: boolean) =>
    `text-2nd font-semibold rounded-lg border px-2.5 py-1 disabled:opacity-40 ${
      on ? "border-accent bg-accent text-paper" : "border-line bg-surface text-ink-secondary hover:bg-surface-hover"
    }`;
  return (
    <div className="flex flex-col gap-2">
      <div className="text-2nd text-ink-secondary">
        Counts as <span className="font-semibold text-ink">{FLOW_LABELS[current]}</span>
        {manual ? " (set by you)." : " (automatic)."} Transfers, card payments and investing never count as spending or
        income.
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-pressed={!manual}
          disabled={pending}
          onClick={() => onPick(null)}
          title="Let Inkline decide, and re-check on every sync"
          className={btn(!manual)}
        >
          Automatic
        </button>
        {PICKABLE_FLOWS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={manual && current === f}
            disabled={pending}
            onClick={() => onPick(f)}
            className={btn(manual && current === f)}
          >
            {FLOW_LABELS[f]}
          </button>
        ))}
        <button type="button" onClick={onClose} className="text-[12px] text-muted underline ml-1">
          Close
        </button>
      </div>
    </div>
  );
}

// What a folded row stands for: both legs of a transfer, or the full card
// charge (and Splitwise entry) behind a share.
function DetailPanel({ t, r, categories }: { t: TransactionRow; r: RowState; categories: Category[] }) {
  const btnCritical = "text-cap font-semibold text-critical border border-critical rounded-lg px-2 py-1 disabled:opacity-40";

  if (r.partner) {
    const legs = [
      { id: t.id, account: one(t.account)?.name ?? "—", date: t.posted_date, amount: t.amount },
      { id: r.partner.id, account: one(r.partner.account)?.name ?? "—", date: r.partner.posted_date, amount: r.partner.amount },
    ].sort((a, b) => a.amount - b.amount);
    const f = flowOf(t);
    return (
      <div className="text-2nd flex flex-col gap-2">
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-3 gap-y-1 items-baseline max-w-xl">
          {legs.map((l) => (
            <div key={l.id} className="contents">
              <span className="text-muted">{l.amount < 0 ? "Out of" : "Into"}</span>
              <span className="font-semibold text-ink truncate">{l.account}</span>
              <span className="text-ink-secondary">{shortDate(l.date)}</span>
              <span className={`font-mono tabular-nums text-right ${l.amount >= 0 ? "text-good" : ""}`}>
                {l.amount >= 0 ? "+" : "-"}
                {dollars(l.amount)}
              </span>
            </div>
          ))}
        </div>
        <div className="text-muted">
          Counts as {FLOW_LABELS[f]} ({flowReasonText(t, r.partner)}). Neither side is spending or income.
        </div>
        <div>
          <button type="button" onClick={r.handleNotTransfer} disabled={r.pending} className={btnCritical}>
            {f === "card_payment" ? "Not a card payment" : "Not a transfer"}
          </button>
        </div>
      </div>
    );
  }

  const c = r.coveredCharge;
  const fromSplitwise = t.source === "splitwise";
  return (
    <div className="text-2nd flex flex-col gap-2">
      {c ? (
        <div className="text-ink-secondary">
          Full charge: <span className="font-semibold text-ink">{c.merchant}</span> · {shortDate(c.posted_date)} ·{" "}
          {one(c.account)?.name ?? "—"} · <span className="font-mono tabular-nums">{dollars(c.amount)}</span>
          <div className="text-muted mt-0.5">Only your share counts as spending; the rest is what others owe you.</div>
        </div>
      ) : (
        <div className="text-muted">
          {fromSplitwise
            ? "No card charge of yours is linked to this: someone else paid, or the charge hasn't been matched yet."
            : "The original charge isn't in your accounts any more."}
        </div>
      )}
      {fromSplitwise && (
        <SplitwiseDetailPanel
          detail={r.swDetail}
          pending={r.swPending}
          categories={categories}
          remapApplied={r.swRemapApplied}
          onRemap={r.handleRemap}
          onUnlink={r.handleUnlink}
        />
      )}
      <div className="flex items-center gap-2 flex-wrap">
        {fromSplitwise && c && !r.swUnlinked && (
          <button type="button" onClick={r.handleUnlink} disabled={r.swPending} className={btnCritical}>
            Unlink: not a match
          </button>
        )}
        {r.swUnlinked && <span className="text-cap text-ink-secondary">Unlinked. The card charge counts on its own again.</span>}
        {r.isSplitShare && !fromSplitwise && (
          <button
            type="button"
            onClick={r.handleSplitToggle}
            className="text-cap font-semibold text-accent border border-accent rounded-lg px-2 py-1 bg-[var(--accent-soft)]"
          >
            Edit split
          </button>
        )}
      </div>
    </div>
  );
}
