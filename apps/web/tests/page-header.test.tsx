import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { PageHeader } from "@/components/page-header";

test("renders the Thai kicker above a single Thai page title", () => {
  render(<PageHeader kicker="ติดตามเรื่อง" title="ติดตามเรื่องที่แจ้ง" description="ดูความคืบหน้าด้วยรหัสเรื่อง" />);
  const h1 = screen.getByRole("heading", { level: 1 });
  expect(h1.textContent).toBe("ติดตามเรื่องที่แจ้ง");
  const kicker = screen.getByText("ติดตามเรื่อง");
  expect(kicker.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText("ดูความคืบหน้าด้วยรหัสเรื่อง")).toBeTruthy();
});

test("renders actions when given", () => {
  render(<PageHeader kicker="รายการ" title="รายการ" actions={<button>สร้าง</button>} />);
  expect(screen.getByRole("button", { name: "สร้าง" })).toBeTruthy();
});

test("step pages show a back button and 'ขั้นที่ N จาก 3' instead of the kicker", () => {
  render(<PageHeader step={2} back="/" kicker="เกิดที่ไหน" title="ปักหมุดจุดที่เห็น" />);
  const back = screen.getByRole("link", { name: "กลับ" });
  expect(back.getAttribute("href")).toBe("/");
  expect(back.className).toMatch(/min-h-11|h-11|h-12|min-h-12/);
  expect(screen.getByText("ขั้นที่ 2 จาก 3")).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("ปักหมุดจุดที่เห็น");
});
