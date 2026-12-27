// Server-only. The access URL embeds Basic Auth credentials with full read
// access to every linked bank — callers resolve it per-user via
// getUserCredential("simplefin") (see credentials.ts) and pass it in here,
// never read from env directly, so each user's own SimpleFIN account is used.

export interface SimpleFinTransaction {
  id: string;
  posted: number; // unix seconds — 0 if still pending
  amount: string; // signed decimal string, e.g. "-11.54"
  description: string;
  payee: string;
  memo: string;
  // Absent/false once posted. The id itself is stable across the pending
  // -> posted transition (confirmed against the SimpleFIN protocol spec),
  // so a later sync updates this same row in place rather than creating a
  // second one — see the upsert in sync/simplefin/route.ts.
  pending?: boolean;
  // When actually pending, `posted` may be reported as 0 — this is the
  // real-world date to fall back to instead.
  transacted_at?: number;
}

export interface SimpleFinHolding {
  id: string;
  created: number; // unix seconds
  currency: string;
  cost_basis: string; // not populated by real accounts observed so far — use shares * purchase_price instead
  description: string;
  market_value: string;
  purchase_price: string;
  shares: string;
  symbol: string;
}

export interface SimpleFinAccount {
  org: { name: string };
  id: string;
  name: string;
  balance: string;
  "available-balance"?: string;
  "balance-date": number; // unix seconds
  currency: string;
  transactions: SimpleFinTransaction[];
  holdings: SimpleFinHolding[];
}

export interface SimpleFinResponse {
  accounts: SimpleFinAccount[];
  errors: string[];
}

const MAX_RANGE_DAYS = 90; // SimpleFIN caps a single request's window at 90 days

/**
 * The access URL embeds Basic Auth credentials (https://user:pass@host/...),
 * but the Fetch spec forbids constructing a Request from a URL that
 * contains credentials — fetch() throws immediately if you try. Split them
 * out and send them as a real Authorization header instead.
 */
function accessUrlParts(accessUrl: string): { base: string; authHeader: string } {
  const parsed = new URL(accessUrl);
  const authHeader = "Basic " + Buffer.from(`${parsed.username}:${parsed.password}`).toString("base64");
  parsed.username = "";
  parsed.password = "";

  return { base: parsed.toString().replace(/\/$/, ""), authHeader };
}

/**
 * Fetches accounts + transactions since `sinceUnixSeconds` (defaults to 90
 * days ago, SimpleFIN's own cap). Passing an older timestamp just gets
 * silently capped by SimpleFIN and surfaced in `errors` — for anything
 * further back than 90 days, use CSV import instead.
 *
 * `pending=1` is required — per the SimpleFIN protocol, pending/unposted
 * transactions are excluded by default. Without it, a paycheck that lands
 * pending on the last day of the month and doesn't clear for 2-3 days is
 * invisible here the whole time, unlike a Plaid-backed connection which
 * surfaces it immediately.
 */
export async function fetchSimpleFinAccounts(accessUrl: string, sinceUnixSeconds?: number): Promise<SimpleFinResponse> {
  const startDate = sinceUnixSeconds ?? Math.floor(Date.now() / 1000) - MAX_RANGE_DAYS * 86400;
  const { base, authHeader } = accessUrlParts(accessUrl);

  const res = await fetch(`${base}/accounts?start-date=${startDate}&pending=1`, {
    headers: { Authorization: authHeader },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`SimpleFIN request failed: HTTP ${res.status}`);
  }

  return res.json();
}
