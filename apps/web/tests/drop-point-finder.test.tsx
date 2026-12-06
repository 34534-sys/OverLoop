import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { DropPoint } from "@/lib/types";

vi.mock("next/dynamic", () => ({ default: () => function Map() { return <div data-testid="map" />; } }));
vi.mock("@/lib/client-api", () => ({ api: vi.fn(), ApiError: class extends Error {} }));

import { DropPointFinder } from "@/components/drop-point-finder";
import { DropPointCard } from "@/components/drop-point-card";

const point: DropPoint = {
  id: "1", slug: "jatujak", name: "จุดรับจตุจักร", address: "", district: "จตุจักร", province: "กรุงเทพฯ", lat: 13.8, lng: 100.5,
  opening_hours: [], capacity_kg: 100, current_load_kg: 10, load_percent: 10, phone: "02-123-4567", categories: ["phone-tablet"],
  open_now: true, active: true,
};

test("the map comes first, already open, with a ใกล้ฉัน button", () => {
  render(<DropPointFinder initial={[point]} categories={[]} />);
  const map = screen.getByTestId("map");
  expect(screen.queryByRole("button", { name: /แสดงแผนที่/ })).toBeNull();
  const near = screen.getByRole("button", { name: /ใกล้ฉัน/ });
  expect(map.compareDocumentPosition(near) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(map.compareDocumentPosition(screen.getByText("จุดรับจตุจักร")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("a closed card says when it opens next, shows hours under the name, and capacity in words", () => {
  const closed = { ...point, open_now: false, load_percent: 47, opening_hours: [{ day: 6, open: "09:00", close: "12:00" }] };
  render(<DropPointCard p={closed} now={new Date("2026-12-04T18:00:00+07:00")} />);
  expect(screen.getByText("เปิดอีกครั้ง เสาร์ 09:00 น.")).toBeTruthy();
  const hours = screen.getByText("เสาร์ 09:00–12:00 น.");
  expect(screen.getByRole("heading", { name: /จุดรับจตุจักร/ }).compareDocumentPosition(hours) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText("ยังรับได้")).toBeTruthy();
  expect(screen.queryByText(/ใช้ไป/)).toBeNull();
});

test("the weekend filter keeps only points open on Saturday or Sunday", async () => {
  const sat = { ...point, slug: "sat", name: "จุดเปิดเสาร์", opening_hours: [{ day: 6, open: "09:00", close: "12:00" }] };
  const weekday = { ...point, slug: "wk", name: "จุดเปิดวันธรรมดา", opening_hours: [{ day: 1, open: "09:00", close: "17:00" }] };
  render(<DropPointFinder initial={[sat, weekday]} categories={[]} />);
  await userEvent.click(screen.getByLabelText("เปิดวันเสาร์/อาทิตย์"));
  expect(screen.getByText("จุดเปิดเสาร์")).toBeTruthy();
  expect(screen.queryByText("จุดเปิดวันธรรมดา")).toBeNull();
});

test("each drop point has a call button", () => {
  render(<DropPointCard p={point} />);
  expect(screen.getByRole("link", { name: /โทร/ }).getAttribute("href")).toBe("tel:021234567");
});

test("no call button when the phone number is unknown", () => {
  render(<DropPointCard p={{ ...point, phone: "" }} />);
  expect(screen.queryByRole("link", { name: /โทร/ })).toBeNull();
});
