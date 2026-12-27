// Server-only. Fills the demo account: about eight months of a made-up
// person's money, ending today. Every name, shop, price and number here is
// invented, and the numbers come from a fixed seed so the demo always looks
// the same. Matching, transfers and trips are left to the app's own database
// functions, so the demo behaves the way real data does.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";
import { localToday } from "@/lib/local-time";
import { DEMO_SYMBOL_PREFIX } from "@/lib/demo/symbols";

type Db = SupabaseClient<Database>;
type TransactionInsert = Database["public"]["Tables"]["transactions"]["Insert"];
type AccountKey = "checking" | "savings" | "card" | "brokerage";

const MONTHS_OF_HISTORY = 8;

const HOLDINGS = [
  { symbol: `${DEMO_SYMBOL_PREFIX}TOTAL`, description: "Demo Total Market Fund", invested: 11000, price: 212, yearlyGrowth: 0.11, wobble: 0.008 },
  { symbol: `${DEMO_SYMBOL_PREFIX}WORLD`, description: "Demo International Fund", invested: 4000, price: 64, yearlyGrowth: 0.06, wobble: 0.009 },
  { symbol: `${DEMO_SYMBOL_PREFIX}CHIP`, description: "Demo Chipmaker Inc.", invested: 2500, price: 148, yearlyGrowth: 0.32, wobble: 0.021 },
  { symbol: `${DEMO_SYMBOL_PREFIX}BOND`, description: "Demo Bond Fund", invested: 2000, price: 48, yearlyGrowth: 0.03, wobble: 0.002 },
];

// The rest are left unset on purpose, so the Budget page also shows its own suggestions.
const BUDGETS: Record<string, number> = {
  Groceries: 420,
  "Dining & takeout": 280,
  Transportation: 160,
  Shopping: 150,
  Entertainment: 80,
  Subscriptions: 40,
};

const WEEKLY_INSIGHTS = {
  suggestions: [
    { title: "This is a sample digest", detail: "Add your own Claude key in Settings and Inkline writes one about your real numbers whenever you ask.", url: null },
    { title: "Finish the emergency fund first", detail: "Checking and savings together are getting close to the $15,000 goal. Filling it before raising the monthly investment keeps more than six months of fixed costs in cash.", url: null },
  ],
  patterns: [{ title: "Weekends carry the grocery bill", detail: "Almost all grocery spending lands on Saturdays, which makes it one of the easiest categories here to plan for.", url: null }],
  comparisons: [{ title: "Measured against your own goals", detail: "Comparisons look at your own targets first, then at published US figures, with a link to the source.", url: null }],
  headlines: [{ title: "Headlines need a Claude key", detail: "With a key, this section looks up one or two current money headlines. The demo doesn't go online.", url: null }],
  funFacts: [{ title: "Where 50/30/20 comes from", detail: "The 50/30/20 budget was popularised by the 2005 book All Your Worth, by Elizabeth Warren and Amelia Warren Tyagi.", url: null }],
};

const INVESTMENT_INSIGHTS = {
  news: [{ title: "This is a sample digest", detail: "These holdings are made up. With your own accounts and Claude key, this section looks up news about what you hold.", url: null }],
  rebalancing: [{ title: "One broad fund anchors the mix", detail: "More than half of this portfolio sits in a single total-market fund, so the smaller positions change the overall risk less than they seem to.", url: null }],
  volatility: [{ title: "The chipmaker swings the most", detail: "It's the smallest stock position, but it accounts for a large share of the day-to-day movement.", url: null }],
  outlook: [{ title: "Sector outlook needs a Claude key", detail: "With a key, this covers sectors related to what you hold. It never says to buy or sell anything.", url: null }],
  funFacts: [{ title: "The S&P 500 is from 1957", detail: "The index took its 500-company form in March 1957.", url: null }],
};

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** A small repeatable random number generator (mulberry32). */
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function must<T>(what: string, result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(`Demo data, ${what}: ${result.error.message}`);
  return result.data as NonNullable<T>;
}

