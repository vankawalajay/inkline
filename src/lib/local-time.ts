// Servers usually run in UTC, so `new Date().getDate()` there can already be
// tomorrow for the person looking at the page — exactly when daily balances and
// live figures stop agreeing — and an hour-of-day greeting is wrong most of the
// day. Every "today" and "current hour" goes through here with the user's own
// time zone instead: the one picked in Settings (see lib/user-settings.ts).
export const DEFAULT_TIME_ZONE = "America/New_York";

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function partsIn(timeZone: string, date: Date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24 };
}

// A Date at local midnight of "today" by that time zone's calendar — its own
// .getFullYear()/.getMonth()/.getDate() are correct regardless of what
// timezone the running process itself is in.
export function localToday(timeZone: string): Date {
  const { year, month, day } = partsIn(timeZone);
  return new Date(year, month - 1, day);
}

export function localHour(timeZone: string): number {
  return partsIn(timeZone).hour;
}

// Bank/card transactions take several days to finish posting after
// month-end — flipping every "current month" view over at midnight on the
// 1st shows a falsely-empty new month (and a falsely-final previous one)
// while that trickle is still arriving. This is the single grace-period
// length for the whole app: every page that needs to answer "which month
// are we currently reporting on" should derive it from activeMonthStart()
// below rather than rolling its own, so they can never drift out of sync
// with each other (originally introduced, at 7 days, only on the Budget
// tab — unified here to 5 and shared everywhere else that needed it).
export const MONTH_ROLLOVER_GRACE_DAYS = 5;

export function isInMonthRolloverGrace(today: Date): boolean {
  return today.getDate() <= MONTH_ROLLOVER_GRACE_DAYS;
}

// First-of-month Date for whichever month should currently be treated as
// "active" — the previous month through the grace window, the real
// current month after it. Only for "which month is this" display/bucketing
// logic; real-time figures (net worth, account balances, weekday
// greetings, a rolling trailing-N-day rate) should keep using the real
// `today` they're passed, not this.
export function activeMonthStart(today: Date): Date {
  return isInMonthRolloverGrace(today)
    ? new Date(today.getFullYear(), today.getMonth() - 1, 1)
    : new Date(today.getFullYear(), today.getMonth(), 1);
}

// For the "...switches to the new month on the Nth" grace-period captions
// — only ever called with small day-of-month numbers (1-31).
export function ordinalSuffix(n: number): string {
  if (n % 10 === 1 && n % 100 !== 11) return "st";
  if (n % 10 === 2 && n % 100 !== 12) return "nd";
  if (n % 10 === 3 && n % 100 !== 13) return "rd";
  return "th";
}
