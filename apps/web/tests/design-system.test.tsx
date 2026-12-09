import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test } from "vitest";
import { ThemeToggle } from "@/components/theme-toggle";
import { th } from "@/lib/i18n/th";

const root = join(__dirname, "..");
const css = readFileSync(join(root, "app/globals.css"), "utf8");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}
const files = [...sources(join(root, "components")), ...sources(join(root, "app"))].map((p) => ({
  p: p.slice(root.length + 1),
  text: readFileSync(p, "utf8"),
}));

/** Body of a `@utility name { … }` block in globals.css. */
const utility = (name: string) => css.match(new RegExp(`@utility ${name} \\{([^}]*)\\}`))?.[1] ?? "";

describe("type scale: nothing below 14px", () => {
  test("no component uses text-[10px] or text-[11px] (or any pixel size under 14)", () => {
    const offenders = files.flatMap(({ p, text }) =>
      [...text.matchAll(/text-\[(\d+)px\]/g)].filter((m) => Number(m[1]) < 14).map((m) => `${p}: ${m[0]}`));
    expect(offenders).toEqual([]);
  });

  test("base size is 17px and the smallest step (text-xs) is at least 14px", () => {
    expect(css).toMatch(/html\s*\{[^}]*font-size:\s*106\.25%/);
    const xs = Number(css.match(/--text-xs:\s*([\d.]+)rem/)?.[1]);
    expect(xs * 17).toBeGreaterThanOrEqual(14);
  });
});

describe("controls", () => {
  test("buttons are at least 48px tall with base-size text", () => {
    expect(utility("btn")).toContain("min-h-12");
    expect(utility("btn")).toContain("text-base");
  });

  test("no button is shrunk below 48px", () => {
    const offenders = files.filter(({ text }) => /\bmin-h-(8|9|10)\b/.test(text)).map(({ p }) => p);
    expect(offenders).toEqual([]);
  });

  test("one clear focus ring for links, buttons and form fields", () => {
    const rule = css.match(/([^{}]*):focus-visible\s*\{([^}]*)\}/);
    expect(rule).toBeTruthy();
    for (const el of ["a", "button", "input", "select", "textarea", "summary"]) expect(rule![1]).toMatch(new RegExp(`\\b${el}\\b`));
    expect(rule![2]).toMatch(/outline:\s*3px solid/);
  });
});

describe("kickers are short Thai labels", () => {
  test("kicker style is text-sm and not uppercase", () => {
    expect(utility("kicker")).toContain("text-sm");
    expect(utility("kicker")).not.toContain("uppercase");
    expect(utility("eyebrow")).not.toContain("uppercase");
  });

  test("every kicker is written in Thai", () => {
    const thai = /[฀-๿]/;
    // Kicker texts live in the Thai dictionary under keys named "kicker"; pages pass them via t().
    const kickers: [string, string][] = [];
    const walk = (node: unknown, path: string) => {
      if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) {
        if (k === "kicker" && typeof v === "string") kickers.push([`${path}.${k}`, v]);
        else walk(v, `${path}.${k}`);
      }
    };
    walk(th, "th");
    expect(kickers.length).toBeGreaterThanOrEqual(5);
    expect(kickers.filter(([, k]) => !thai.test(k))).toEqual([]);
    expect(files.filter(({ text }) => /kicker="/.test(text)).map(({ p }) => p)).toEqual([]);
  });
});

describe("light/dark toggle", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  test("dark colours follow data-theme as well as the system setting", () => {
    expect(css).toMatch(/:root\[data-theme="dark"\]/);
    expect(css).toMatch(/:root:not\(\[data-theme="light"\]\)/);
  });

  test("switches the page between dark and light, with visible text, and remembers the choice", async () => {
    render(<ThemeToggle />);
    const button = screen.getByRole("button", { name: "โหมดมืด" });
    expect(button.textContent).toContain("โหมดมืด");
    await userEvent.click(button);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(button.textContent).toContain("โหมดสว่าง");
    expect(screen.getByRole("button", { name: "โหมดสว่าง" })).toBe(button);
    await userEvent.click(button);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("theme")).toBe("light");
  });
});
