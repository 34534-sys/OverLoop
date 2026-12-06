import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { DropPointCard } from "@/components/drop-point-card";
import type { DropPoint } from "@/lib/types";

const base: DropPoint = {
  id: "1", slug: "jj", name: "จุดรับคืนจตุจักร", address: "", district: "จตุจักร", province: "กรุงเทพมหานคร",
  lat: 13.8, lng: 100.55, capacity_kg: 800, current_load_kg: 300, load_percent: 37, phone: "02-000-0001",
  categories: [], open_now: true, active: true,
  opening_hours: [{ day: 6, open: "09:00", close: "15:00" }],
};
const sat10 = new Date("2026-12-05T10:00:00+07:00");

test("an open point shows a green status pill; call is outlined, directions is the main button", () => {
  render(<DropPointCard p={base} now={sat10} />);
  const pill = screen.getByText("เปิดอยู่ ถึง 15:00 น.");
  expect(pill.className).toMatch(/bg-success-soft/);
  expect(screen.getByRole("link", { name: /โทร/ }).className).toMatch(/btn-secondary/);
  expect(screen.getByRole("link", { name: /นำทาง/ }).className).toMatch(/btn-primary/);
});

test("a closed point shows a grey pill with when it opens next", () => {
  render(<DropPointCard p={{ ...base, open_now: false }} now={new Date("2026-12-05T07:00:00+07:00")} />);
  expect(screen.getByText("เปิดอีกครั้ง วันนี้ 09:00 น.").className).toMatch(/bg-surface-2/);
});

test("a nearly full point warns in yellow, in words", () => {
  render(<DropPointCard p={{ ...base, load_percent: 94 }} now={sat10} />);
  expect(screen.getByText("ใกล้เต็ม โทรถามก่อนไป").className).toMatch(/text-accent/);
});
