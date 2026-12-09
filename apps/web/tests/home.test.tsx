import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/server-api", () => ({ getPublicRadar: async () => null, SITE_URL: "http://x" }));
vi.mock("@/components/home-signals", () => ({ HomeSignals: () => <div data-testid="home-signals" /> }));

import Home from "@/app/(public)/page";

test("the hero says what to report over an illustration that is labelled as one", async () => {
  render(await Home());
  const hero = screen.getByRole("region", { name: /แจ้งเหตุได้ทันที/ });
  expect(within(hero).getByRole("heading", { level: 1 }).textContent).toMatch(/เห็นสัญญาณ.*แจ้งเหตุได้ทันที/);
  expect(within(hero).getByText(/ควัน.*เผา.*ขยะอันตราย/)).toBeTruthy();
  expect(within(hero).getByText("ภาพประกอบ ไม่ใช่ภาพพื้นที่จริง")).toBeTruthy();
  const report = within(hero).getByRole("link", { name: /^แจ้งเหตุ/ });
  expect(report.getAttribute("href")).toBe("/report");
  expect(report.className).toMatch(/signal/);
  expect(within(hero).getByRole("link", { name: "ดูแผนที่เรดาร์" }).getAttribute("href")).toBe("/radar");
});

test("the old services and tracking are gone from the home page", async () => {
  render(await Home());
  const hrefs = screen.getAllByRole("link").map((l) => l.getAttribute("href"));
  for (const old of ["/scan", "/drop-points", "/tracking", "/help", "/chat", "/me", "/guide"]) expect(hrefs).not.toContain(old);
});

test("the signal map shows straight away and opens the full map", async () => {
  render(await Home());
  const region = screen.getByRole("region", { name: /จุดสัญญาณ/ });
  expect(within(region).getByTestId("home-signals")).toBeTruthy();
  expect(within(region).getByRole("link", { name: /แผนที่ทั้งประเทศ/ }).getAttribute("href")).toBe("/radar");
});

test("it explains the four sources and that people decide, and gives the fire line", async () => {
  render(await Home());
  const how = within(screen.getByRole("region", { name: /รู้ได้อย่างไร/ })).getAllByRole("listitem");
  expect(how.map((li) => li.querySelector("h3")?.textContent)).toEqual(["ดาวเทียม", "คนในพื้นที่", "เส้นทางขนส่ง", "ค่าฝุ่น"]);
  expect(screen.getByText(/เจ้าหน้าที่เป็นผู้ตรวจและตัดสิน/)).toBeTruthy();
  expect(screen.getByRole("link", { name: /199/ }).getAttribute("href")).toBe("tel:199");
  expect(screen.getByText(/ไม่ระบุชื่อโรงงาน/)).toBeTruthy();
});