/** `user` is a session signed in as the demo user; the database functions work on whoever calls them. */
export async function seedDemo(admin: Db, ownerId: string, user: Db, timeZone: string): Promise<void> {
  const random = seededRandom(20260401);
  const between = (min: number, max: number) => cents(min + random() * (max - min));
  const pick = <T,>(items: T[]): T => items[Math.floor(random() * items.length)];

  const today = localToday(timeZone);
  const start = new Date(today.getFullYear(), today.getMonth() - MONTHS_OF_HISTORY, 1);
  const days: Date[] = [];
  for (let d = start; d <= today; d = addDays(d, 1)) days.push(d);
  const months = Array.from({ length: MONTHS_OF_HISTORY + 1 }, (_, i) => new Date(start.getFullYear(), start.getMonth() + i, 1));

  // A new user's categories are created by the sign-up trigger.
  const categories = must("categories", await admin.from("categories").select("id, name").eq("owner_id", ownerId));
  const categoryId = Object.fromEntries(categories.map((c) => [c.name, c.id]));

  const accountRows = must(
    "accounts",
    await admin
      .from("accounts")
      .insert([
        { owner_id: ownerId, name: "Everyday Checking", institution: "Ledger Bank", type: "checking" },
        { owner_id: ownerId, name: "Emergency Fund", institution: "Ledger Bank", type: "savings" },
        { owner_id: ownerId, name: "Rewards Card", institution: "Meridian Card", type: "credit_card" },
        { owner_id: ownerId, name: "Brokerage", institution: "Northstar Invest", type: "brokerage" },
      ])
      .select("id, type"),
  );
  const idOfType = (type: string) => accountRows.find((a) => a.type === type)!.id;
  const accountId: Record<AccountKey, string> = {
    checking: idOfType("checking"),
    savings: idOfType("savings"),
    card: idOfType("credit_card"),
    brokerage: idOfType("brokerage"),
  };

  // --- Transactions ---
  const ledger: Record<AccountKey, { date: string; amount: number }[]> = { checking: [], savings: [], card: [], brokerage: [] };
  const transactions: TransactionInsert[] = [];
  const cardByMonth = new Map<string, number>();

  function add(account: AccountKey, date: Date, merchant: string, amount: number, category?: string) {
    if (date > today || date < start) return;
    const posted_date = dateStr(date);
    transactions.push({
      owner_id: ownerId,
      account_id: accountId[account],
      posted_date,
      merchant,
      amount: cents(amount),
      source: "manual",
      category_id: category ? categoryId[category] : null,
      category_source: "manual",
    });
    ledger[account].push({ date: posted_date, amount });
    if (account === "card" && amount < 0) {
      const month = posted_date.slice(0, 7);
      cardByMonth.set(month, (cardByMonth.get(month) ?? 0) - amount);
    }
  }

  let payday = start;
  while (payday.getDay() !== 5) payday = addDays(payday, 1);
  for (; payday <= today; payday = addDays(payday, 14)) add("checking", payday, "Fernhill Studio Payroll", 2100, "Income");

  for (const first of months) {
    const on = (day: number) => new Date(first.getFullYear(), first.getMonth(), day);
    add("checking", on(1), "Alder Street Apartments", -1650, "Rent");
    add("checking", on(5), "City Power & Water", -between(95, 160), "Utilities");
    add("checking", on(12), "Wire transfer to family", -200, "Family remittance");
    add("card", on(3), "Streamly", -15.99, "Subscriptions");
    add("card", on(8), "Tunebox Music", -11.99, "Subscriptions");
    add("card", on(19), "Cloudshelf Storage", -2.99, "Subscriptions");
    // Both sides of a transfer, for the app to pair up by itself.
    add("checking", on(16), "Transfer to Northstar Invest", -500);
    add("brokerage", on(16), "Transfer from Ledger Bank", 500);
    add("checking", on(24), "Transfer to Emergency Fund", -250);
    add("savings", on(24), "Transfer from Everyday Checking", 250);
  }

  for (const d of days) {
    const weekday = d.getDay();
    if (weekday === 6) add("card", d, pick(["Greenleaf Market", "Corner Grocer"]), -between(68, 112), "Groceries");
    if (weekday === 2 || weekday === 5) add("card", d, pick(["Blue Bowl Café", "Juniper Kitchen", "Taco Loft", "Ramen House"]), -between(14, 46), "Dining & takeout");
    if (weekday === 1) add("card", d, pick(["QuickFuel", "Metro Transit"]), -between(22, 48), "Transportation");
    if (random() < 0.09) add("card", d, pick(["Harbor Goods", "North Retail", "Paper & Pine"]), -between(22, 130), "Shopping");
    if (random() < 0.06) add("card", d, pick(["Cinema Nine", "Concert Hall", "Pins & Arcade"]), -between(16, 62), "Entertainment");
  }

  const tripStart = addDays(today, -75);
  add("card", addDays(tripStart, -24), "Skyline Airlines", -418, "Travel & other");
  add("card", tripStart, "Seaside Guesthouse", -372, "Travel & other");
  add("card", addDays(tripStart, 1), "Harbor Grill", -58.4, "Dining & takeout");
  add("card", addDays(tripStart, 2), "Coastal Bike Hire", -36, "Travel & other");
  add("card", addDays(today, -118), "The Gift Shelf", -84, "Gifting");
  add("card", addDays(today, -9), "Little Lantern Shop", -27.5); // left uncategorized, to try that out
  const insurancePaid = addDays(today, -62);
  add("checking", insurancePaid, "Waypoint Car Insurance", -720, "Transportation");

  // Each month's card bill, paid in full on the 4th of the next one.
  for (const [month, total] of [...cardByMonth]) {
    const [year, m] = month.split("-").map(Number);
    const paidOn = new Date(year, m, 4);
    add("checking", paidOn, "Rewards Card Payment", -total);
    add("card", paidOn, "Payment received, thank you", total);
  }

  for (let i = 0; i < transactions.length; i += 500) {
    must("transactions", await admin.from("transactions").insert(transactions.slice(i, i + 500)).select("id"));
  }

  // --- Trip, spread payment ---
  must(
    "trip",
    await admin
      .from("trips")
      .insert({ owner_id: ownerId, name: "Coast weekend", start_date: dateStr(tripStart), end_date: dateStr(addDays(tripStart, 3)), kind: "personal", people: ["Sam Rivera", "Jordan Lee"] })
      .select("id"),
  );
  const insurance = must(
    "insurance",
    await admin.from("transactions").select("id").eq("owner_id", ownerId).eq("merchant", "Waypoint Car Insurance").single(),
  );
  must("spread payment", await admin.from("transaction_amortizations").insert({ owner_id: ownerId, transaction_id: insurance.id, months: 6 }).select("months"));

  // --- Splitwise: shared expenses, with the balance tracked by hand (no account is connected) ---
  const shared = [
    { description: "Dinner at Juniper Kitchen", cost: 126, daysAgo: 96, paid: 126, owed: 42, category: "Dining out" },
    { description: "Boat tour", cost: 180, daysAgo: 74, paid: 0, owed: 60, category: "Entertainment - Other" },
    { description: "Groceries for the weekend", cost: 66, daysAgo: 73, paid: 66, owed: 22, category: "Groceries" },
    { description: "Concert tickets", cost: 150, daysAgo: 31, paid: 150, owed: 50, category: "Music" },
  ];
  must(
    "shared expenses",
    await admin
      .from("splitwise_entries")
      .insert(
        shared.map((s, i) => ({
          owner_id: ownerId,
          splitwise_id: 900001 + i,
          description: s.description,
          cost: s.cost,
          currency_code: "USD",
          date: dateStr(addDays(today, -s.daysAgo)),
          my_paid_share: s.paid,
          my_owed_share: s.owed,
          counterparty_names: ["Sam Rivera", "Jordan Lee"],
          category_name: s.category,
          group_id: 900100,
        })),
      )
      .select("id"),
  );
  const owedToYou = shared.reduce((sum, s) => sum + Math.max(0, s.paid - s.owed), 0);
  const youOwe = shared.reduce((sum, s) => sum + Math.max(0, s.owed - s.paid), 0);
  must("friend balances", await admin.from("manual_splitwise_balances").insert({ owner_id: ownerId, owed_to_you: owedToYou, you_owe: youOwe }).select("owed_to_you"));

  // --- Holdings and their prices ---
  const prices: Database["public"]["Tables"]["ticker_price_history"]["Insert"][] = [];
  const brokerageByDay = new Map<string, number>();
  const holdings = HOLDINGS.map((h) => {
    let price = h.price;
    const shares = Math.round((h.invested / h.price) * 1000) / 1000;
    for (const d of days) {
      const isTradingDay = d.getDay() !== 0 && d.getDay() !== 6;
      if (isTradingDay) {
        price *= 1 + h.yearlyGrowth / 252 + (random() + random() + random() - 1.5) * 2 * h.wobble;
        prices.push({ symbol: h.symbol, price_date: dateStr(d), close: cents(price) });
      }
      brokerageByDay.set(dateStr(d), (brokerageByDay.get(dateStr(d)) ?? 0) + shares * price);
    }
    return {
      owner_id: ownerId,
      account_id: accountId.brokerage,
      simplefin_holding_id: h.symbol,
      symbol: h.symbol,
      description: h.description,
      shares,
      market_value: cents(shares * price),
      purchase_price: h.price,
      currency: "USD",
    };
  });
  for (let i = 0; i < prices.length; i += 500) {
    must("prices", await admin.from("ticker_price_history").upsert(prices.slice(i, i + 500), { onConflict: "symbol,price_date" }).select("symbol"));
  }
  must("holdings", await admin.from("holdings").insert(holdings).select("id"));

  // --- Balances, day by day ---
  const snapshots: Database["public"]["Tables"]["account_balance_snapshots"]["Insert"][] = [];
  const latest = {} as Record<AccountKey, number>;
  const opening: Record<Exclude<AccountKey, "brokerage">, number> = { checking: 2400, savings: 3200, card: 0 };
  for (const key of ["checking", "savings", "card"] as const) {
    const byDay = new Map<string, number>();
    for (const t of ledger[key]) byDay.set(t.date, (byDay.get(t.date) ?? 0) + t.amount);
    let balance = opening[key];
    for (const d of days) {
      balance += byDay.get(dateStr(d)) ?? 0;
      snapshots.push({ owner_id: ownerId, account_id: accountId[key], snapshot_date: dateStr(d), balance: cents(balance) });
    }
    latest[key] = cents(balance);
  }
  for (const [snapshot_date, value] of brokerageByDay) {
    snapshots.push({ owner_id: ownerId, account_id: accountId.brokerage, snapshot_date, balance: cents(value) });
  }
  latest.brokerage = cents(brokerageByDay.get(dateStr(today)) ?? 0);
  for (let i = 0; i < snapshots.length; i += 500) {
    must("balances", await admin.from("account_balance_snapshots").insert(snapshots.slice(i, i + 500)).select("id"));
  }
  const now = new Date().toISOString();
  for (const key of Object.keys(accountId) as AccountKey[]) {
    must("account balance", await admin.from("accounts").update({ balance: latest[key], balance_updated_at: now }).eq("id", accountId[key]).select("id"));
  }

  // --- Goals and budgets ---
  must(
    "goals",
    await admin
      .from("goals")
      .insert([
        { owner_id: ownerId, kind: "savings_rate", label: "Savings rate", target_value: 25 },
        { owner_id: ownerId, kind: "monthly_investing", label: "Monthly investing", target_value: 500 },
        { owner_id: ownerId, kind: "emergency_buffer", label: "Emergency fund", target_value: 15000 },
      ])
      .select("id"),
  );
  must(
    "budgets",
    await admin
      .from("budgets")
      .insert(Object.entries(BUDGETS).map(([name, monthly_amount]) => ({ owner_id: ownerId, category_id: categoryId[name], monthly_amount })))
      .select("id"),
  );
  // Saving a budget logs the change as made now. Date them from the start, so
  // the streak calendar judges the whole history against them.
  must(
    "budget history",
    await admin.from("budget_changes").update({ changed_at: new Date(start.getTime() + 12 * 3_600_000).toISOString() }).eq("owner_id", ownerId).select("category_id"),
  );

  must("weekly digest", await admin.from("ai_insights").insert({ owner_id: ownerId, content: WEEKLY_INSIGHTS as unknown as Json }).select("id"));
  must("investing digest", await admin.from("ai_investment_insights").insert({ owner_id: ownerId, content: INVESTMENT_INSIGHTS as unknown as Json }).select("id"));
  must(
    "sync times",
    await admin.from("cron_runs").insert(["daily_accounts", "daily_prices"].map((job) => ({ owner_id: ownerId, job, ran_at: now }))).select("job"),
  );

  // --- The app's own matching, the same calls a real sync makes ---
  for (const fn of ["sync_splitwise_expenses", "apply_category_rules", "refresh_transaction_flows", "apply_trip_auto_assignment"] as const) {
    const { error } = await user.rpc(fn);
    if (error) throw new Error(`Demo data, ${fn}: ${error.message}`);
  }
}
