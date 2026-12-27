import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/database.types";
import type { PublicSupabaseConfig } from "@/lib/supabase/config";

declare global {
  interface Window {
    /** Written into the page by the root layout. */
    __INKLINE__?: PublicSupabaseConfig;
  }
}

// Components that use this are also rendered once on the server, where there
// is no window. Nothing is fetched during that pass, so a placeholder is enough.
const SERVER_RENDER: PublicSupabaseConfig = { url: "http://localhost", anonKey: "server-render", cookieName: "server-render" };

export function createClient() {
  const config = typeof window === "undefined" ? SERVER_RENDER : window.__INKLINE__;
  if (!config) throw new Error("Inkline's settings are missing from the page. Reload it.");
  const url = config.url === "same-origin" ? window.location.origin : config.url;
  return createBrowserClient<Database>(url, config.anonKey, { cookieOptions: { name: config.cookieName } });
}
