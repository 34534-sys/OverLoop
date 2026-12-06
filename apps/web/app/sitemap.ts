import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/server-api";

/** Public radar pages only; the old drop-off and tracking pages are no longer promoted. */
export default function sitemap(): MetadataRoute.Sitemap {
  const page = (path: string, priority: number, changeFrequency: "daily" | "weekly" | "monthly") => ({
    url: `${SITE_URL}${path}`,
    changeFrequency,
    priority,
  });
  return [
    page("/", 1, "daily"),
    page("/report", 0.9, "monthly"),
    page("/radar", 0.9, "daily"),
    page("/radar-analysis", 0.6, "monthly"),
  ];
}
