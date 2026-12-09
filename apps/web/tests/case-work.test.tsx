import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

const { api, ApiError } = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(public status: number, public code: string, message: string, public local = false) { super(message); }
  }
  return { api: vi.fn(), ApiError };
});
vi.mock("@/lib/client-api", () => ({ api: (...a: unknown[]) => api(...a), getToken: async () => "t", ApiError }));
vi.mock("@/lib/image", () => ({ compressImage: async (f: File) => f }));

import { AssignPicker } from "@/components/desk/assign-picker";
import { FieldForm } from "@/components/desk/field-form";
import { ReplyForm } from "@/components/desk/reply-form";
import { CasesList } from "@/components/desk/cases-list";
import { distanceM } from "@/lib/desk";
import type { CaseDetail, RadarCase } from "@/lib/types";

const base: RadarCase = { id: "c1", code: "CSABC234", target_key: "c:13.700,101.200", province: "ฉะเชิงเทรา", status: "inspecting", score_at_open: 70,
  created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-02T00:00:00Z", inspected_at: null, assigned_to: null, assignee_name: "", lat: 13.7, lng: 101.2 };
const detail = (over: Partial<CaseDetail> = {}): CaseDetail => ({ ...base, events: [], chain_valid: true, target: null, ...over });
const photo = (name = "a.jpg") => new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], name, { type: "image/jpeg" });

beforeEach(() => {
  api.mockReset();
  try { localStorage.clear(); } catch { /* none */ }
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 13.7009, longitude: 101.2, accuracy: 8.4 } } as GeolocationPosition) },
  });
});

test("the assign picker lists the province's officers and records the choice", async () => {
  const onChange = vi.fn();
  api.mockImplementation(async (path: string) => {
    if (path.startsWith("/radar/officers")) return { officers: [{ id: "u-1111", display_name: "สมชาย" }, { id: "u-2222", display_name: "" }] };
    return { ...base, assigned_to: "u-1111", assignee_name: "สมชาย" };
  });
  render(<AssignPicker c={base} onChange={onChange} />);
  const select = await screen.findByLabelText("มอบหมายให้");
  await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(3));
  expect(api).toHaveBeenCalledWith("/radar/officers?province=%E0%B8%89%E0%B8%B0%E0%B9%80%E0%B8%8A%E0%B8%B4%E0%B8%87%E0%B9%80%E0%B8%97%E0%B8%A3%E0%B8%B2");
  expect(within(select).getByRole("option", { name: /ยังไม่ตั้งชื่อ\) · u-22/ })).toBeTruthy();
  fireEvent.change(select, { target: { value: "u-1111" } });
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  const [path, init] = api.mock.calls.find(([p]) => p === "/radar/cases/CSABC234/assign")!;
  expect(path).toBe("/radar/cases/CSABC234/assign");
  expect(JSON.parse(init.body)).toEqual({ user_id: "u-1111" });
  expect(screen.getByRole("status").textContent).toMatch(/บันทึกผู้รับผิดชอบแล้ว/);
});

test("unassigning sends null, and a refusal is shown", async () => {
  api.mockImplementation(async (path: string) => {
    if (path.startsWith("/radar/officers")) return { officers: [] };
    throw new ApiError(400, "bad_assignee", "มอบหมายได้เฉพาะเจ้าหน้าที่ในจังหวัดของเคสนี้");
  });
  render(<AssignPicker c={{ ...base, assigned_to: "admin-1", assignee_name: "ผู้ดูแล" }} onChange={() => {}} />);
  const select = await screen.findByLabelText("มอบหมายให้");
  await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));
  expect((select as HTMLSelectElement).value).toBe("admin-1"); // an assignee outside the list still shows
  fireEvent.change(select, { target: { value: "" } });
  expect((await screen.findByRole("alert")).textContent).toMatch(/จังหวัดของเคสนี้/);
  expect(JSON.parse(api.mock.calls.at(-1)![1].body)).toEqual({ user_id: null });
});

async function fillField() {
  fireEvent.click(screen.getByLabelText("พบการกระทำผิด"));
  fireEvent.click(screen.getByLabelText("เผา"));
  fireEvent.click(screen.getByLabelText("ถังสารเคมี"));
  const input = screen.getByLabelText("ถ่ายรูปที่หน้างาน") as HTMLInputElement;
  await act(async () => { fireEvent.change(input, { target: { files: [photo("1.jpg"), photo("2.jpg")] } }); });
  fireEvent.change(screen.getByLabelText("บันทึกเพิ่มเติม"), { target: { value: "ถัง 20 ใบ" } });
}

