import { expect, test } from "vitest";
import { cellKind, cellLines, statusLabel, provinceRows } from "@/lib/signals";
import type { PublicCell } from "@/lib/types";

const cell = (o: Partial<PublicCell>): PublicCell => ({
  lat: 13.72, lng: 101.23, province: "ฉะเชิงเทรา", hotspots: 0, fire_days: 0, reports: 0, air: 0, satellite: 0,
  status: "none", last_at: "2026-12-05T00:00:00+07:00", ...o,
});

test("closed cells are grey, repeated fires ember, reports amber", () => {
  expect(cellKind(cell({ hotspots: 4, fire_days: 3, status: "closed" }))).toBe("closed");
  expect(cellKind(cell({ hotspots: 3, fire_days: 2 }))).toBe("fire");
  expect(cellKind(cell({ hotspots: 1, fire_days: 1, reports: 1 }))).toBe("report");
  expect(cellKind(cell({ hotspots: 1, fire_days: 1 }))).toBe("fire");
});

test("cell lines are plain Thai sentences with counts, never names", () => {
  const lines = cellLines(cell({ hotspots: 5, fire_days: 3, reports: 2, air: 1 }));
  expect(lines).toEqual([
    "ดาวเทียมพบไฟ 3 วัน",
    "ประชาชนแจ้ง 2 เรื่อง",
    "สถานีวัดฝุ่นพบ PM2.5 พุ่งตอนกลางคืน 1 ครั้ง",
  ]);
  expect(cellLines(cell({ satellite: 1 }))).toEqual(["ภาพดาวเทียมพื้นที่เปลี่ยน 1 ครั้ง"]);
});

test("status labels say what officers are doing", () => {
  expect(statusLabel("inspecting")).toBe("เจ้าหน้าที่กำลังลงตรวจ");
  expect(statusLabel("open")).toBe("เจ้าหน้าที่รับเรื่องแล้ว");
  expect(statusLabel("closed")).toBe("ตรวจแล้ว ปิดเรื่อง");
  expect(statusLabel("none")).toBe("ยังไม่มีเจ้าหน้าที่รับเรื่อง");
});

test("province rows sort by signals and keep closed counts", () => {
  const rows = provinceRows([{ province: "ระยอง", cells: 2, closed: 1 }, { province: "ฉะเชิงเทรา", cells: 5, closed: 0 }]);
  expect(rows.map((r) => r.province)).toEqual(["ฉะเชิงเทรา", "ระยอง"]);
  expect(rows[0].share).toBe(1);
  expect(rows[1].share).toBeCloseTo(0.4);
});
