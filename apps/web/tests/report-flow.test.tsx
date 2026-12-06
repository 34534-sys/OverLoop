import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

const api = vi.fn();
vi.mock("@/lib/client-api", () => ({
  api: (...a: unknown[]) => api(...a),
  ApiError: class ApiError extends Error { constructor(public status: number, public code: string, m: string) { super(m); } },
}));
vi.mock("@/lib/image", () => ({ compressImage: async (f: File) => f }));
vi.mock("@/components/pick-point-map-lazy", () => ({ PickPointMapLazy: () => <div data-testid="pick-map" /> }));

import { ReportFlow } from "@/components/report-flow";

function mockGeo(ok = true) {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (yes: PositionCallback, no: PositionErrorCallback) =>
        ok ? yes({ coords: { latitude: 13.72, longitude: 101.23, accuracy: 15 } } as GeolocationPosition)
          : no({ code: 1, message: "denied" } as GeolocationPositionError),
    },
  });
}

const next = () => fireEvent.click(screen.getByRole("button", { name: "ถัดไป" }));
const photo = (name = "a.jpg") => new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], name, { type: "image/jpeg" });

beforeEach(() => { api.mockReset(); mockGeo(); });

async function toStep2() {
  render(<ReportFlow />);
  fireEvent.click(screen.getByRole("radio", { name: /เผาขยะ/ }));
  next();
  await screen.findByText("ขั้นที่ 2 จาก 3");
}

test("step 1 needs a kind before going on", () => {
  render(<ReportFlow />);
  expect(screen.getByText("ขั้นที่ 1 จาก 3")).toBeTruthy();
  expect((screen.getByRole("button", { name: "ถัดไป" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByRole("radio")).toHaveLength(4);
  fireEvent.click(screen.getByRole("radio", { name: /รถขนขยะ/ }));
  expect((screen.getByRole("button", { name: "ถัดไป" }) as HTMLButtonElement).disabled).toBe(false);
});

test("step 2 needs a place and a photo or story; current location fills the place", async () => {
  await toStep2();
  const nextBtn = screen.getByRole("button", { name: "ถัดไป" }) as HTMLButtonElement;
  expect(nextBtn.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /ใช้ตำแหน่งปัจจุบัน/ }));
  await screen.findByText(/แม่นยำราว 15 ม/);
  expect(nextBtn.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/เล่าเหตุการณ์/), { target: { value: "ควันดำหลังวัด" } });
  expect(nextBtn.disabled).toBe(false);
});

test("a denied location offers the map to place a pin", async () => {
  mockGeo(false);
  await toStep2();
  fireEvent.click(screen.getByRole("button", { name: /ใช้ตำแหน่งปัจจุบัน/ }));
  await screen.findByText(/แตะบนแผนที่/);
  expect(screen.getByTestId("pick-map")).toBeTruthy();
});

test("at most three photos", async () => {
  await toStep2();
  const input = screen.getByLabelText(/ถ่ายรูป/) as HTMLInputElement;
  fireEvent.change(input, { target: { files: [photo("1.jpg"), photo("2.jpg"), photo("3.jpg"), photo("4.jpg")] } });
  await waitFor(() => expect(screen.getAllByRole("img", { name: /รูปที่/ })).toHaveLength(3));
  expect(screen.getByText(/ได้ไม่เกิน 3 รูป/)).toBeTruthy();
});

test("sending posts the report anonymously by default and shows the reference code", async () => {
  api.mockResolvedValueOnce({ code: "RP-7K3P-Q9", province: "ฉะเชิงเทรา", merged: false, photo_count: 1 });
  await toStep2();
  fireEvent.click(screen.getByRole("button", { name: /ใช้ตำแหน่งปัจจุบัน/ }));
  await screen.findByText(/แม่นยำราว/);
  fireEvent.change(screen.getByLabelText(/ถ่ายรูป/), { target: { files: [photo()] } });
  await screen.findByRole("img", { name: "รูปที่ 1" });
  next();
  await screen.findByText("ขั้นที่ 3 จาก 3");
  expect((screen.getByRole("checkbox", { name: /ไม่เปิดเผยชื่อ/ }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: /ฝึก AI/ }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "ส่งเรื่อง" }));
  await screen.findByText("RP-7K3P-Q9");
  const [path, init] = api.mock.calls[0];
  expect(path).toBe("/reports");
  const body = JSON.parse((init as RequestInit).body as string);
  expect(body).toMatchObject({ kind: "burning", lat: 13.72, lng: 101.23, accuracy_m: 15, anonymous: true, training_consent: false });
  expect(body.photos).toHaveLength(1);
  expect(screen.getByRole("link", { name: /ดูความคืบหน้า/ }).getAttribute("href")).toBe("/report/RP-7K3P-Q9");
});

test("a server error is shown and nothing is lost", async () => {
  api.mockRejectedValueOnce(Object.assign(new Error("แจ้งเหตุถี่เกินไป กรุณารอสักครู่แล้วลองใหม่"), { status: 429 }));
  await toStep2();
  fireEvent.click(screen.getByRole("button", { name: /ใช้ตำแหน่งปัจจุบัน/ }));
  await screen.findByText(/แม่นยำราว/);
  fireEvent.change(screen.getByLabelText(/เล่าเหตุการณ์/), { target: { value: "กลิ่นไหม้" } });
  next();
  fireEvent.click(await screen.findByRole("button", { name: "ส่งเรื่อง" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/ถี่เกินไป/);
  expect(screen.getByText("ขั้นที่ 3 จาก 3")).toBeTruthy();
});
