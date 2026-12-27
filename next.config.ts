import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server for the Docker image (see Dockerfile). Off
  // elsewhere: `next start` and Vercel don't use it.
  output: process.env.BUILD_STANDALONE === "true" ? "standalone" : undefined,
  // Keep pages you've visited in the browser's memory for 5 minutes, so
  // switching back to a tab is instant instead of re-rendering it. Server
  // actions that revalidatePath clear this; anything else that changes
  // data calls refreshAllPages() (src/app/(dashboard)/cache-actions.ts).
  // Memory only: nothing is written to the device, and closing the app
  // clears it.
  experimental: {
    staleTimes: { dynamic: 300 },
  },
  // Single-user private app — robots.txt alone doesn't stop an indexer that
  // reaches a page via an external link, so this header is the reliable
  // way to keep the whole domain out of search results. The rest are
  // standard defensive headers with no functional cost to this app (no
  // third-party embeds, no cross-origin framing use case, no reliance on
  // referrer leakage) — added as baseline hardening, not in response to
  // any specific finding.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Content-Security-Policy",
            value: "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
          },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
