import { render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

let pathname = "/";
let user: null | { role: string; points_balance: number; display_name: string } = null;
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user, loading: false, logout: vi.fn() }) }));
vi.mock("@/lib/use-hydrated", () => ({ useHydrated: () => true }));

import { BottomNav } from "@/components/bottom-nav";
import { SiteHeader } from "@/components/site-header";

beforeEach(() => { pathname = "/"; user = null; });

const OLD = [/ตรวจของ/, /จุดรับ/, /ติดตาม/, /ถามเรา/, /แต้ม/];

test("the phone menu is the radar: home, report, map, how it works, sign in", () => {
  pathname = "/radar";
  render(<BottomNav />);
  const nav = within(screen.getByRole("navigation", { name: "เมนูหลัก" }));
  expect(nav.getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(["/", "/report", "/radar", "/radar-analysis", "/login"]);
  expect(nav.getByRole("link", { name: /แผนที่/ }).getAttribute("aria-current")).toBe("page");
  for (const old of OLD) expect(nav.queryByRole("link", { name: old })).toBeNull();
});

test("the desktop header drops the old services and tracking, and reporting is the ember button", () => {
  render(<SiteHeader />);
  const nav = within(screen.getByRole("navigation", { name: "เมนูหลัก" }));
  expect(nav.getByRole("link", { name: "แผนที่เรดาร์" }).getAttribute("href")).toBe("/radar");
  expect(nav.getByRole("link", { name: "วิธีที่เราทำงาน" }).getAttribute("href")).toBe("/radar-analysis");
  for (const old of OLD) expect(screen.queryByRole("link", { name: old })).toBeNull();
  const report = screen.getByRole("link", { name: "แจ้งเหตุ" });
  expect(report.getAttribute("href")).toBe("/report");
  expect(report.className).toMatch(/btn-signal/);
  expect(screen.getByRole("button", { name: /โหมด/ })).toBeTruthy();
});

test("officers get their radar desk in both menus", () => {
  user = { role: "officer", points_balance: 0, display_name: "เจ้าหน้าที่" };
  render(<><SiteHeader /><BottomNav /></>);
  const links = screen.getAllByRole("link", { name: /^(เรดาร์เจ้าหน้าที่|งาน)$/ });
  expect(links.every((l) => l.getAttribute("href") === "/desk")).toBe(true);
  expect(links.length).toBeGreaterThanOrEqual(2);
});
