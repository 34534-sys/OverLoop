import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const hours = [1, 2, 3, 4, 5].map((day) => ({ day, open: "08:30", close: "17:00" }));
vi.mock("@/lib/server-api", () => ({
  getDropPointsOrNull: async () => [
    { slug: "a", name: "จุดรับจตุจักร", open_now: false, opening_hours: hours },
    { slug: "b", name: "จุดรับบางรัก", open_now: false, opening_hours: [{ day: 6, open: "09:00", close: "12:00" }] },
  ],
}));
vi.mock("@/components/mini-map", () => ({ PointsMap: () => <div /> }));

import { HomeMap } from "@/components/home-map";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-04T18:00:00+07:00")); });
afterEach(() => vi.useRealTimers());

test("when nothing is open, home names the point that opens soonest", async () => {
  render(await HomeMap());
  expect(screen.getByText(/เปิดอยู่ตอนนี้ 0 จุด/)).toBeTruthy();
  expect(screen.getByText(/เปิดเร็วที่สุด/).textContent).toBe("เปิดเร็วที่สุด: จุดรับบางรัก — เปิดอีกครั้ง เสาร์ 09:00 น.");
});