test("the field form asks for a result and a photo before sending", async () => {
  render(<FieldForm c={base} onSaved={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "บันทึกผลลงพื้นที่" }));
  expect(screen.getByRole("alert").textContent).toMatch(/เลือกผลการตรวจก่อน/);
  fireEvent.click(screen.getByLabelText("ไม่พบ"));
  fireEvent.click(screen.getByRole("button", { name: "บันทึกผลลงพื้นที่" }));
  expect(screen.getByRole("alert").textContent).toMatch(/อย่างน้อย 1 รูป/);
  expect(api).not.toHaveBeenCalled();
});

test("field form: GPS shows the distance to the target, and the record carries everything", async () => {
  const onSaved = vi.fn();
  api.mockResolvedValueOnce({ ...base, status: "found" });
  render(<FieldForm c={base} onSaved={onSaved} />);
  await fillField();
  expect(screen.getAllByRole("img")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "บันทึกตำแหน่งตอนนี้" }));
  expect(screen.getByRole("status").textContent).toMatch(/ห่างจุดเป้าหมาย 100 ม\..*±8 ม\./);
  fireEvent.click(screen.getByRole("button", { name: "บันทึกผลลงพื้นที่" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const [path, init] = api.mock.calls[0];
  const body = JSON.parse(init.body);
  expect(path).toBe("/radar/cases/CSABC234/field");
  expect(body).toMatchObject({ result: "found", findings: ["burning", "chemical_drums"], note: "ถัง 20 ใบ", lat: 13.7009, lng: 101.2, accuracy_m: 8 });
  expect(body.photos).toHaveLength(2);
  expect(body.photos[0]).toBe(btoa(String.fromCharCode(0xff, 0xd8, 0xff, 1, 2, 3)));
  expect(body.client_ref).toMatch(/^[A-Za-z0-9-]{8,64}$/);
});

test("field form: skipping GPS sends no position", async () => {
  api.mockResolvedValueOnce({ ...base });
  render(<FieldForm c={base} onSaved={() => {}} />);
  await fillField();
  fireEvent.click(screen.getByRole("button", { name: "ข้าม" }));
  expect(screen.getByText("ไม่บันทึกตำแหน่ง")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "บันทึกผลลงพื้นที่" }));
  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(JSON.parse(api.mock.calls[0][1].body)).not.toHaveProperty("lat");
});

