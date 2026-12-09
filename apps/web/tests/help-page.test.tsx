import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import HelpPage from "@/app/(public)/help/page";
import { parseReportCode } from "@/components/report-code-form";

test("one illustrated card per radar task", async () => {
  render(await HelpPage());
  const cards = screen.getAllByRole("article");
  expect(cards.map((c) => within(c).getByRole("heading", { level: 2 }).textContent)).toEqual(["แจ้งเหตุ", "ติดตามเรื่องแจ้ง", "ดูแผนที่เรดาร์", "โต๊ะเจ้าหน้าที่"]);
  for (const c of cards) {
    expect(within(c).getByRole("img")).toBeTruthy();
    expect(within(c).getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
  }
});

test("cards lead to radar pages only, and following a report takes its RP code", async () => {
  render(await HelpPage());
  const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
  expect(hrefs).toEqual(expect.arrayContaining(["/report", "/radar", "/desk"]));
  for (const gone of ["/scan", "/drop-points", "/tracking", "/staff", "/guide", "/me"]) expect(hrefs).not.toContain(gone);
  expect(screen.getByLabelText("รหัสติดตาม")).toBeTruthy();
});

test("report codes are read the way people type them", () => {
  expect(parseReportCode("rp-7k3p-9q")).toBe("RP-7K3P-9Q");
  expect(parseReportCode(" RP 7K3P 9Q ")).toBe("RP-7K3P-9Q");
  expect(parseReportCode("7k3p9q")).toBe("RP-7K3P-9Q");
  expect(parseReportCode("https://example.org/report/RP-7K3P-9Q")).toBe("RP-7K3P-9Q");
  expect(parseReportCode("RP-12")).toBeNull();
  expect(parseReportCode("")).toBeNull();
});

test("has a print button and an A4 print layout", async () => {
  render(await HelpPage());
  expect(screen.getByRole("button", { name: /พิมพ์/ })).toBeTruthy();
  const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
  expect(css).toMatch(/@page manual\s*\{[^}]*size:\s*A4/);
  expect(css).toMatch(/\.print-manual\s*\{[^}]*page:\s*manual/);
});
