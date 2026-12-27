// Phrase pools for the Overview greeting — varies by time of day and day of
// week, with a little randomness so it doesn't read the same on every
// visit. Phrases are full strings with a "{name}" placeholder rather than a
// single filled-in word, so day-specific ones ("Almost the weekend, {name}")
// can vary in shape too, not just vocabulary — the name is substituted in
// last, in overviewGreeting() itself.

type TimeBucket = "night" | "morning" | "afternoon" | "evening";

function timeBucket(hour: number): TimeBucket {
  if (hour < 5) return "night";
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  if (hour < 22) return "evening";
  return "night";
}

const TIME_PHRASES: Record<TimeBucket, string[]> = {
  morning: ["Good morning, {name}", "Rise and shine, {name}", "Morning, {name}"],
  afternoon: ["Good afternoon, {name}", "Afternoon, {name}", "Hope the day's going well, {name}"],
  evening: ["Good evening, {name}", "Evening, {name}"],
  night: ["Good night, {name}", "Burning the midnight oil, {name}?", "Up late, {name}?"],
};

// Keyed by Date#getDay(): 0 = Sunday … 6 = Saturday.
const DAY_PHRASES: Partial<Record<number, string[]>> = {
  0: ["Happy Sunday, {name}", "Hope you're having a good weekend, {name}"],
  1: ["Happy Monday, {name}", "New week, {name}"],
  5: ["Happy Friday, {name}", "Almost the weekend, {name}"],
  6: ["Happy Saturday, {name}", "Hope you're having a good weekend, {name}"],
};

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

// `hour` and `dayOfWeek` should already be in the user's time zone
// (localHour(), localToday().getDay()) — this just combines the two phrase
// pools and picks one. Without a `name` (anyone who hasn't been through the
// first-name/last-name onboarding step yet) the address is dropped.
export function overviewGreeting(hour: number, dayOfWeek: number, name?: string): string {
  const pool = [...TIME_PHRASES[timeBucket(hour)], ...(DAY_PHRASES[dayOfWeek] ?? [])];
  const phrase = pickRandom(pool);
  // No name yet: drop the address entirely ("Rise and shine") rather than
  // filling in "there", which only reads naturally after "Hi"/"Good morning".
  return name ? phrase.replace("{name}", name) : phrase.replace(/,? \{name\}/, "");
}
