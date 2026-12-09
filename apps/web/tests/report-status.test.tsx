import { render, screen, within } from "@testing-library/react";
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
  expect(screen.getByRole("status").textContent).toMatch(/ตอนนี้ตรวจสถานะไม่ได้/);
});

test("the timeline follows the real case: inspected, with the day of each step, the outcome and officer messages", async () => {
  getReportStatus.mockResolvedValueOnce({
    code: "RP-7K3P-Q9", kind: "burning", kind_label: "เผาขยะ / ควันดำ", province: "ฉะเชิงเทรา", status: "closed", created_on: "2026-12-05T00:00:00+07:00",
    outcome: "found", findings: ["burning", "chemical_drums"],
    progress: [{ stage: "received", on: "2026-12-05T00:00:00+07:00" }, { stage: "reviewing", on: "2026-12-06T00:00:00+07:00" },
      { stage: "inspecting", on: "2026-12-07T00:00:00+07:00" }, { stage: "closed", on: "2026-12-07T00:00:00+07:00" }],
    updates: [{ on: "2026-12-08T00:00:00+07:00", text: "ส่งเรื่องให้หน่วยงานที่เกี่ยวข้องแล้ว ขอบคุณที่แจ้ง", stage: "done", outcome: "found", findings: ["burning"] }],
  });
  await show();
  const steps = screen.getByRole("list", { name: "ความคืบหน้า" });
  const items = within(steps).getAllByRole("listitem");
  expect(items.map((li) => li.querySelector("strong")?.textContent)).toEqual(["รับเรื่องแล้ว", "เจ้าหน้าที่กำลังดำเนินการ", "ลงตรวจพื้นที่", "ปิดเรื่อง"]);
  expect(items[3].getAttribute("aria-current")).toBe("step");
  expect(items[2].textContent).toMatch(/เมื่อ 7 ธ\.ค\. 2569/);
  expect(screen.getByText("ลงตรวจแล้ว พบการเผาและถังสารเคมี ส่งเรื่องดำเนินการต่อ")).toBeTruthy();
  const updates = screen.getByRole("heading", { name: "ข้อความจากเจ้าหน้าที่" }).parentElement!;
  expect(updates.textContent).toMatch(/8 ธ\.ค\. 2569 · ตรวจเสร็จแล้ว/);
  expect(updates.textContent).toMatch(/ลงตรวจแล้ว พบการเผา ส่งเรื่องดำเนินการต่อ/);
  expect(updates.textContent).toMatch(/ขอบคุณที่แจ้ง/);
});

test("a site visit in progress and a not-found result use neutral words", async () => {
  getReportStatus.mockResolvedValueOnce({ code: "RP-7K3P-Q9", kind: "smell", kind_label: "", province: "ระยอง", status: "inspecting", created_on: "2026-12-05T00:00:00+07:00",
    outcome: "follow_up", findings: [], progress: [], updates: [] });
  await show();
  const current = screen.getAllByRole("listitem").find((li) => li.getAttribute("aria-current") === "step");
  expect(current?.textContent).toMatch(/ลงตรวจพื้นที่/);
  expect(screen.getByText("ลงตรวจแล้ว จะตรวจติดตามอีกครั้ง")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "ข้อความจากเจ้าหน้าที่" })).toBeNull();
});

test("English reads naturally", async () => {
  (globalThis as { __cookies?: Map<string, string> }).__cookies!.set("lang", "en");
  getReportStatus.mockResolvedValueOnce({ code: "RP-7K3P-Q9", kind: "burning", kind_label: "", province: "ระยอง", status: "closed", created_on: "2026-12-05T00:00:00+07:00",
    outcome: "not_found", findings: [] });
  await show();
  expect(screen.getByText("Inspected: nothing wrong was found on the day of the visit.")).toBeTruthy();
});
