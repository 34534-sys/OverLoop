import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyReading, editField, emptyForm, findingsSummary, hasCheckable, toConfirmBody, validReg, validate, type DocReading,
} from "@/lib/doc-reader";

vi.mock("@/lib/client-api", () => {
  class ApiError extends Error {
    constructor(public status: number, public code: string, message: string) { super(message); }
  }
  return { api: vi.fn(), ApiError };
});
vi.mock("@/lib/image", () => ({ compressImage: vi.fn(async (f: File) => f) }));
import { api, ApiError } from "@/lib/client-api";
import { DocCheckPanel } from "@/components/doc-check-panel";

const reading = (over: Partial<DocReading> = {}): DocReading => ({
  doc_type: "manifest", facility_reg: "10131300125359", waste_code: "16 06 01*", weight_kg: 1250.5,
  generator: { name: "บริษัท ก จำกัด", reg: null }, transporter: { name: null, reg: null },
  receiver: { name: "โรงงานรับ", reg: "3-105-1/45ฉช" }, date: "2026-11-30", unsure: ["receiver.reg"], ...over,
});

describe("doc reader logic", () => {
  it("fills empty fields from the AI and marks them, unsure ones separately", () => {
    const f = applyReading(emptyForm(), reading());
    expect(f.values.facility_reg).toBe("10131300125359");
    expect(f.values.weight_kg).toBe("1250.5");
    expect(f.values["transporter.name"]).toBe("");
    expect(f.suggested.has("facility_reg")).toBe(true);
    expect(f.suggested.has("transporter.name")).toBe(false); // null stays empty, never guessed
    expect(f.unsure.has("receiver.reg")).toBe(true);
  });

  it("never overrides what the user typed", () => {
    const f = applyReading(emptyForm({ facility_reg: "3-105-1/45ฉช" }), reading());
    expect(f.values.facility_reg).toBe("3-105-1/45ฉช");
    expect(f.suggested.has("facility_reg")).toBe(false);
  });

  it("editing a field removes its AI and unsure marks", () => {
    const f = editField(applyReading(emptyForm(), reading()), "receiver.reg", "3-105-1/46ฉช");
    expect(f.suggested.has("receiver.reg")).toBe(false);
    expect(f.unsure.has("receiver.reg")).toBe(false);
    expect(f.suggested.has("facility_reg")).toBe(true);
  });

  it("validates like the server", () => {
    expect(validReg("1013 1300 1253 59")).toBe(true);
    expect(validReg("๑๐๑๓๑๓๐๐๑๒๕๓๕๙")).toBe(true);
    expect(validReg("น.106-158/2566-นสร.")).toBe(true);
    expect(validReg("12345")).toBe(false);
    const f = editField(editField(editField(emptyForm(), "facility_reg", "123"), "weight_kg", "0"), "date", "30/11/2569");
    expect(Object.keys(validate(f)).sort()).toEqual(["date", "facility_reg", "weight_kg"]);
    expect(validate(editField(emptyForm(), "date", "2569-11-30")).date).toBeTruthy(); // BE year
    expect(validate(applyReading(emptyForm(), reading()))).toEqual({});
  });

  it("sends empty fields as null and no lot code", () => {
    const body = toConfirmBody(editField(emptyForm(), "weight_kg", "1,250"), "ab".repeat(32));
    expect(body.fields.weight_kg).toBe(1250);
    expect(body.fields.facility_reg).toBeNull();
    expect(body.fields.receiver).toEqual({ name: null, reg: null });
    expect("lot_code" in body || "lot_code" in body.fields).toBe(false);
    expect(body.image_sha256).toHaveLength(64);
    expect("image_sha256" in toConfirmBody(emptyForm(), null)).toBe(false);
  });

  it("needs something to check and summarises findings in Thai", () => {
    expect(hasCheckable(emptyForm())).toBe(false);
    expect(hasCheckable(editField(emptyForm(), "receiver.reg", "3-105-1/45ฉช"))).toBe(true);
    expect(hasCheckable(editField(emptyForm(), "weight_kg", "12"))).toBe(false);
    expect(findingsSummary({ check_id: "x", findings: [], checked: [] })).toContain("ไม่พบจุดที่ไม่ตรง");
    expect(findingsSummary({ check_id: "x", checked: [], findings: [
      { code: "receiver_unlicensed", message_th: "…", signal: true }, { code: "facility_not_registered", message_th: "…", signal: false },
    ] })).toBe("พบ 2 จุดที่ไม่ตรง · ส่งเป็นสัญญาณให้เจ้าหน้าที่ตรวจ 1 รายการ");
  });
});

