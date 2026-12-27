export type Granularity = "1D" | "1W" | "1M" | "1Q" | "1Y";

function mondayOf(d: Date): Date {
  const day = d.getDay(); // 0 = Sun .. 6 = Sat
  const diff = (day === 0 ? -6 : 1) - day;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diff);
  return monday;
}

/** Bucket keys are plain strings that also sort correctly lexicographically — no separate date-parsing needed to order buckets. */
export function bucketKey(dateStr: string, g: Granularity): string {
  const d = new Date(dateStr + "T00:00:00");
  switch (g) {
    case "1D":
      return dateStr;
    case "1W":
      return mondayOf(d).toISOString().slice(0, 10);
    case "1M":
      return dateStr.slice(0, 7);
    case "1Q":
      return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`;
    case "1Y":
      return String(d.getFullYear());
  }
}

export function bucketLabel(key: string, g: Granularity): string {
  switch (g) {
    case "1D":
    case "1W": {
      const d = new Date(key + "T00:00:00");
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    case "1M": {
      const [y, m] = key.split("-");
      return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString("en-US", { month: "short", year: "2-digit" });
    }
    case "1Q":
      return key.replace("-", " ");
    case "1Y":
      return key;
  }
}

/** A bucket's dates: inclusive `from`, exclusive `to`, both YYYY-MM-DD. */
export function bucketRange(key: string, g: Granularity): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  switch (g) {
    case "1D":
    case "1W": {
      const start = new Date(key + "T00:00:00");
      const end = new Date(start);
      end.setDate(start.getDate() + (g === "1D" ? 1 : 7));
      return { from: fmt(start), to: fmt(end) };
    }
    case "1M": {
      const [y, m] = key.split("-").map(Number);
      return { from: fmt(new Date(y, m - 1, 1)), to: fmt(new Date(y, m, 1)) };
    }
    case "1Q": {
      const [y, q] = key.split("-Q").map(Number);
      return { from: fmt(new Date(y, (q - 1) * 3, 1)), to: fmt(new Date(y, q * 3, 1)) };
    }
    case "1Y": {
      const y = Number(key);
      return { from: fmt(new Date(y, 0, 1)), to: fmt(new Date(y + 1, 0, 1)) };
    }
  }
}

export interface DailyFlow {
  date: string; // yyyy-mm-dd
  income: number;
  expense: number;
}

export interface FlowBucket {
  key: string;
  label: string;
  income: number;
  expense: number;
}

/** Assumes `daily` is dense (one entry per calendar day, zero-filled) so every bucket in range is represented, even ones with no transactions. */
export function bucketFlow(daily: DailyFlow[], g: Granularity): FlowBucket[] {
  const map = new Map<string, FlowBucket>();
  for (const d of daily) {
    const key = bucketKey(d.date, g);
    const entry = map.get(key) ?? { key, label: bucketLabel(key, g), income: 0, expense: 0 };
    entry.income += d.income;
    entry.expense += d.expense;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export interface DailyValue {
  date: string;
  value: number;
}

export interface ValueBucket {
  key: string;
  label: string;
  value: number;
}

/** Takes the LAST value seen in each bucket (a level, not a sum) — right for net worth, wrong for flow. */
export function bucketLastValue(daily: DailyValue[], g: Granularity): ValueBucket[] {
  const map = new Map<string, number>();
  for (const d of daily) {
    map.set(bucketKey(d.date, g), d.value);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, value]) => ({ key, label: bucketLabel(key, g), value }));
}

/**
 * A per-day savings rate divides by that single day's income, which is
 * usually zero (paychecks land a couple times a month, not daily) — the
 * ratio swings between 0% and wild negative numbers and means nothing.
 * Rolling 30-day income/expense fixes that at every grain, day included.
 */
export function rollingSavingsRate(daily: DailyFlow[], windowDays = 30): DailyValue[] {
  const result: DailyValue[] = [];
  let windowStart = 0;
  let income = 0;
  let expense = 0;
  for (let i = 0; i < daily.length; i++) {
    income += daily[i].income;
    expense += daily[i].expense;
    while (i - windowStart >= windowDays) {
      income -= daily[windowStart].income;
      expense -= daily[windowStart].expense;
      windowStart++;
    }
    // A few cents of income (all the trailing window has at the very start
    // of a history, before 30 days have accumulated) divides into a
    // meaningless five- or six-figure percentage — same failure mode as the
    // single-day case, just relocated to the first ~30 days instead of
    // eliminated. $100 is comfortably below any real paycheck but well
    // above stray cents, so it only suppresses the underpowered window.
    const rate = income >= 100 ? Math.round(((income - expense) / income) * 100) : 0;
    result.push({ date: daily[i].date, value: rate });
  }
  return result;
}
