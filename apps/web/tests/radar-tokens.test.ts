import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
const layout = readFileSync(join(__dirname, "../app/layout.tsx"), "utf8");

/** Token values from one CSS block (the first match of `selector {`). */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector + " {");
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const light = block(":root");
const dark = block(':root[data-theme="dark"]');

test("community radar theme: paper page, forest green, ember only for signals, forest control room", () => {
  expect(light.bg).toBe("#f7f8f4");
  expect(light.brand).toBe("#21453b");
  expect(light["brand-strong"]).toBe("#1e3831");
  expect(light.signal).toBe("#a84422");
  expect(light["surface-2"]).toBe("#e8eee7");
  expect(light.sidebar).toBe("#102222");
  expect(dark.bg).toBe("#0b1919");
  expect(dark["signal-button"]).toBe("#e88b55");
});

// Every pair the design puts text on, in both themes (4.5:1 for body-size text).
const pairs: [fg: string, bg: string][] = [
  ["text", "bg"], ["text", "surface"], ["text", "surface-2"],
  ["muted", "bg"], ["muted", "surface"], ["muted", "surface-2"],
  ["brand-strong", "bg"], ["brand-strong", "brand-soft"],
  ["on-brand", "brand"], ["brand", "bg"],
  ["success", "success-soft"], ["accent", "accent-soft"], ["danger", "danger-soft"], ["info", "info-soft"],
  ["sidebar-ink", "sidebar"], ["sidebar-muted", "sidebar"],
  ["signal", "bg"], ["signal", "signal-soft"], ["signal-strong", "signal-soft"], ["on-brand", "signal-button"],
];

describe.each([["light", light], ["dark", dark]] as const)("%s theme contrast", (_name, t) => {
  test.each(pairs)("%s on %s ≥ 4.5:1", (fg, bg) => {
    expect(t[fg], fg).toBeTruthy();
    expect(t[bg], bg).toBeTruthy();
    expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

test("the system dark mode block matches the explicit dark theme", () => {
  const start = css.indexOf("@media (prefers-color-scheme: dark)");
  const sys = css.slice(start, css.indexOf("}\n}", start));
  for (const [k, v] of Object.entries(dark)) expect(sys, k).toContain(`--${k}: ${v}`);
});

test("IBM Plex Sans Thai for text and IBM Plex Mono for codes; no Noto", () => {
  expect(layout).toContain("IBM_Plex_Sans_Thai");
  expect(layout).toContain("IBM_Plex_Mono");
  expect(layout).not.toContain("Noto_Sans_Thai");
  expect(css).toMatch(/--font-mono:\s*var\(--font-code\)/);
});

// Officer desk: the dark "control room" from the redesign preview, on screen only.
const room = block(".control-room");

test("the officer desk uses the preview's control-room palette", () => {
  expect(room.bg).toBe("#0b1217");
  expect(room.surface).toBe("#121c23");
  expect(room["surface-2"]).toBe("#18252e");
  expect(room.border).toBe("#253540");
  expect(room.text).toBe("#e7eef2");
  expect(room.signal).toBe("#ff8a4c");
  expect(room.brand).toBe("#5fc3c9");
  expect(room.accent).toBe("#f2b84b");
  expect(css).toMatch(/@media screen\s*{\s*\.control-room\s*{/);
});

describe("control-room contrast", () => {
  test.each(pairs)("%s on %s ≥ 4.5:1", (fg, bg) => {
    expect(room[fg], fg).toBeTruthy();
    expect(room[bg], bg).toBeTruthy();
    expect(contrast(room[fg], room[bg])).toBeGreaterThanOrEqual(4.5);
  });
});
