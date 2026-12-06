import { expect, test } from "vitest";
import { securityHeaders } from "@/lib/security-headers";

const get = (h: { key: string; value: string }[], key: string) => h.find((x) => x.key === key)?.value ?? "";

test("every page gets a content security policy that only trusts our own origin, Supabase and the map tiles", () => {
  const h = securityHeaders({ supabaseUrl: "https://abcd.supabase.co", production: true });
  const csp = get(h, "Content-Security-Policy");
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("base-uri 'self'");
  expect(csp).toMatch(/connect-src 'self' https:\/\/abcd\.supabase\.co/);
  expect(csp).toMatch(/img-src [^;]*https:\/\/\*\.tile\.openstreetmap\.org/);
  expect(csp).not.toContain("unsafe-eval"); // only allowed for the dev server's hot reload
});

test("the dev server may eval for hot reload; production may not", () => {
  expect(get(securityHeaders({ production: false }), "Content-Security-Policy")).toContain("'unsafe-eval'");
});

test("browser hardening headers", () => {
  const h = securityHeaders({ production: true });
  expect(get(h, "X-Content-Type-Options")).toBe("nosniff");
  expect(get(h, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  expect(get(h, "X-Frame-Options")).toBe("DENY");
  expect(get(h, "Permissions-Policy")).toContain("camera=(self)");
  expect(get(h, "Permissions-Policy")).toContain("geolocation=(self)");
  expect(get(h, "Permissions-Policy")).toContain("microphone=()");
  expect(get(h, "Strict-Transport-Security")).toMatch(/max-age=\d{7,}/);
});

test("HSTS is not sent by the local dev server (plain http)", () => {
  expect(get(securityHeaders({ production: false }), "Strict-Transport-Security")).toBe("");
});
