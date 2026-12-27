import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isCronRequest } from "@/lib/cron-auth";
import { authCookieName, supabaseAnonKey, supabaseServerUrl } from "@/lib/supabase/config";

// Reachable without signing in. /setup is the first-run screen, which checks
// for itself that no owner exists yet; /api/health only says up or down.
const PUBLIC_PATHS = ["/setup", "/api/health"];

// Refreshes the Supabase session on every request and gates every route
// except /login behind it. There is no public sign-up: the first-run screen
// (/setup) creates the owner's account once, then closes for good.
// Each user brings their own SimpleFIN/Splitwise/Anthropic credentials via
// /settings; Postgres RLS keeps their data scoped to their own owner_id.
export async function proxy(request: NextRequest) {
  // Vercel Cron requests carry no browser session cookie at all — without
  // this, the redirect-to-/login below fires before the route's own
  // CRON_SECRET check ever runs, so a valid cron request never even reaches
  // its handler. Each route re-validates the secret itself; this only lets
  // it past the cookie gate.
  if (isCronRequest(request)) {
    return NextResponse.next({ request });
  }

  // /auth/callback exchanges an invite/magic-link code for a session — it
  // must run before any session cookie exists, so it can't sit behind the
  // "no user -> /login" gate below the way every other route does.
  if (request.nextUrl.pathname.startsWith("/auth/callback")) {
    return NextResponse.next({ request });
  }

  if (PUBLIC_PATHS.includes(request.nextUrl.pathname)) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    supabaseServerUrl(),
    supabaseAnonKey(),
    {
      cookieOptions: { name: authCookieName() },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getClaims() verifies the session JWT locally against the project's
  // signing keys (cached for 10 minutes), refreshing an expired session
  // first, instead of asking the Auth server on every request.
  const { data: claimsData } = await supabase.auth.getClaims();
  const user = claimsData?.claims ?? null;

  const isLoginRoute = request.nextUrl.pathname.startsWith("/login");

  if (!user && !isLoginRoute) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    return NextResponse.redirect(loginUrl);
  }

  // ?step=code asks for the second half of a two-step login. Whether one is
  // needed is decided by the database (see the dashboard layout), not here.
  if (user && isLoginRoute && !request.nextUrl.searchParams.has("step")) {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    return NextResponse.redirect(homeUrl);
  }

  return response;
}

export const config = {
  // robots.txt excluded too — crawlers need to fetch it unauthenticated to
  // ever see the Disallow rule; redirecting it to /login would defeat it.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
