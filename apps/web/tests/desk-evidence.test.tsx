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
