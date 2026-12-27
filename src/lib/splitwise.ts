// Server-only. Each function below grants full read/write access to every
// expense on whichever Splitwise account its apiKey belongs to — callers
// resolve it per-user via getUserCredential("splitwise") (see
// credentials.ts) and pass it in, never read from env directly.

/** Cache tag on the friend-balances fetch; revalidate it whenever Splitwise data is re-synced. */
export const SPLITWISE_BALANCES_TAG = "splitwise-balances";

export interface SplitwiseCurrentUser {
  id: number;
  first_name: string;
  last_name: string | null;
  email: string;
}

export interface SplitwiseExpenseUser {
  user_id: number;
  paid_share: string;
  owed_share: string;
  user: {
    id: number;
    first_name: string;
    last_name: string | null;
  };
}

export interface SplitwiseExpense {
  id: number;
  group_id: number | null;
  description: string;
  cost: string;
  currency_code: string;
  date: string; // ISO datetime
  payment: boolean;
  deleted_at: string | null;
  category: { id: number; name: string } | null;
  users: SplitwiseExpenseUser[];
}

const API = "https://secure.splitwise.com/api/v3.0";
const PAGE_SIZE = 100; // get_expenses defaults to limit=20 when omitted — a real trap for a full-history sync

/** Splitwise only answers API calls from accounts with an active Pro subscription, and refuses the rest with 403. */
function splitwiseError(status: number): Error {
  if (status === 401) return new Error("Splitwise didn't accept this API key. Check it in Settings.");
  if (status === 403) return new Error("Splitwise refused the request. Its API needs an active Splitwise Pro subscription on the account the key came from.");
  return new Error(`Splitwise request failed: HTTP ${status}`);
}

function authHeader(apiKey: string): string {
  return `Bearer ${apiKey}`;
}

export async function fetchCurrentUser(apiKey: string): Promise<SplitwiseCurrentUser> {
  const res = await fetch(`${API}/get_current_user`, {
    headers: { Authorization: authHeader(apiKey) },
    cache: "no-store",
  });
  if (!res.ok) {
    throw splitwiseError(res.status);
  }
  const data = await res.json();
  return data.user;
}

/**
 * Pages through every expense (including deleted ones — get_expenses omits
 * deleted_at rows only if you don't pass dated filters wide enough, so this
 * relies on the caller filtering, not the API) dated on/after the given
 * date. limit defaults to 20 when omitted, so this always sets it explicitly.
 */
export async function fetchExpenses(apiKey: string, datedAfter: string): Promise<SplitwiseExpense[]> {
  const all: SplitwiseExpense[] = [];
  let offset = 0;

  for (;;) {
    const url = `${API}/get_expenses?limit=${PAGE_SIZE}&offset=${offset}&dated_after=${encodeURIComponent(datedAfter)}`;
    const res = await fetch(url, {
      headers: { Authorization: authHeader(apiKey) },
      cache: "no-store",
    });
    if (!res.ok) {
      throw splitwiseError(res.status);
    }
    const data = await res.json();
    const page: SplitwiseExpense[] = data.expenses ?? [];
    all.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return all;
}

export interface SplitwiseFriendBalance {
  id: number;
  name: string;
  amount: number; // positive = they owe you, negative = you owe them
}

/**
 * Live current balance per friend — deliberately NOT derived from synced
 * splitwise_entries, which is a rolling-window mirror of raw expense/
 * payment records, not a balance ledger. Reconstructing "what you owe
 * one friend specifically" from raw shares would mean re-implementing
 * Splitwise's own multi-party balance-netting algorithm; /get_friends
 * already computes it correctly server-side, so fetch it live instead.
 *
 * Sign convention per Splitwise's API: a friend's balance amount is
 * positive when they owe the authenticated user, negative when the
 * authenticated user owes them — matches the "paid/owes" shape already
 * seen from get_expense elsewhere in this codebase. Worth a one-time
 * sanity check against a known balance once a real API key is configured.
 */
export async function fetchFriendBalances(apiKey: string): Promise<SplitwiseFriendBalance[]> {
  // Cached on the server for 15 minutes instead of calling Splitwise on
  // every page load. The cache key includes the Authorization header, so
  // each API key gets its own entry. Splitwise syncs clear it right away
  // (revalidateTag in /api/sync/splitwise); a change made in the Splitwise
  // app itself shows up within 15 minutes, or on the next sync.
  const res = await fetch(`${API}/get_friends`, {
    headers: { Authorization: authHeader(apiKey) },
    next: { revalidate: 900, tags: [SPLITWISE_BALANCES_TAG] },
  });
  if (!res.ok) {
    throw splitwiseError(res.status);
  }
  const data = await res.json();
  const friends: Array<{
    id: number;
    first_name: string;
    last_name: string | null;
    balance: Array<{ currency_code: string; amount: string }>;
  }> = data.friends ?? [];

  // Deliberately NOT filtering out zero-balance friends here — an empty
  // array needs to unambiguously mean "couldn't fetch / not configured" so
  // callers can tell that apart from "fetched fine, everyone's settled up."
  // Filter zero balances at render time instead.
  return friends.map((f) => {
    const usd = f.balance.find((b) => b.currency_code === "USD");
    const name = `${f.first_name}${f.last_name ? ` ${f.last_name}` : ""}`.trim();
    return { id: f.id, name, amount: usd ? parseFloat(usd.amount) : 0 };
  });
}

// Every page calls fetchFriendBalances().catch(() => []) — a missing key or
// a Splitwise outage should degrade to "$0 contribution," never fail the
// whole page. That catch previously swallowed the real reason silently,
// which made "Splitwise shows Not connected in prod but works locally"
// impossible to diagnose from the UI alone. This centralizes the same
// fallback but logs first, so the actual cause (missing env var, expired
// key, rate limit, network) shows up in server logs instead of nowhere.
export async function fetchFriendBalancesSafe(apiKey: string): Promise<SplitwiseFriendBalance[]> {
  try {
    return await fetchFriendBalances(apiKey);
  } catch (err) {
    console.error("fetchFriendBalances failed:", err instanceof Error ? err.message : err);
    return [];
  }
}

/** Pulls "my" paid/owed shares and the other participants' names out of an expense's users[] array. */
export function myShares(
  expense: SplitwiseExpense,
  myUserId: number,
): { paid: number; owed: number; counterpartyNames: string[] } {
  let paid = 0;
  let owed = 0;
  const counterpartyNames: string[] = [];

  for (const u of expense.users) {
    if (u.user_id === myUserId) {
      paid = parseFloat(u.paid_share);
      owed = parseFloat(u.owed_share);
    } else {
      const name = `${u.user.first_name}${u.user.last_name ? ` ${u.user.last_name}` : ""}`.trim();
      if (name) counterpartyNames.push(name);
    }
  }

  return { paid, owed, counterpartyNames };
}
