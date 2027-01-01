import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-url";

/**
 * sitemap.xml: the landing page — the only public content route.
 */
export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, changeFrequency: "weekly", priority: 1 },
  ];
}
