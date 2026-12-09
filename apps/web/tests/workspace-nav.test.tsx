import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

let pathname = "/desk";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, logout: () => {} }) }));

import { WorkspaceNav } from "@/components/workspace-shell";

beforeEach(() => {
  pathname = "/desk";
});

test("officers see the radar desk but not the admin console", () => {
  render(<WorkspaceNav role="officer" />);
  expect(screen.getByRole("link", { name: /^เรดาร์$/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /ศูนย์ควบคุม/ })).toBeNull();
});

test("admins see every workspace", () => {
  render(<WorkspaceNav role="admin" />);
  for (const name of [/ศูนย์ควบคุม/, /^เรดาร์$/, /ภาพรวม/]) expect(screen.getByRole("link", { name })).toBeTruthy();
});

test("citizens get only the shared pages", () => {
  render(<WorkspaceNav role="citizen" />);
  const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
  expect(hrefs).toEqual(["/radar", "/report"]);
});

test("marks the link for the current page", () => {
  pathname = "/desk/cases";
  render(<WorkspaceNav role="officer" />);
  expect(screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/desk/cases")?.getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: /^เรดาร์$/ }).getAttribute("aria-current")).toBeNull();
});

test("no recycling pages are left in the menu", () => {
  render(<WorkspaceNav role="admin" />);
  const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
  for (const gone of ["/parts", "/tracking", "/drop-points", "/me", "/staff", "/chain", "/t"]) expect(hrefs).not.toContain(gone);
});

test("section labels are Thai, not English", () => {
  render(<WorkspaceNav role="admin" />);
  expect(screen.getByText("งานของฉัน")).toBeTruthy();
  expect(screen.getByText("หน้าทั่วไป")).toBeTruthy();
  expect(screen.queryByText("Workspace")).toBeNull();
  expect(screen.queryByText("Public")).toBeNull();
});

test("officer desk pages get the control-room theme; other workspaces don't", async () => {
  const { WorkspaceShell } = await import("@/components/workspace-shell");
  pathname = "/desk/cases/CS1";
  const { container, unmount } = render(<WorkspaceShell><p>x</p></WorkspaceShell>);
  expect(container.firstElementChild?.className).toContain("control-room");
  unmount();
  pathname = "/admin";
  const other = render(<WorkspaceShell><p>x</p></WorkspaceShell>);
  expect(other.container.firstElementChild?.className).not.toContain("control-room");
});

test("the mobile bottom bar joins the control room on desk pages only", async () => {
  const { BottomNav } = await import("@/components/bottom-nav");
  pathname = "/desk";
  const desk = render(<BottomNav />);
  expect(desk.getByRole("navigation", { name: "เมนูหลัก" }).className).toContain("control-room");
  desk.unmount();
  pathname = "/desks-elsewhere";
  const other = render(<BottomNav />);
  expect(other.getByRole("navigation", { name: "เมนูหลัก" }).className).not.toContain("control-room");
});
