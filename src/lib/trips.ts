import { one, reportDate } from "@/lib/tx-helpers";
import type { TripKind } from "@/lib/database.types";

export const TRIP_BUCKETS = ["Flights", "Lodging", "Getting around", "Food & drinks", "Activities", "Shopping", "Other"] as const;
export type TripBucket = (typeof TRIP_BUCKETS)[number];

// Airline/hotel names are a stronger signal than whatever category a charge
// landed in (an airline is often filed under Transportation or Travel), so
// they're checked before the category mapping below.
const FLIGHT_RE =
  /\b(airlines?|airways|air canada|air india|air france|alaska air|delta air|jetblue|southwest|spirit air|frontier air|hawaiian air|emirates|lufthansa|british airways|qatar|etihad|klm|vistara|indigo|spicejet|akasa|ryanair|easyjet|expedia|google flights|kayak|priceline)\b/i;
const LODGING_RE =
  /\b(airbnb|vrbo|hotels?|motel|hostel|resort|marriott|hilton|hyatt|ihg|holiday inn|sheraton|westin|courtyard|hampton inn|doubletree|best western|radisson|booking\.com|hotels\.com|agoda|oyo)\b/i;
const GROUND_RE =
  /\b(uber|lyft|taxi|cab|amtrak|rail|train|metro|transit|bart|mta|parking|toll|hertz|avis|enterprise rent|budget rent|zipcar|turo|ola|grab|bolt|shell|chevron|exxon|mobil|fuel|gas station)\b/i;
const ACTIVITY_RE = /\b(museum|tour|tickets?|viator|klook|getyourguide|park|zoo|aquarium|concert|show)\b/i;

const CATEGORY_BUCKET: Record<string, TripBucket> = {
  "Dining & takeout": "Food & drinks",
  Groceries: "Food & drinks",
  Transportation: "Getting around",
  Entertainment: "Activities",
  Shopping: "Shopping",
};

export function tripBucket(merchant: string, categoryName: string | null): TripBucket {
  if (FLIGHT_RE.test(merchant)) return "Flights";
  if (LODGING_RE.test(merchant)) return "Lodging";
  const byCategory = categoryName ? CATEGORY_BUCKET[categoryName] : undefined;
  if (byCategory) return byCategory;
  if (/\buber eats\b|doordash|grubhub/i.test(merchant)) return "Food & drinks";
  if (GROUND_RE.test(merchant)) return "Getting around";
  if (ACTIVITY_RE.test(merchant)) return "Activities";
  return "Other";
}

export interface TripTxRow {
  id: string;
  posted_date: string;
  effective_date: string | null;
  merchant: string;
  display_name: string | null;
  amount: number;
  source: string;
  splitwise_total: number | null;
  split_total_amount: number | null;
  linked_transaction_id: string | null;
  flow: string | null;
  category: { name: string } | { name: string }[] | null;
  account: { name: string } | { name: string }[] | null;
}

export interface TripLinkRow {
  trip_id: string;
  source: string;
  reimbursable: boolean;
  transaction: TripTxRow | TripTxRow[] | null;
}

export interface TripItem {
  /** The row whose amount counts (a Splitwise/split share row when the linked bank charge was superseded). */
  txId: string;
  /** The row the link itself points at — what remove/toggle actions key on. */
  linkTxId: string;
  date: string;
  name: string;
  categoryName: string | null;
  bucket: TripBucket;
  /** Signed, your share: negative = spend, positive = money back (a reimbursement). */
  amount: number;
  /** Full cost before splitting, when this was shared. */
  fullCost: number | null;
  accountName: string | null;
  viaSplitwise: boolean;
  source: "auto" | "manual";
  reimbursable: boolean;
}

export const TRIP_LINK_SELECT =
  "trip_id, source, reimbursable, transaction:transactions(id, posted_date, effective_date, merchant, display_name, amount, source, splitwise_total, split_total_amount, linked_transaction_id, flow, category:categories(name), account:accounts(name))";

export const TRIP_TX_SELECT =
  "id, posted_date, effective_date, merchant, display_name, amount, source, splitwise_total, split_total_amount, linked_transaction_id, flow, category:categories(name), account:accounts(name)";

/** Linked rows that were later superseded by a share row need that share row fetched too. */
export function supersededTargets(links: TripLinkRow[]): string[] {
  const ids: string[] = [];
  for (const l of links) {
    const t = one(l.transaction);
    if (t?.linked_transaction_id && t.flow === "covered") ids.push(t.linked_transaction_id);
  }
  return ids;
}

