// Runs the scheduled syncs on a self-hosted install, where there's no Vercel to
// do it. vercel.json is the one list of what runs when, for both. Times are UTC.
import { readFileSync, writeFileSync } from "node:fs";

const APP_URL = process.env.APP_URL || "http://app:3800";
const CONFIG = process.env.SCHEDULE_FILE || new URL("../vercel.json", import.meta.url);
// When this last ran, to know what was missed while the computer was off.
const STATE_FILE = process.env.STATE_FILE || "/tmp/inkline-last-minute";
// Longer than any sync route's own limit (300 seconds).
const TIMEOUT_MS = 330_000;
const MINUTE_MS = 60_000;
const WEEK_MINUTES = 7 * 24 * 60;

const log = (message) => console.log(`${new Date().toISOString()} ${message}`);
const thisMinute = () => Math.floor(Date.now() / MINUTE_MS);

/** One cron field: "*", "5", "1-5", "*\/15" or "1,15". */
export function fieldMatches(field, value, min) {
  return field.split(",").some((part) => {
    const [range, step = "1"] = part.split("/");
    const every = Number(step);
    if (range === "*") return (value - min) % every === 0;
    const [from, to = part.includes("/") ? Infinity : from] = range.split("-").map(Number);
    return value >= from && value <= to && (value - from) % every === 0;
  });
}

export function isDue(schedule, date) {
  const [minute, hour, day, month, weekday] = schedule.trim().split(/\s+/);
  const dayOk = fieldMatches(day, date.getUTCDate(), 1);
  const weekdayOk = fieldMatches(weekday, date.getUTCDay(), 0) || (date.getUTCDay() === 0 && fieldMatches(weekday, 7, 0));
  return (
    fieldMatches(minute, date.getUTCMinutes(), 0) &&
    fieldMatches(hour, date.getUTCHours(), 0) &&
    fieldMatches(month, date.getUTCMonth() + 1, 1) &&
    // Cron's own rule: when both are given, either one is enough.
    (day !== "*" && weekday !== "*" ? dayOk || weekdayOk : dayOk && weekdayOk)
  );
}

/**
 * What to run for the minutes after `last`, up to and including `now`. Each
 * path once, however often it was missed: a computer that was asleep at every
 * sync time still catches up when it wakes. Looks back a week at most, the
 * longest gap between two runs of anything in vercel.json.
 */
export function dueSince(crons, last, now) {
  const paths = new Set();
  for (let m = Math.max(last + 1, now - WEEK_MINUTES + 1); m <= now; m++) {
    for (const job of crons) if (isDue(job.schedule, new Date(m * MINUTE_MS))) paths.add(job.path);
  }
  return [...paths];
}

async function appIsReady() {
  try {
    return (await fetch(new URL("/api/health", APP_URL), { signal: AbortSignal.timeout(10_000) })).ok;
  } catch {
    return false;
  }
}

async function run(path) {
  const started = Date.now();
  try {
    const res = await fetch(new URL(path, APP_URL), {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.arrayBuffer();
    log(`${path} ${res.status} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  } catch (err) {
    // No retry: the next scheduled run catches up.
    log(`${path} failed: ${err instanceof Error ? err.message : err}`);
  }
}

function lastMinuteSeen() {
  try {
    return Number(readFileSync(STATE_FILE, "utf8")) || 0;
  } catch {
    return 0; // Never ran, or a new container: treat everything as missed.
  }
}

/** Runs until stopped. `hourly` is an extra job, run at start and then every hour. */
export function start({ hourly } = {}) {
  if (!process.env.CRON_SECRET) {
    console.error("CRON_SECRET is not set, so the app would refuse every sync.");
    process.exit(1);
  }
  const { crons } = JSON.parse(readFileSync(CONFIG, "utf8"));
  log(`${crons.length} scheduled jobs, calling ${APP_URL}`);

  let last = lastMinuteSeen();
  let nextHourly = 0;
  let busy = false;

  // One job at a time, in order. Whatever comes due meanwhile is found by the
  // next tick, because `last` only moves on when a batch is started.
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const now = thisMinute();
      const paths = now > last ? dueSince(crons, last, now) : [];
      // Right after a start or a wake-up the app may not be answering yet.
      if ((paths.length > 0 || Date.now() >= nextHourly) && !(await appIsReady())) return;
      last = now;
      writeFileSync(STATE_FILE, String(now));
      for (const path of paths) await run(path);
      if (hourly && Date.now() >= nextHourly) {
        nextHourly = Date.now() + 60 * MINUTE_MS;
        await hourly();
      }
    } catch (err) {
      log(err instanceof Error ? err.message : String(err));
    } finally {
      busy = false;
    }
  }

  void tick();
  setInterval(tick, 10_000);
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
}

// `node docker/scheduler.mjs` still works by itself, without backups.
if (import.meta.main) start();
