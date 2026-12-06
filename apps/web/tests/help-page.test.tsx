import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import HelpPage from "@/app/(public)/help/page";

test("one illustrated card per task: ตรวจของ, ส่งของ, ติดตาม, เจ้าหน้าที่", () => {
  render(<HelpPage />);
  const cards = screen.getAllByRole("article");
  expect(cards.map((c) => within(c).getByRole("heading", { level: 2 }).textContent)).toEqual(["ตรวจของ", "ส่งของ", "ติดตาม", "เจ้าหน้าที่"]);
  for (const c of cards) {
    expect(within(c).getByRole("img")).toBeTruthy();
    expect(within(c).getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
  }
});

test("has a print button and an A4 print layout", () => {
  render(<HelpPage />);
  expect(screen.getByRole("button", { name: /พิมพ์/ })).toBeTruthy();
  const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
  expect(css).toMatch(/@page manual\s*\{[^}]*size:\s*A4/);
  expect(css).toMatch(/\.print-manual\s*\{[^}]*page:\s*manual/);
});
