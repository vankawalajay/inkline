// Server-only. Where Supabase is, read when a request comes in rather than
// baked in at build time, so one prebuilt image works for every install.
//
//   SUPABASE_PUBLIC_URL    the address the browser uses. "same-origin" means
//                          "whatever address this page was opened on", for
//                          setups that serve the app and Supabase together.
//   SUPABASE_INTERNAL_URL  optional: the address the server uses, when it
//                          isn't the browser's (e.g. http://kong:8000).
//   SUPABASE_ANON_KEY      the public key. Never the service-role key.
//
// The NEXT_PUBLIC_* names still work, so a Vercel deployment that uses them
// needs no change.
export const SAME_ORIGIN = "same-origin";

/** What the browser needs. Everything in here is visible to anyone who opens the page. */
export interface PublicSupabaseConfig {
  url: string;
  anonKey: string;
  cookieName: string;
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is not set. See .env.example.`);
  return value;
}

function publicUrl(): string {
  return required(process.env.SUPABASE_PUBLIC_URL || process.env.NEXT_PUBLIC_SUPABASE_URL, "SUPABASE_PUBLIC_URL");
}

export function supabaseAnonKey(): string {
  return required(process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "SUPABASE_ANON_KEY");
}

export function supabaseServiceRoleKey(): string {
  return required(process.env.SUPABASE_SERVICE_ROLE_KEY, "SUPABASE_SERVICE_ROLE_KEY");
}

/** The address server code talks to. */
export function supabaseServerUrl(): string {
  const internal = process.env.SUPABASE_INTERNAL_URL;
  if (internal) return internal;
  const url = publicUrl();
  if (url === SAME_ORIGIN) throw new Error("SUPABASE_INTERNAL_URL is required when SUPABASE_PUBLIC_URL is same-origin.");
  return url;
}

// supabase-js names the session cookie after the host it talks to. The server
// and the browser can use different hosts for the same Supabase, and would
// then look for different cookies, so both take the name from the public
// address. It's the name supabase-js would pick itself, so people already
// signed in stay signed in.
export function authCookieName(): string {
  const url = publicUrl();
  if (url === SAME_ORIGIN) return "sb-inkline-auth-token";
  return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
}

export function publicSupabaseConfig(): PublicSupabaseConfig {
  return { url: publicUrl(), anonKey: supabaseAnonKey(), cookieName: authCookieName() };
}