test("field form: an upload that fails offline keeps the data and retries with the same id", async () => {
  const onSaved = vi.fn();
  api.mockRejectedValueOnce(new ApiError(0, "network", "เชื่อมต่อไม่ได้", true)).mockResolvedValueOnce({ ...base, status: "found" });
  render(<FieldForm c={base} onSaved={onSaved} />);
  await fillField();
  Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
  fireEvent.click(screen.getByRole("button", { name: "บันทึกผลลงพื้นที่" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/ไม่มีอินเทอร์เน็ต ข้อมูลยังอยู่ครบ/);
  // Nothing was lost: photos, note and choices are still there.
  expect(screen.getAllByRole("img")).toHaveLength(2);
  expect((screen.getByLabelText("บันทึกเพิ่มเติม") as HTMLTextAreaElement).value).toBe("ถัง 20 ใบ");
  expect((screen.getByLabelText("เผา") as HTMLInputElement).checked).toBe(true);
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  fireEvent.click(screen.getByRole("button", { name: "ส่งอีกครั้ง" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const first = JSON.parse(api.mock.calls[0][1].body);
  const second = JSON.parse(api.mock.calls[1][1].body);
  expect(second.client_ref).toBe(first.client_ref);
  expect(second.photos).toEqual(first.photos);
  expect(screen.getByRole("status").textContent).toMatch(/บันทึกผลลงพื้นที่แล้ว/);
});

test("field form: a server error also offers to send again; a refusal does not", async () => {
  api.mockRejectedValueOnce(new ApiError(503, "unknown", "ระบบขัดข้อง")).mockRejectedValueOnce(new ApiError(400, "bad_photo", "รูปต้องเป็น JPEG หรือ PNG กรุณาถ่ายใหม่"));
  render(<FieldForm c={base} onSaved={() => {}} />);
  await fillField();
  fireEvent.click(screen.getByRole("button", { name: "บันทึกผลลงพื้นที่" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/ส่งไม่สำเร็จ ข้อมูลยังอยู่ครบ/);
  fireEvent.click(screen.getByRole("button", { name: "ส่งอีกครั้ง" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/JPEG หรือ PNG/));
  expect(screen.getByRole("button", { name: "บันทึกผลลงพื้นที่" })).toBeTruthy();
});

test("a case with a result offers no new field record", () => {
  render(<FieldForm c={{ ...base, status: "found" }} onSaved={() => {}} />);
  expect(screen.queryByRole("button", { name: "บันทึกผลลงพื้นที่" })).toBeNull();
  expect(screen.getByText(/บันทึกผลตรวจแล้ว/)).toBeTruthy();
});

test("the GPS distance is a great-circle distance in metres", () => {
  expect(distanceM(13.7, 101.2, 13.7009, 101.2)).toBe(100);
  expect(distanceM(13.7, 101.2, 13.7, 101.2)).toBe(0);
});

test("the reply shows a preview with the public stage before it is sent", async () => {
  const onSent = vi.fn();
  const field = { result: "found", findings: ["burning"], lat: null, lng: null, accuracy_m: null, distance_m: null, photos: ["ab"] };
  const c = detail({ status: "found", events: [{ seq: 2, kind: "field", status: "found", note: "", actor_name: "สมชาย", payload: JSON.stringify(field), created_at: "", prev_hash: "", hash: "" }] });
  api.mockResolvedValueOnce({ text: "ส่งเรื่องต่อแล้ว ขอบคุณที่แจ้ง" }).mockResolvedValueOnce({ ...base, status: "found" });
  render(<ReplyForm c={c} onSent={onSent} />);
  fireEvent.change(screen.getByLabelText(/ข้อความ \(ไม่เกิน 300/), { target: { value: "ส่งเรื่องต่อแล้ว   ขอบคุณที่แจ้ง" } });
  fireEvent.click(screen.getByRole("button", { name: "ดูตัวอย่าง" }));
  const preview = await screen.findByRole("region", { name: "ผู้แจ้งจะเห็นแบบนี้" });
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ text: "ส่งเรื่องต่อแล้ว   ขอบคุณที่แจ้ง", preview: true });
  expect(preview.textContent).toMatch(/ตรวจเสร็จแล้ว/);
  expect(preview.textContent).toMatch(/ลงตรวจแล้ว พบการเผา ส่งเรื่องดำเนินการต่อ/);
  expect(preview.textContent).toMatch(/ส่งเรื่องต่อแล้ว ขอบคุณที่แจ้ง/);
  expect(preview.textContent).not.toMatch(/สมชาย/); // never the officer
  fireEvent.click(within(preview).getByRole("button", { name: "ส่งข้อความ" }));
  await waitFor(() => expect(onSent).toHaveBeenCalled());
  expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ text: "ส่งเรื่องต่อแล้ว ขอบคุณที่แจ้ง" });
  expect(screen.getByRole("status").textContent).toMatch(/ส่งข้อความแล้ว/);
});

test("a refused reply says why and nothing is sent", async () => {
  api.mockRejectedValueOnce(new ApiError(400, "reply_contact", "ข้อความถึงผู้แจ้งต้องไม่มีเบอร์โทร ลิงก์ อีเมล หรือเลขยาว ๆ"));
  render(<ReplyForm c={detail()} onSent={() => {}} />);
  const box = screen.getByLabelText(/ข้อความ \(ไม่เกิน 300/);
  fireEvent.change(box, { target: { value: "โทร 0812345678" } });
  fireEvent.click(screen.getByRole("button", { name: "ดูตัวอย่าง" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/เบอร์โทร/);
  expect(screen.queryByRole("button", { name: "ส่งข้อความ" })).toBeNull();
  fireEvent.change(box, { target: { value: "ก".repeat(301) } });
  expect(screen.getByText("301/300")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "ดูตัวอย่าง" }));
  expect(screen.getByRole("alert").textContent).toMatch(/ยาวเกิน 300/);
  expect(api).toHaveBeenCalledTimes(1);
});

test("the cases list filters mine / all / unassigned", async () => {
  api.mockImplementation(async (path: string) => {
    if (path === "/radar/seen") return {};
    if (path === "/radar/cases?assigned=me") return { cases: [{ ...base, assigned_to: "me", assignee_name: "สมชาย" }] };
    return { cases: [] };
  });
  render(<CasesList />);
  expect(await screen.findByText(/ยังไม่มีเคสตรวจ/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "ของฉัน" }));
  expect(await screen.findByText("ผู้รับผิดชอบ: สมชาย")).toBeTruthy();
  expect(screen.getByRole("button", { name: "ของฉัน" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "ยังไม่มีคนรับ" }));
  expect(await screen.findByText(/ทุกเคสมีผู้รับผิดชอบแล้ว/)).toBeTruthy();
  expect(api.mock.calls.map(([p]) => p)).toEqual(expect.arrayContaining(["/radar/cases", "/radar/cases?assigned=me", "/radar/cases?assigned=none"]));
});
