import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

const api = vi.fn();
const push = vi.fn();
vi.mock("@/lib/client-api", () => ({ api: (...a: unknown[]) => api(...a), getToken: async () => "t" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/desk" }));
vi.mock("@/components/desk/target-map-lazy", () => ({ TargetMapLazy: () => <div data-testid="target-map" /> }));

import { RadarQueue } from "@/components/desk/radar-queue";
import { CaseActions } from "@/components/desk/case-actions";
import { NEXT_STATUS, scoreBand, targetTitle } from "@/lib/desk";

const targets = [
  { key: "c:13.720,101.230", province: "ฉะเชิงเทรา", lat: 13.72, lng: 101.23, score: 86, signal_count: 5, last_signal_at: "2026-12-05T20:00:00Z",
    reasons: [{ kind: "hotspot", label: "จุดความร้อนจากดาวเทียม", points: 30, text: "พบจุดความร้อน 3 วัน ใน 90 วัน" }, { kind: "report", label: "ประชาชนแจ้งเหตุ", points: 20, text: "2 ครั้ง" }] },
  { key: "f:11111111-1111-4111-8111-111111111111", province: "ฉะเชิงเทรา", lat: 13.6, lng: 101.1, score: 52, signal_count: 2, last_signal_at: "2026-12-04T00:00:00Z",
    reasons: [{ kind: "doc_mismatch", label: "ใบกำกับ/ใบอนุญาตที่ตรวจไม่ตรงกับทะเบียน กรอ.", points: 15, text: "1 ครั้ง" }],
    facility: { id: "11111111-1111-4111-8111-111111111111", reg_no: "T1", name: "บริษัท ก", type_code: "105", accepts_hazardous: false, status: "listed" }, active_case: "CSABC234" },
];

beforeEach(() => { api.mockReset(); push.mockReset(); });

test("the queue lists targets strongest first with their reasons and province", async () => {
  api.mockResolvedValueOnce({ province: "ฉะเชิงเทรา", targets });
  render(<RadarQueue />);
  const rows = await screen.findAllByRole("article");
  expect(rows).toHaveLength(2);
  expect(within(rows[0]).getByText("86")).toBeTruthy();
  expect(within(rows[0]).getByText(/พบจุดความร้อน 3 วัน/)).toBeTruthy();
  expect(within(rows[1]).getByText(/บริษัท ก · ลำดับ 105/)).toBeTruthy();
  expect(within(rows[1]).getByRole("link", { name: /CSABC234/ }).getAttribute("href")).toBe("/desk/cases/CSABC234");
  expect(screen.getByText(/^จ.ฉะเชิงเทรา · หลักฐาน 90 วัน/)).toBeTruthy();
  expect(api).toHaveBeenCalledWith("/radar/targets");
});

test("the queue header sums what is in front of the officer", async () => {
  api.mockResolvedValueOnce({ province: "ฉะเชิงเทรา", targets });
  render(<RadarQueue />);
  await screen.findAllByRole("article");
  const kpis = screen.getByRole("list", { name: "ภาพรวมรายการ" });
  expect(within(kpis).getByText("จุดในรายการ").parentElement?.textContent).toMatch(/2/);
  expect(within(kpis).getByText("คะแนน 70 ขึ้นไป").parentElement?.textContent).toMatch(/1/);
  expect(within(kpis).getByText("มีเคสแล้ว").parentElement?.textContent).toMatch(/1/);
});

test("opening a case posts the target and goes to the case", async () => {
  api.mockResolvedValueOnce({ province: "ฉะเชิงเทรา", targets }).mockResolvedValueOnce({ code: "CSNEW234" });
  render(<RadarQueue />);
  const rows = await screen.findAllByRole("article");
  fireEvent.click(within(rows[0]).getByRole("button", { name: "เปิดเคส" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/desk/cases/CSNEW234"));
  expect(api.mock.calls[1][0]).toBe("/radar/cases");
  expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ target_key: "c:13.720,101.230", note: "" });
});

test("filters split registered facilities from unregistered spots", async () => {
  api.mockResolvedValueOnce({ province: "ฉะเชิงเทรา", targets });
  render(<RadarQueue />);
  await screen.findAllByRole("article");
  fireEvent.click(screen.getByRole("button", { name: "จุดไม่มีทะเบียน" }));
  expect(screen.getAllByRole("article")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "โรงงานจดทะเบียน" }));
  expect(screen.getByRole("article").textContent).toMatch(/บริษัท ก/);
});

test("an API error is shown, not an empty queue", async () => {
  api.mockRejectedValueOnce(new Error("ไม่มีสิทธิ์ใช้งานส่วนนี้"));
  render(<RadarQueue />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/ไม่มีสิทธิ์/);
});

test("case actions leave results to the field form and send a note", async () => {
  const onChange = vi.fn();
  api.mockResolvedValueOnce({ code: "CS1", status: "closed" });
  render(<CaseActions code="CS1" status="inspecting" onChange={onChange} />);
  const names = screen.getAllByRole("button").map((b) => b.textContent);
  expect(names).toEqual(["ปิดเคส"]);
  expect(screen.getByText(/บันทึกในส่วน “บันทึกผลลงพื้นที่”/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/บันทึกจากการลงพื้นที่/), { target: { value: "ผู้ร้องขอถอนเรื่อง" } });
  fireEvent.click(screen.getByRole("button", { name: "ปิดเคส" }));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  expect(api).toHaveBeenCalledWith("/radar/cases/CS1/events", expect.objectContaining({ method: "POST" }));
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ status: "closed", note: "ผู้ร้องขอถอนเรื่อง" });
});

test("a closed case has no actions", () => {
  render(<CaseActions code="CS1" status="closed" onChange={() => {}} />);
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(screen.getByText(/ปิดเคสแล้ว/)).toBeTruthy();
});

test("helpers", () => {
  expect(scoreBand(70)).toBe("high");
  expect(scoreBand(45)).toBe("mid");
  expect(scoreBand(10)).toBe("low");
  expect(targetTitle(targets[0] as never)).toBe("จุดไม่มีทะเบียน · จ.ฉะเชิงเทรา");
  expect(NEXT_STATUS.open).toEqual(["inspecting", "closed"]);
});
