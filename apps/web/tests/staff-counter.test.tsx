import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

const staff = { id: "s", role: "staff", member_code: "EC-STAFF", display_name: "เจ้าหน้าที่", points_balance: 0 };
const member = { id: "m", role: "citizen", member_code: "EC-7K3P9Q", display_name: "สมศรี", phone: "0812345678", points_balance: 120 };
const api = vi.fn(async (path: string) => {
  if (path === "/categories") return [{ slug: "phone-tablet", name_th: "มือถือ", points_per_kg: 100, points_per_item: 10 }];
  if (path.startsWith("/staff/members/")) return member;
  if (path === "/staff/intakes") return { intakes: [] };
  if (path === "/capture-guides") return { version: "1", categories: { "phone-tablet": {
    shots: [{ id: "screen", label_th: "หน้าจอ", hint_th: "", required: true }],
    parts: [{ id: "screen", label_th: "หน้าจอ", weight: 30, salvageable: true }, { id: "battery", label_th: "แบตเตอรี่", weight: 30, salvageable: false }],
  } } };
  if (path === "/assess/score") return { integrity_score: 80, grade: "B", route: "repair", condition: "repairable", completeness: 1,
    needs_more_shots: [], explanation: [], salvageable_parts: [], hazards: [] };
  return {};
});
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: staff, loading: false, refresh: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/client-api", () => ({ api: (p: string) => api(p), ApiError: class extends Error {} }));
vi.mock("@/components/capture-wizard", () => ({
  CaptureWizard: ({ onResult }: { onResult: (r: unknown) => void }) => (
    <button type="button" onClick={() => onResult({ id: "scan-1", category_slug: "phone-tablet", condition: "repairable", est_weight_kg: 0.2,
      integrity_score: 80, provider: "gemini", shots_used: ["screen"], needs_check: ["battery"],
      observations: [{ part: "screen", state: "ok", severity: 0 }, { part: "battery", state: "unseen", severity: 0 }] })}>ผล AI ปลอม</button>
  ),
}));
vi.mock("@/components/qr-scan", () => ({ QrScanButton: () => <button type="button">สแกน QR</button> }));

import { StaffCounter } from "@/components/staff-counter";

test("the counter is three numbered steps: สมาชิก → ของ → ยืนยัน", async () => {
  render(<StaffCounter />);
  const steps = await screen.findAllByRole("heading", { level: 2 });
  expect(steps.slice(0, 3).map((h) => h.textContent)).toEqual([
    expect.stringMatching(/1.*สมาชิก/), expect.stringMatching(/2.*ของ/), expect.stringMatching(/3.*ยืนยัน/),
  ]);
});

test("step 2 and the confirm button wait until a member is found", async () => {
  render(<StaffCounter />);
  const confirm = await screen.findByRole("button", { name: /ยืนยันและให้แต้ม/ });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("heading", { name: /ของที่รับ/, hidden: true }).closest("section")!.hasAttribute("inert")).toBe(true);

  await userEvent.type(screen.getByLabelText("รหัสสมาชิก"), "EC-7K3P9Q");
  await userEvent.click(screen.getByRole("button", { name: "ค้นหา" }));
  const step1 = screen.getByRole("region", { name: /สมาชิก/ });
  expect(await within(step1).findByText(/สมศรี/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: /ของที่รับ/, hidden: true }).closest("section")!.hasAttribute("inert")).toBe(false);
});

test("item tools are full-size buttons", async () => {
  render(<StaffCounter />);
  const ai = await screen.findByRole("button", { name: /AI ช่วยประเมิน/ });
  expect(ai.className).not.toMatch(/min-h-8|text-xs/);
});

test("intakeBody is unchanged by the pending-check bookkeeping", async () => {
  const { intakeBody } = await import("@/lib/lots");
  const body = intakeBody("EC-1", [{ category_slug: "x", condition: "recycle", weight_kg: "1", qty: "1", pending: 1 } as never], "k");
  expect(body.items[0]).not.toHaveProperty("pending");
});

test("after the AI flags a part, staff must confirm it before the intake can be saved", async () => {
  render(<StaffCounter />);
  await userEvent.type(await screen.findByLabelText("รหัสสมาชิก"), "EC-7K3P9Q");
  await userEvent.click(screen.getByRole("button", { name: "ค้นหา" }));
  await screen.findByText(/สมศรี/);
  await userEvent.click(await screen.findByRole("button", { name: /AI ช่วยประเมิน/ }));
  await userEvent.click(screen.getByRole("button", { name: "ผล AI ปลอม" }));

  const selects = await screen.findAllByRole("combobox", { name: /หน้าจอ|แบตเตอรี่/ });
  expect(selects[0].getAttribute("aria-label")).toBe("แบตเตอรี่");
  const confirm = screen.getByRole("button", { name: /ยืนยันและให้แต้ม/ }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  expect(screen.getByText(/ยืนยันชิ้นส่วนที่ AI ไม่แน่ใจก่อน/)).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "ยืนยันแบตเตอรี่" }));
  expect(confirm.disabled).toBe(false);
});

test("style C layout: steps 1-2 on the left, step 3 (confirm) in its own column on the right", async () => {
  render(<StaffCounter />);
  const member = await screen.findByRole("region", { name: /สมาชิก/ });
  const confirm = screen.getByRole("region", { name: /ยืนยัน/ });
  const items = screen.getByRole("region", { name: /ของที่รับ/ });
  expect(member.parentElement).toBe(items.parentElement);
  expect(confirm.parentElement).not.toBe(member.parentElement);
  expect(confirm.className).toMatch(/border-brand-strong/);
});
