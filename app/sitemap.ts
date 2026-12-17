import type { MetadataRoute } from "next";
import { absolute, sitemapPaths } from "@/lib/velio/seo";

export const dynamic = "force-static";

/** Public pages only. Internal routes (/admin, /checkout, /samtal) are never listed. */
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapPaths().map((path) => ({
    url: absolute(path),
    lastModified: new Date("2026-12-11"),
    changeFrequency: path === "/" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : 0.7,
  }));
}
