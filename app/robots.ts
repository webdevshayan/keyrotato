import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-url";

/**
 * robots.txt: the landing page is for crawlers; the admin surface and the
 * machine endpoints (/api, the /v1 OpenAI-compatible gateway) are not.
 */
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/api", "/v1"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
