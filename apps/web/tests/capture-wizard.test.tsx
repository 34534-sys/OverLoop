import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { CaptureGuides } from "@/lib/integrity";

const api = vi.fn();
vi.mock("@/lib/client-api", () => ({ api: (...a: unknown[]) => api(...a), ApiError: class extends Error {} }));
vi.mock("@/lib/image", () => ({ compressImage: async (f: File) => f }));
vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));

import { CaptureWizard } from "@/components/capture-wizard";

const guides: CaptureGuides = {
  version: "1",
  categories: {
    "phone-tablet": {
      shots: [
        { id: "screen", label_th: "หน้าจอ", hint_th: "ถ่ายตรงๆ", required: true },
        { id: "back", label_th: "ด้านหลัง", hint_th: "พลิกเครื่อง", required: true },
        { id: "edges", label_th: "ขอบและพอร์ต", hint_th: "", required: false },
      ],
      parts: [],
    },
  },
};
const names = { "phone-tablet": "มือถือและแท็บเล็ต" };

test("assess unlocks only when every required shot is taken, then sends labelled photos", async () => {
  api.mockResolvedValue({ id: "scan-1", integrity_score: 90 });
  const onResult = vi.fn();
  render(<CaptureWizard guides={guides} categoryNames={names} initialCategory="phone-tablet" onResult={onResult} />);
  const assess = screen.getByRole("button", { name: /ประเมิน/ });
  expect((assess as HTMLButtonElement).disabled).toBe(true);

  await userEvent.upload(screen.getByLabelText(/หน้าจอ/), new File(["a"], "a.jpg", { type: "image/jpeg" }));
  expect((assess as HTMLButtonElement).disabled).toBe(true);
  await userEvent.upload(screen.getByLabelText(/ด้านหลัง/), new File(["b"], "b.jpg", { type: "image/jpeg" }));
  expect((assess as HTMLButtonElement).disabled).toBe(false);

  await userEvent.click(assess);
  expect(api).toHaveBeenCalledTimes(1);
  const [path, init] = api.mock.calls[0] as [string, { body: FormData }];
  expect(path).toBe("/scans");
  expect(init.body.getAll("shot")).toEqual(["screen", "back"]);
  expect(init.body.getAll("image")).toHaveLength(2);
  expect(init.body.get("category")).toBe("phone-tablet");
  expect(onResult).toHaveBeenCalledWith({ id: "scan-1", integrity_score: 90 }, ["screen", "back"]);
});

test("categories follow the site's order and default to phones", () => {
  const g: CaptureGuides = { version: "1", categories: {
    battery: { shots: [{ id: "item", label_th: "ตัวแบต", hint_th: "", required: true }], parts: [] },
    "phone-tablet": guides.categories["phone-tablet"],
  } };
  render(<CaptureWizard guides={g} categoryNames={{ "phone-tablet": "มือถือ", battery: "แบตเตอรี่" }} onResult={() => {}} />);
  const select = screen.getByLabelText("ประเภทอุปกรณ์") as HTMLSelectElement;
  expect(select.value).toBe("phone-tablet");
  expect([...select.options].map((o) => o.value)).toEqual(["phone-tablet", "battery"]);
});

const twoCats: CaptureGuides = { version: "1", categories: {
  "phone-tablet": guides.categories["phone-tablet"],
  battery: { shots: [{ id: "item", label_th: "ตัวแบต", hint_th: "", required: true }], parts: [] },
} };

test("shows one angle at a time with a large shutter, then moves to the next angle", async () => {
  render(<CaptureWizard guides={guides} categoryNames={names} initialCategory="phone-tablet" onResult={() => {}} />);
  expect(screen.getByText("มุมที่ 1 จาก 3")).toBeTruthy();
  expect(screen.queryByLabelText(/ถ่ายรูปด้านหลัง/)).toBeNull();
  await userEvent.upload(screen.getByLabelText("ถ่ายรูปหน้าจอ"), new File(["a"], "a.jpg", { type: "image/jpeg" }));
  expect(screen.getByText("มุมที่ 2 จาก 3")).toBeTruthy();
  expect(screen.getByLabelText("ถ่ายรูปด้านหลัง")).toBeTruthy();
  // Any angle can be reopened from the strip.
  await userEvent.click(screen.getByRole("button", { name: /หน้าจอ/ }));
  expect(screen.getByLabelText("ถ่ายใหม่: หน้าจอ")).toBeTruthy();
});

test("changing the device type does not throw away photos already taken", async () => {
  render(<CaptureWizard guides={twoCats} categoryNames={{ "phone-tablet": "มือถือ", battery: "แบตเตอรี่" }} onResult={() => {}} />);
  await userEvent.upload(screen.getByLabelText("ถ่ายรูปหน้าจอ"), new File(["a"], "a.jpg", { type: "image/jpeg" }));
  const select = screen.getByLabelText("ประเภทอุปกรณ์");
  await userEvent.selectOptions(select, "battery");
  expect(screen.getByRole("button", { name: /ประเมิน/ }).textContent).toContain("0 รูป");
  await userEvent.selectOptions(select, "phone-tablet");
  expect(screen.getByRole("button", { name: /ประเมิน/ }).textContent).toContain("1 รูป");
  expect(screen.getByRole("button", { name: /หน้าจอ/ }).textContent).toContain("ถ่ายแล้ว");
});
