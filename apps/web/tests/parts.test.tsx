import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { RubricPart } from "@/lib/integrity";

const api = vi.fn();
vi.mock("@/lib/client-api", () => ({ api: (...a: unknown[]) => api(...a), ApiError: class extends Error {} }));

vi.mock("@/components/require-role", () => ({ RequireRole: ({ children }: { children: (u: unknown) => React.ReactNode }) => children({ role: "repairer" }) }));

import { harvestDefaults, PART_STATUS } from "@/lib/parts";
import { HarvestPanel } from "@/components/harvest-panel";
import { PartsDesk, UsedForm } from "@/components/parts-desk";

const rubric: RubricPart[] = [
  { id: "screen", label_th: "หน้าจอ", weight: 30, salvageable: true },
  { id: "board", label_th: "เมนบอร์ด", weight: 25, salvageable: false },
  { id: "camera", label_th: "กล้อง", weight: 10, salvageable: true },
  { id: "battery", label_th: "แบตเตอรี่", weight: 20, salvageable: true },
];

beforeEach(() => api.mockReset());

test("harvest defaults: only salvageable parts the checklist confirmed ok", () => {
  expect(harvestDefaults([{ part: "screen", state: "damaged", severity: 3 }, { part: "camera", state: "ok", severity: 0 },
    { part: "board", state: "ok", severity: 0 }], rubric)).toEqual(["camera"]);
  expect(harvestDefaults(undefined, rubric)).toEqual([]);
  expect(PART_STATUS.needs_wipe.label).toBe("รอล้างข้อมูล");
});

test("the harvest panel lists salvageable parts, pre-ticked, and sends the selection", async () => {
  api.mockResolvedValue({ parts: [{ code: "IT-AAAA1111", part_id: "camera", status: "available" }] });
  const onDone = vi.fn();
  render(<HarvestPanel deviceCode="IT-DEV12345" parts={rubric} defaults={["camera"]} onDone={onDone} />);
  expect(screen.queryByLabelText("เมนบอร์ด")).toBeNull();
  expect((screen.getByLabelText("กล้อง") as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText("หน้าจอ") as HTMLInputElement).checked).toBe(false);
  await userEvent.click(screen.getByLabelText("หน้าจอ"));
  await userEvent.click(screen.getByRole("button", { name: /ถอด 2 ชิ้น/ }));
  const [path, init] = api.mock.calls[0] as [string, { body: string }];
  expect(path).toBe("/staff/items/IT-DEV12345/harvest");
  expect(JSON.parse(init.body)).toEqual({ parts: ["screen", "camera"] });
  expect(onDone).toHaveBeenCalledWith([{ code: "IT-AAAA1111", part_id: "camera", status: "available" }]);
});

test("'used in a repair' needs a short note before it is sent", async () => {
  api.mockResolvedValue({ ok: true });
  const onDone = vi.fn();
  render(<UsedForm code="IT-AAAA1111" onDone={onDone} />);
  await userEvent.type(screen.getByLabelText(/ใช้ซ่อมอะไร/), "จ");
  await userEvent.click(screen.getByRole("button", { name: "ยืนยันใช้ซ่อมแล้ว" }));
  expect(api).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toContain("3");
  await userEvent.type(screen.getByLabelText(/ใช้ซ่อมอะไร/), "อมือถือลูกค้า");
  await userEvent.click(screen.getByRole("button", { name: "ยืนยันใช้ซ่อมแล้ว" }));
  expect(api).toHaveBeenCalledWith("/parts/IT-AAAA1111/used", { method: "POST", body: JSON.stringify({ note: "จอมือถือลูกค้า" }) });
  expect(onDone).toHaveBeenCalled();
});

test("wiping a data-bearing part records the chosen method", async () => {
  api.mockResolvedValue({});
  const onDone = vi.fn();
  const { WipeForm } = await import("@/components/staff-parts");
  render(<WipeForm code="IT-BBBB2222" onDone={onDone} />);
  await userEvent.selectOptions(screen.getByLabelText(/วิธีล้างข้อมูล/), "secure_erase");
  await userEvent.click(screen.getByRole("button", { name: "บันทึกการล้างข้อมูล" }));
  expect(api).toHaveBeenCalledWith("/staff/parts/IT-BBBB2222/wipe", { method: "POST", body: JSON.stringify({ method: "secure_erase" }) });
  expect(onDone).toHaveBeenCalled();
});

test("part labels say they are spare parts, not a device condition", async () => {
  const { partLabel } = await import("@/lib/parts");
  const l = partLabel({ code: "IT-CCCC3333", part_id: "screen", label: "หน้าจอ", category_slug: "phone-tablet", status: "available",
    stores_data: false, wipe_method: null, source_code: "IT-DDDD4444", source_description: "สมาร์ตโฟน",
    drop_point_name: "จุดจตุจักร", drop_point_slug: "jj", reserved_by: null, reserve_expires_at: null, bonus_points: 30,
    created_at: "2026-12-01T03:00:00Z" });
  expect(l).toMatchObject({ code: "IT-CCCC3333", description: "หน้าจอ · จาก สมาร์ตโฟน", drop_point_name: "จุดจตุจักร", kind_label: "อะไหล่ · จาก IT-DDDD4444" });
});

test("a repair shop reserves a part from the shelf", async () => {
  const shelf = { code: "IT-EEEE5555", part_id: "screen", label: "หน้าจอ", category_slug: "phone-tablet", status: "available",
    stores_data: false, wipe_method: null, source_code: "IT-FFFF6666", source_description: "สมาร์ตโฟน", drop_point_name: "จุดจตุจักร",
    drop_point_slug: "jj", reserved_by: null, reserve_expires_at: null, bonus_points: 30, created_at: "2026-12-01T03:00:00Z" };
  api.mockImplementation((path: string = "") => Promise.resolve(path.startsWith("/parts?") ? { parts: [shelf] }
    : path === "/categories" ? [] : path === "/devices/mine" ? { devices: [] } : { parts: [] }));
  render(<PartsDesk />);
  await userEvent.click(await screen.findByRole("button", { name: /จองชิ้นนี้/ }));
  expect(api).toHaveBeenCalledWith("/parts/IT-EEEE5555/reserve", { method: "POST" });
  expect(await screen.findByRole("status")).toBeTruthy();
});

test("a part's public journey: harvested → data checked → collected by a shop → used", async () => {
  const { partJourney } = await import("@/lib/parts");
  const steps = (s: Parameters<typeof partJourney>[0]) => partJourney(s).steps.map((x) => x.done);
  expect(steps({ label: "SSD", status: "needs_wipe", used_at: null, wiped: false, shop: null })).toEqual([true, false, false, false]);
  expect(steps({ label: "SSD", status: "available", used_at: null, wiped: true, shop: null })).toEqual([true, true, false, false]);
  const used = partJourney({ label: "SSD", status: "used", used_at: "2026-12-01T03:00:00Z", wiped: true, shop: "Repair Café" });
  expect(used.steps.map((x) => x.done)).toEqual([true, true, true, true]);
  expect(used.message).toMatch(/Repair Café/);
  expect(partJourney({ label: "SSD", status: "destroyed", used_at: null, wiped: false, shop: null }).message).toMatch(/ทำลาย/);
});
