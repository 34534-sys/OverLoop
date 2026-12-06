import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

const getReportStatus = vi.fn();
vi.mock("@/lib/server-api", () => ({ getReportStatus: (c: string) => getReportStatus(c) }));

import { ReportStatus } from "@/components/report-status";

const show = async (code = "RP-7K3P-Q9") => render(await ReportStatus({ params: Promise.resolve({ code }) }));

test("shows the current step and nothing about place or photos", async () => {
  getReportStatus.mockResolvedValueOnce({ code: "RP-7K3P-Q9", kind: "burning", kind_label: "เผาขยะ / ควันดำ", province: "ฉะเชิงเทรา", status: "reviewing", created_on: "2026-12-05T00:00:00+07:00" });
  await show();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("RP-7K3P-Q9");
  const current = screen.getAllByRole("listitem").find((li) => li.getAttribute("aria-current") === "step");
  expect(current?.textContent).toMatch(/กำลังดำเนินการ/);
  expect(screen.getByText(/ไม่แสดงตำแหน่ง รูป/)).toBeTruthy();
});

test("unknown code and API down are told apart", async () => {
  getReportStatus.mockResolvedValueOnce(null);
  await show("RP-ZZZZ-ZZ");
  expect(screen.getByRole("status").textContent).toMatch(/ไม่พบรหัส RP-ZZZZ-ZZ/);
});

test("API down", async () => {
  getReportStatus.mockResolvedValueOnce(undefined);
  await show();
  expect(screen.getByRole("status").textContent).toMatch(/ตรวจสถานะไม่ได้ชั่วคราว/);
});
