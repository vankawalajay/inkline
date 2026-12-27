"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// Invite links sent from the Supabase Dashboard/Admin API are always
// server-initiated, so there's never a client-side PKCE code_verifier —
// Supabase redirects here with the session tokens in a URL *hash fragment*
// (#access_token=...&refresh_token=...) instead of a ?code= query param.
// Hash fragments never reach a server (a route.ts handler can't see them
// at all), so this has to be a client component that reads
// window.location itself. Still checks for ?code= first in case a future
// flow (password recovery initiated from the app) does use PKCE.
export default function AuthCallbackPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();

    (async () => {
      const url = new URL(window.location.href);
      const code = url.searchParams.get("code");

      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) {
          setError(error.message);
          return;
        }
        router.replace("/auth/set-password");
        return;
      }

      const hash = new URLSearchParams(window.location.hash.slice(1));
      const access_token = hash.get("access_token");
      const refresh_token = hash.get("refresh_token");

      if (access_token && refresh_token) {
        const { error } = await supabase.auth.setSession({ access_token, refresh_token });
        if (error) {
          setError(error.message);
          return;
        }
        router.replace("/auth/set-password");
        return;
      }

      // Fallback: the browser client's own detectSessionInUrl may have
      // already consumed the hash before this effect ran.
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session) {
        router.replace("/auth/set-password");
        return;
      }

      setError("This link is invalid or has expired — ask for a new invite.");
    })();
  }, [router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-paper px-4">
      <div className="text-center max-w-sm">
        <div className="font-[var(--font-display)] text-2xl font-semibold tracking-tight mb-4">
          Inkline<span className="text-accent">.</span>
        </div>
        {error ? (
          <p className="text-sm text-critical">{error}</p>
        ) : (
          <p className="text-sm text-muted">Signing you in…</p>
        )}
      </div>
    </div>
  );
}
