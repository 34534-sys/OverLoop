import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { Intake, User } from "@/lib/types";

const user: User = {
  id: "u1", phone: null, email: "a@b.co", display_name: "สมศรี", role: "citizen", member_code: "EC-7K3P9Q",
  staff_drop_point_id: null, org_id: null, points_balance: 1250, total_kg: 3.2, total_co2_kg: 1.1, items_count: 4, created_at: "2026-01-01T00:00:00Z",
};
const history: Intake[] = [{
  id: "in1", drop_point_name: "จุดรับจตุจักร", drop_point_slug: "jatujak", total_kg: 0.4, total_points: 60, total_co2_kg: 0.1,
  created_at: "2026-11-02T03:00:00Z",
  items: [{ category_slug: "phone-tablet", category_name: "มือถือ", qty: 2, weight_kg: 0.4, points: 60, condition: "repairable", tags: ["IT-7K3P9QX2"] }],
  lots: [{ code: "WT-X2NXSJ", status: "in_transit", stream: "general" }],
} as Intake];

vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user, loading: false, logout: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/client-api", () => ({
  api: async (path: string) => (path === "/me/history" ? { intakes: history } : { appointments: [] }),
  ApiError: class extends Error {},
}));

import { MemberDashboard } from "@/components/member-dashboard";

test("the member card shows a big QR to hand to staff", async () => {
  render(<MemberDashboard />);
  const card = screen.getByRole("region", { name: "บัตรสมาชิก" });
  expect(card.textContent).toContain("ยื่นให้เจ้าหน้าที่");
  const qr = card.querySelector("svg")!;
  expect(Number(qr.getAttribute("width"))).toBeGreaterThanOrEqual(200);
  expect(within(card).getByText("1,250")).toBeTruthy();
});

test("history reads as a sentence; raw codes stay folded away", async () => {
  const { container } = render(<MemberDashboard />);
  const entry = await screen.findByText(/ส่งมือถือ 2 ชิ้น/);
  expect(entry.closest("li")!.textContent).toMatch(/จุดรับจตุจักร/);
  expect(screen.getByText("กำลังขนส่ง")).toBeTruthy();
  for (const code of ["IT-7K3P-9QX2", "WT-X2NXSJ"]) {
    const el = screen.getByText(new RegExp(code));
    const details = el.closest("details");
    expect(details, code).toBeTruthy();
    expect(details!.open).toBe(false);
  }
  expect(container.querySelectorAll("details summary")[0].textContent).toMatch(/รหัส/);
});

test("a LINE member with no email or phone still gets the card and QR", async () => {
  const saved = { email: user.email, phone: user.phone, name: user.display_name };
  Object.assign(user, { email: null, phone: null, display_name: "ป้าสมศรี (LINE)" });
  try {
    render(<MemberDashboard />);
    const card = screen.getByRole("region", { name: "บัตรสมาชิก" });
    expect(card.querySelector("svg")).toBeTruthy();
    expect(card.textContent).toContain("EC-7K3P9Q".replace("EC-", ""));
    expect(document.body.textContent).not.toMatch(/null|undefined/);
  } finally {
    Object.assign(user, { email: saved.email, phone: saved.phone, display_name: saved.name });
  }
});

test("style C member card: navy card from tokens, so it stays readable in dark mode", () => {
  render(<MemberDashboard />);
  const card = screen.getByRole("region", { name: "บัตรสมาชิก" });
  expect(card.className).toMatch(/bg-sidebar/);
  expect(card.className).toMatch(/text-sidebar-ink/);
  expect(card.className).not.toMatch(/#0f6e56/);
});
