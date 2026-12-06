import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

let pathname = "/staff";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, logout: () => {} }) }));

import { WorkspaceNav } from "@/components/workspace-shell";

beforeEach(() => {
  pathname = "/staff";
});

test("staff see the counter but not the admin console", () => {
  render(<WorkspaceNav role="staff" />);
  expect(screen.getByRole("link", { name: /เคาน์เตอร์/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /ศูนย์ควบคุม/ })).toBeNull();
});

test("admins see every workspace", () => {
  render(<WorkspaceNav role="admin" />);
  for (const name of [/ศูนย์ควบคุม/, /เคาน์เตอร์/, /รับ-ส่งล็อต/, /คลังอะไหล่/]) expect(screen.getByRole("link", { name })).toBeTruthy();
});

test("marks the link for the current page", () => {
  pathname = "/chain";
  render(<WorkspaceNav role="transporter" />);
  expect(screen.getByRole("link", { name: /รับ-ส่งล็อต/ }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: /ติดตาม/ }).getAttribute("aria-current")).toBeNull();
});

test("repair shops see the parts shelf only", () => {
  pathname = "/parts";
  render(<WorkspaceNav role="repairer" />);
  expect(screen.getByRole("link", { name: /คลังอะไหล่/ }).getAttribute("aria-current")).toBe("page");
  expect(screen.queryByRole("link", { name: /เคาน์เตอร์/ })).toBeNull();
  expect(screen.getByRole("link", { name: /บัตรของฉัน/ })).toBeTruthy();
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
  pathname = "/staff";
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
