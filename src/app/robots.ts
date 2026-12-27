import type { MetadataRoute } from "next";

// Single-user private app — nothing here should ever show up in search
// results. Paired with the X-Robots-Tag header in next.config.ts, since
// robots.txt alone doesn't stop indexing of a page reached via an external
// link.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      disallow: "/",
    },
  };
}