export function resolveTripItems(links: TripLinkRow[], linkedRows: TripTxRow[]): TripItem[] {
  const linkedById = new Map(linkedRows.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const items: TripItem[] = [];
  for (const l of links) {
    const linkTx = one(l.transaction);
    if (!linkTx) continue;
    const superseded = linkTx.linked_transaction_id && linkTx.flow === "covered";
    const t = (superseded && linkedById.get(linkTx.linked_transaction_id!)) || linkTx;
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    const categoryName = one(t.category)?.name ?? null;
    const name = t.display_name ?? t.merchant;
    items.push({
      txId: t.id,
      linkTxId: linkTx.id,
      date: reportDate(t),
      name,
      categoryName,
      bucket: tripBucket(`${t.merchant} ${t.display_name ?? ""}`, categoryName),
      amount: t.amount,
      fullCost: t.splitwise_total ?? t.split_total_amount ?? null,
      accountName: one(t.account)?.name ?? null,
      viaSplitwise: t.source === "splitwise",
      source: l.source === "auto" ? "auto" : "manual",
      reimbursable: l.reimbursable,
    });
  }
  return items.sort((a, b) => b.date.localeCompare(a.date));
}

export interface TripLike {
  start_date: string;
  end_date: string;
  kind: TripKind;
}

export interface BucketSummary {
  bucket: TripBucket;
  total: number;
  count: number;
  items: TripItem[];
}

export interface TripSummary {
  spent: number;
  /** Full cost of shared items (your share + everyone else's) — only meaningful when sharedCount > 0. */
  groupCost: number;
  sharedCount: number;
  spendCount: number;
  reimbursable: number;
  received: number;
  outstanding: number;
  days: number;
  daysSoFar: number;
  perDay: number;
  status: "upcoming" | "ongoing" | "past";
  biggest: TripItem | null;
  buckets: BucketSummary[];
}

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function dayDiff(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function summarizeTrip(trip: TripLike, items: TripItem[], today: Date): TripSummary {
  const start = parseLocalDate(trip.start_date);
  const end = parseLocalDate(trip.end_date);
  const days = dayDiff(start, end) + 1;
  const status = today < start ? "upcoming" : today > end ? "past" : "ongoing";
  const daysSoFar = status === "upcoming" ? 0 : status === "past" ? days : dayDiff(start, today) + 1;

  const spendItems = items.filter((i) => i.amount < 0);
  const spent = spendItems.reduce((s, i) => s + Math.abs(i.amount), 0);
  const shared = spendItems.filter((i) => i.fullCost != null && i.fullCost > Math.abs(i.amount));
  const groupCost = spendItems.reduce((s, i) => s + (i.fullCost ?? Math.abs(i.amount)), 0);
  const isBusiness = trip.kind === "business";
  const reimbursable = isBusiness ? spendItems.filter((i) => i.reimbursable).reduce((s, i) => s + Math.abs(i.amount), 0) : 0;
  const received = items.filter((i) => i.amount > 0).reduce((s, i) => s + i.amount, 0);

  const byBucket = new Map<TripBucket, BucketSummary>();
  for (const i of spendItems) {
    const b = byBucket.get(i.bucket) ?? { bucket: i.bucket, total: 0, count: 0, items: [] };
    b.total += Math.abs(i.amount);
    b.count += 1;
    b.items.push(i);
    byBucket.set(i.bucket, b);
  }

  return {
    spent,
    groupCost,
    sharedCount: shared.length,
    spendCount: spendItems.length,
    reimbursable,
    received,
    outstanding: Math.max(0, reimbursable - received),
    days,
    daysSoFar,
    perDay: daysSoFar > 0 ? spent / daysSoFar : 0,
    status,
    biggest: spendItems.reduce<TripItem | null>((m, i) => (!m || Math.abs(i.amount) > Math.abs(m.amount) ? i : m), null),
    buckets: TRIP_BUCKETS.map((b) => byBucket.get(b)).filter((b): b is BucketSummary => b != null),
  };
}

export function formatMoney(n: number, cents = false): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
}

// "Aug 17 – 21, 2026", "Aug 30 – Sep 2, 2026", "Dec 30, 2026 – Jan 2, 2027".
// Built from parts: toLocaleDateString with a day but no month renders
// nonsense like "2026 (day: 21)".
export function formatTripDates(startDate: string, endDate: string): string {
  const s = parseLocalDate(startDate);
  const e = parseLocalDate(endDate);
  const mon = (d: Date) => d.toLocaleDateString("en-US", { month: "short" });
  if (startDate === endDate) return `${mon(s)} ${s.getDate()}, ${s.getFullYear()}`;
  if (s.getFullYear() !== e.getFullYear()) {
    return `${mon(s)} ${s.getDate()}, ${s.getFullYear()} – ${mon(e)} ${e.getDate()}, ${e.getFullYear()}`;
  }
  const end = s.getMonth() === e.getMonth() ? `${e.getDate()}` : `${mon(e)} ${e.getDate()}`;
  return `${mon(s)} ${s.getDate()} – ${end}, ${e.getFullYear()}`;
}
