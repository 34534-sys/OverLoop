import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// Server components read the `lang` cookie through next/headers. Tests have no request, so a small
// cookie jar stands in: empty means Thai (the default); tests can set it via globalThis.__cookies.
const jar = vi.hoisted(() => {
  const map = new Map<string, string>();
  (globalThis as { __cookies?: Map<string, string> }).__cookies = map;
  return map;
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined) }),
}));

afterEach(() => {
  cleanup();
  jar.clear();
  document.cookie = "lang=; path=/; max-age=0";
});
