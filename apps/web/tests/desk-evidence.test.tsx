import { cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseView } from "@/components/desk/case-view";
vi.mock("@/lib/client-api", () => ({ api: vi.fn() }));
import { api } from "@/lib/client-api";
import { Evidence, ShadowScoreBox } from "@/components/desk/evidence";

describe("officer satellite evidence", () => {
  it("shows scene provenance and uncertainty in the internal evidence list", () => {
    render(<Evidence signals={[{
      id: "s1", kind: "satellite_change", label: "ภาพดาวเทียมพื้นที่เปลี่ยน",
      occurred_at: "2026-12-05T09:00:00Z", strength: 0.5, night: false,
      distance_m: null, reason: "พบการเปลี่ยนแปลงของพื้นที่", model: "sentinel-dnbr-heuristic-v1",
      satellite: { before_id: "S2-before", after_id: "S2-after", index: "dNBR", delta: 0.3,
                   cloud_cover: 0.1, resolution_m: 20,
                   before_preview: "/9j/AA==", after_preview: "/9j/AA==" },
    }]} />);
    expect(screen.getByText(/dNBR 0.300/)).toBeTruthy();
    expect(screen.getByText(/20 ม./)).toBeTruthy();
    expect(screen.getByText(/ไม่ใช่ผลยืนยันการกระทำผิด/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "ข้อมูลภาพก่อน" }).getAttribute("href")).toContain("S2-before");
    expect(screen.getByRole("link", { name: "ข้อมูลภาพหลัง" }).getAttribute("href")).toContain("S2-after");
    expect(screen.getByRole("combobox", { name: "สิ่งที่เห็นในภาพดาวเทียม" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "คุณภาพภาพดาวเทียม" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "ภาพดาวเทียมก่อนเกิดการเปลี่ยนแปลง" }).getAttribute("src")).toContain("data:image/jpeg;base64,");
    expect(screen.getByRole("img", { name: "ภาพดาวเทียมหลังเกิดการเปลี่ยนแปลง" })).toBeTruthy();
  });
});

describe("officer air evidence", () => {
  it("shows the station, the usual level, the wind and that it is not proof", () => {
    render(<Evidence signals={[{
      id: "a1", kind: "air_anomaly", label: "ค่าฝุ่นพุ่งตอนกลางคืน (โรงงานอยู่ต้นลม)",
      occurred_at: "2026-12-08T15:00:00Z", strength: 0.6, night: true, distance_m: 2400,
      reason: "PM2.5 สถานีบ้านทดสอบ พุ่งตอนกลางคืน 3.1 เท่าของปกติ (62 µg/m³) ลมพัดมาจากทิศที่ตั้งโรงงานนี้ ห่าง 2.4 กม.",
      model: "air4thai+open-meteo",
      air: { station_id: "36t", station_name: "บ้านทดสอบ", pm25: 62, median: 20, z: 6.2, ratio: 3.1, history_days: 30,
             wind_from_deg: 90, wind_speed_ms: 2.5, bearing_deg: 92, location_precision: "subdistrict" },
    }]} />);
    expect(screen.getByText(/สถานีบ้านทดสอบ \(36t\)/)).toBeTruthy();
    expect(screen.getByText(/ปกติช่วงเวลานี้ราว 20/)).toBeTruthy();
    expect(screen.getByText(/ลมพัดมาจากทิศตะวันออก 90° · 2.5 ม.\/วินาที/)).toBeTruthy();
    expect(screen.getByText(/ตำแหน่งโรงงานเป็นค่าประมาณระดับตำบล/)).toBeTruthy();
    expect(screen.getByText(/ไม่ใช่ผลยืนยันการกระทำผิด/)).toBeTruthy();
    expect(screen.queryByText(/ห่าง 2400 ม./)).toBeNull();
  });
});

describe("shadow model score", () => {
  it("labels the score as an experiment that does not order the queue", () => {
    render(<ShadowScoreBox score={{
      p_confirmed: 0.62, model_version: "radar-multimodal-v1", scored_at: "2026-12-06T09:00:00Z",
      inputs_present: ["satellite", "signals"],
      reasons: [{ modality: "satellite", label: "ภาพดาวเทียม", delta: 0.18 }],
    }} />);
    expect(screen.getByRole("heading", { name: "คะแนนทดลองจากโมเดล (ยังไม่ใช้จัดคิว)" })).toBeTruthy();
    expect(screen.getByText("62%")).toBeTruthy();
    expect(screen.getByText("ภาพดาวเทียม")).toBeTruthy();
    expect(screen.getByText("+18")).toBeTruthy();
    expect(screen.getByText(/ไม่ใช่ผลยืนยันการกระทำผิด/)).toBeTruthy();
    expect(screen.getByText(/สัญญาณในระบบ/)).toBeTruthy();
  });

  it("renders nothing without a score", () => {
    const { container } = render(<ShadowScoreBox score={undefined} />);
    expect(container.innerHTML).toBe("");
  });

  const base = { p_confirmed: 0.5, model_version: "v", scored_at: "2026-12-06T09:00:00Z", inputs_present: ["signals"] };
  const deltaOf = (d: number) => {
    render(<ShadowScoreBox score={{ ...base, reasons: [{ modality: "satellite", label: "ภาพดาวเทียม", delta: d }] }} />);
    return screen.getByText("ภาพดาวเทียม").nextElementSibling?.textContent;
  };

  it("is hidden from the printed A4 sheet", () => {
    render(<ShadowScoreBox score={{ ...base, reasons: [] }} />);
    expect(document.querySelector("section")?.className).toContain("print:hidden");
  });

  it("never shows a signed zero", () => {
    expect(deltaOf(-0.004)).toBe("0");
  });

  it("signs non-zero deltas", () => {
    cleanup();
    expect(deltaOf(-0.05)).toBe("\u22125");
    cleanup();
    expect(deltaOf(0.18)).toBe("+18");
  });

  it("does not crash when reasons is missing", () => {
    render(<ShadowScoreBox score={{ ...base, reasons: null } as never} />);
    expect(screen.getByText("50%")).toBeTruthy();
  });
});

describe("case view label anchoring", () => {
  const detail = (inspected_at: string | null) => ({
    code: "C1", target: null, target_key: "t", province: "x", status: "open", score_at_open: 50, inspected_at,
    events: [], chain_valid: true,
    shadow_score: { p_confirmed: 0.5, model_version: "v", scored_at: "2026-12-06T09:00:00Z", inputs_present: ["signals"], reasons: [] },
  });

  it("shows the shadow score before inspection", async () => {
    vi.mocked(api).mockResolvedValue(detail(null) as never);
    render(<CaseView code="C1" />);
    expect(await screen.findByText("คะแนนทดลองจากโมเดล (ยังไม่ใช้จัดคิว)")).toBeTruthy();
  });

  it("hides the shadow score once the case has been inspected", async () => {
    vi.mocked(api).mockResolvedValue(detail("2026-12-06T10:00:00Z") as never);
    render(<CaseView code="C1" />);
    await screen.findByText("ประวัติเคส");
    expect(screen.queryByText("คะแนนทดลองจากโมเดล (ยังไม่ใช้จัดคิว)")).toBeNull();
  });
});
