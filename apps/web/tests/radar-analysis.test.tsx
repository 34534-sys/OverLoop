import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import RadarAnalysisPage from "@/app/(public)/radar-analysis/page";

test("risk analysis page labels illustrative output and keeps human review explicit", async () => {
  render(await RadarAnalysisPage());
  expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/จุดเสี่ยง.*เส้นทาง/);
  expect(screen.getByText(/ข้อมูลทั้งหมดในหน้านี้เป็นตัวอย่าง/)).toBeTruthy();
  expect(screen.getByText(/AI ช่วยจัดลำดับเท่านั้น/)).toBeTruthy();
  expect(screen.getByText(/ยังไม่เชื่อม API/)).toBeTruthy();
});

test("page follows the reference image structure", async () => {
  render(await RadarAnalysisPage());
  for (const name of [/ข้อมูลนำเข้า/, /กระบวนการวิเคราะห์/, /ผลลัพธ์/, /ลำดับการทำงาน/, /ประโยชน์ของระบบ/]) {
    expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
  }
});

test("workflow presents six ordered steps ending with officer review", async () => {
  render(await RadarAnalysisPage());
  const flow = screen.getByRole("list", { name: "ลำดับการทำงานของระบบ" });
  const steps = within(flow).getAllByRole("listitem");
  expect(steps).toHaveLength(6);
  expect(steps[0].textContent).toMatch(/รับข้อมูล/);
  expect(steps[5].textContent).toMatch(/เจ้าหน้าที่ทบทวน/);
});

test("public example contains no named factory or exact coordinates", async () => {
  render(await RadarAnalysisPage());
  expect(screen.getByText(/ไม่แสดงชื่อโรงงานหรือพิกัดจริง/)).toBeTruthy();
  expect(screen.queryByText(/โรงงานตัวอย่าง ก/)).toBeNull();
});
