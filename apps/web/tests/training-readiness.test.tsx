import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TrainingReadiness } from "@/components/training-readiness";

vi.mock("@/lib/client-api", () => ({
  api: () => Promise.resolve({ status: "collecting_data", counts: {
    consented_reports: 4, usable_photo_reports: 2, usable_text_reports: 1,
    usable_satellite_pairs: 0, satellite_positive_pairs: 0, satellite_negative_pairs: 0,
    reviewed_confirmed_cases: 0,
    reviewed_ruled_out_cases: 0, reviewed_uncertain_cases: 1,
  }, minimums: { photo_per_class: 50, text_per_class: 20,
    satellite_per_binary_class: 30, fusion_per_class: 50 },
  note: "ต้องแยกพื้นที่และเวลา" }),
  getToken: () => Promise.resolve(null),
}));

describe("training collection dashboard", () => {
  it("reports real collection counts without calling them trained-model metrics", async () => {
    render(<TrainingReadiness />);
    expect(await screen.findByText(/ยังไม่มีหลักฐานว่าโมเดลฝึกเสร็จ/)).toBeTruthy();
    expect(screen.getByText("รายงานที่ยินยอมให้ฝึก")).toBeTruthy();
    expect(screen.getByRole("button", { name: "ข้อความที่ตรวจแล้ว" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "ภาพดาวเทียมที่ตรวจแล้ว" })).toBeTruthy();
  });
});
