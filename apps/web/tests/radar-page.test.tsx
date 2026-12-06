import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

const getPublicRadar = vi.fn();
vi.mock("@/lib/server-api", () => ({ getPublicRadar: (...a: unknown[]) => getPublicRadar(...a) }));
vi.mock("@/components/signal-map-lazy", () => ({ SignalMapLazy: ({ cells }: { cells: unknown[] }) => <div data-testid="map">{cells.length}</div> }));

import { RadarBody } from "@/components/radar-body";

const data = {
  days: 30,
  cells: [{ lat: 13.72, lng: 101.23, province: "ฉะเชิงเทรา", hotspots: 3, fire_days: 3, reports: 2, air: 0, satellite: 0, status: "inspecting", last_at: "2026-12-05T00:00:00+07:00" }],
  provinces: [{ province: "ระยอง", cells: 1, closed: 1 }, { province: "ฉะเชิงเทรา", cells: 4, closed: 0 }],
};

async function show(days?: string) {
  render(await RadarBody({ searchParams: Promise.resolve(days ? { days } : {}) }));
}

test("defaults to 30 days, marks the active range, and says points are not verdicts", async () => {
  getPublicRadar.mockResolvedValueOnce(data);
  await show();
  expect(getPublicRadar).toHaveBeenLastCalledWith(30);
  const range = within(screen.getByRole("group", { name: "ช่วงเวลา" }));
  expect(range.getByRole("link", { name: "30 วัน" }).getAttribute("aria-current")).toBe("page");
  expect(range.getByRole("link", { name: "7 วัน" }).getAttribute("href")).toBe("/radar?days=7");
  expect(screen.getByText(/ไม่ใช่คำตัดสินว่าใครผิด/)).toBeTruthy();
  expect(screen.getByText(/คลาดเคลื่อนราว 1 กม/)).toBeTruthy();
  expect(screen.getByTestId("map").textContent).toBe("1");
});

test("the province table is sorted and real numbers come from the API", async () => {
  getPublicRadar.mockResolvedValueOnce(data);
  await show("90");
  expect(getPublicRadar).toHaveBeenLastCalledWith(90);
  const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
  expect(rows.map((r) => r.querySelector("th,td")?.textContent)).toEqual(["ฉะเชิงเทรา", "ระยอง"]);
  expect(rows[0].textContent).toContain("4");
});

test("an unknown range falls back to 30 days", async () => {
  getPublicRadar.mockResolvedValueOnce(data);
  await show("999");
  expect(getPublicRadar).toHaveBeenLastCalledWith(30);
});

test("an unreachable API says so instead of drawing an empty map", async () => {
  getPublicRadar.mockResolvedValueOnce(null);
  await show();
  expect(screen.getByRole("status").textContent).toMatch(/โหลดข้อมูลไม่ได้/);
  expect(screen.queryByTestId("map")).toBeNull();
});

test("the summary totals come straight from the province rows", async () => {
  getPublicRadar.mockResolvedValueOnce(data);
  await show();
  const summary = within(screen.getByRole("region", { name: /ภาพรวม/ }));
  expect(summary.getByText("จุดสัญญาณ").nextElementSibling?.textContent).toBe("5");
  expect(summary.getByText("จังหวัด").nextElementSibling?.textContent).toBe("2");
  expect(summary.getByText("ปิดเรื่องแล้ว").nextElementSibling?.textContent).toBe("1");
});
