import type { MetadataRoute } from "next";
import { BASE_PATH, SITE_URL } from "@/lib/velio/seo";

export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: `${BASE_PATH}/`,
      disallow: ["/admin", "/checkout", "/samtal", "/api"].map((path) => `${BASE_PATH}${path}`),
    },
    sitemap: `${SITE_URL}${BASE_PATH}/sitemap.xml`,
  };
}
