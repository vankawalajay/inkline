// Split from cron-session.ts (which pulls in @supabase/supabase-js) so that
// proxy.ts, which runs on every request, only loads this small check.

// Constant-time comparison, so response time can't give a secret away.
export function timingSafeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// Vercel Cron sends `Authorization: Bearer $CRON_SECRET` on every scheduled
// invocation — this is how a route tells "a real cron trigger" apart from
// a random request. Timing-safe comparison so response time can't leak the
// secret byte-by-byte.
export function isCronRequest(request: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  return timingSafeStringEqual(provided, expected);
}

/**
 * The GET side of a route that does something. Schedulers send GET with the
 * secret; the app's own buttons send POST. Anything else is refused, so
 * following a link while signed in can't start a sync or a paid Claude run.
 */
export function cronOnly(handler: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> =>
    isCronRequest(request) ? handler(request) : Response.json({ error: "Use POST" }, { status: 405, headers: { Allow: "POST" } });
}
