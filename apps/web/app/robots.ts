import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/server-api";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/me", "/staff", "/chain", "/admin", "/login"] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