describe("DocCheckPanel", () => {
  afterEach(() => { cleanup(); vi.mocked(api).mockReset(); });

  it("shows what the AI read for checking, then the findings", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/docs/extract") return { reading: reading(), image_sha256: "ab".repeat(32) } as never;
      return { check_id: "c1", checked: ["ใบอนุญาตของผู้รับ"], findings: [
        { code: "receiver_unlicensed", message_th: "ใบกำกับระบุผู้รับ โรงงานรับ (3-105-1/45ฉช) ซึ่งไม่มีใบอนุญาตรับของเสียอันตราย", signal: true },
      ] } as never;
    });
    const user = userEvent.setup();
    render(<DocCheckPanel />);
    await user.upload(screen.getByLabelText("ถ่ายหรือเลือกรูปเอกสาร"), new File([new Uint8Array([255, 216, 255])], "m.jpg", { type: "image/jpeg" }));
    expect(await screen.findByDisplayValue("10131300125359")).toBeTruthy();
    expect(screen.getAllByText("AI อ่านให้ โปรดตรวจ").length).toBeGreaterThan(1);
    expect(screen.getByText("AI ไม่แน่ใจ ตรวจให้ดี")).toBeTruthy();
    expect(vi.mocked(api).mock.calls[0][1]?.body).toContain("data:image/jpeg;base64,");

    await user.click(screen.getByRole("button", { name: "ยืนยันและตรวจกับทะเบียน" }));
    expect(await screen.findByText(/ไม่มีใบอนุญาตรับของเสียอันตราย/)).toBeTruthy();
    const sent = JSON.parse(String(vi.mocked(api).mock.calls[1][1]?.body));
    expect(sent.lot_code).toBeUndefined();
    expect(sent.image_sha256).toBe("ab".repeat(32));
    expect(sent.fields.receiver.reg).toBe("3-105-1/45ฉช");
  });

  it("AI down: Thai message, and the fields can still be typed and confirmed", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/docs/extract") throw new ApiError(503, "doc_ai_unavailable", "AI อ่านเอกสารใช้ไม่ได้ชั่วคราว พิมพ์ข้อมูลจากเอกสารเองแล้วกดยืนยันได้ตามปกติ");
      return { check_id: "c2", checked: [], findings: [] } as never;
    });
    const user = userEvent.setup();
    render(<DocCheckPanel />);
    const confirm = screen.getByRole("button", { name: "ยืนยันและตรวจกับทะเบียน" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.upload(screen.getByLabelText("ถ่ายหรือเลือกรูปเอกสาร"), new File([new Uint8Array([1])], "m.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText(/AI อ่านเอกสารใช้ไม่ได้ชั่วคราว/)).toBeTruthy();

    await user.type(screen.getByLabelText(/^เลขทะเบียนโรงงาน/), "12");
    expect(screen.getByText("รูปแบบเลขทะเบียนไม่ถูกต้อง")).toBeTruthy();
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.clear(screen.getByLabelText(/^เลขทะเบียนโรงงาน/));
    await user.type(screen.getByLabelText(/^เลขทะเบียนโรงงาน/), "10131300125359");
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    await user.click(confirm);
    expect(await screen.findByText("ไม่พบจุดที่ไม่ตรงกับทะเบียน")).toBeTruthy();
    const sent = JSON.parse(String(vi.mocked(api).mock.calls.at(-1)?.[1]?.body));
    expect(sent.image_sha256).toBeUndefined();
    expect(sent.fields.facility_reg).toBe("10131300125359");
  });
});
