import type { NextConfig } from "next";
import { securityHeaders } from "./lib/security-headers";

// Single-container deploy (root Dockerfile): the browser calls /api/v1/* on the website and Next
// proxies it to the Go API inside the container. Set at build time by the Dockerfile.
const apiProxy = process.env.API_PROXY_TARGET;

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  experimental: {
    // Report photo checks and chat answers can take a while; the rewrite proxy defaults to 30 s.
    proxyTimeout: 60_000,
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: securityHeaders({
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
        production: process.env.NODE_ENV === "production",
      }),
    }];
  },
  async rewrites() {
    if (!apiProxy) return [];
    return [
      { source: "/api/v1/:path*", destination: `${apiProxy}/api/v1/:path*` },
      { source: "/healthz", destination: `${apiProxy}/healthz` },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
