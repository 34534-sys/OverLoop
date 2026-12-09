/**
 * HTTP security headers for every page (wired in next.config.ts).
 * Kept pure so the policy is unit-tested; the API keeps its own JSON-only responses.
 */
export function securityHeaders({ supabaseUrl = "", production }: { supabaseUrl?: string; production: boolean }) {
  const supabase = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl) ? ` ${supabaseUrl}` : "";
  const csp = [
    "default-src 'self'",
    // Next.js inlines its bootstrap scripts; the dev server also evals for hot reload.
    `script-src 'self' 'unsafe-inline'${production ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.tile.openstreetmap.org",
    "font-src 'self'",
    `connect-src 'self'${supabase}${production ? "" : " ws: http://localhost:*"}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const headers = [
    { key: "Content-Security-Policy", value: csp },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    // Camera for report and document photos, location for pinning a report; nothing else.
    { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(), payment=(), usb=(), interest-cohort=()" },
  ];
  if (production) headers.push({ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
  return headers;
}
