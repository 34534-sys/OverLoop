import { describe, expect, test } from "vitest";
import { loadLabel, openingStatus, opensOnWeekend, soonestOpening } from "@/lib/format";
import type { Hours } from "@/lib/types";

const weekdays: Hours[] = [1, 2, 3, 4, 5].map((day) => ({ day, open: "08:30", close: "17:00" }));
const withSat: Hours[] = [...weekdays, { day: 6, open: "09:00", close: "12:00" }];
// Times are Bangkok (UTC+7). 2026-12-04 is a Friday.
const bkk = (iso: string) => new Date(`${iso}+07:00`);

describe("openingStatus", () => {
  test("open now says until when", () => {
    expect(openingStatus(weekdays, true, bkk("2026-12-04T10:00:00")).label).toBe("เปิดอยู่ ถึง 17:00 น.");
  });
  test("closed in the evening points to the next day it opens", () => {
    expect(openingStatus(withSat, false, bkk("2026-12-04T18:00:00")).label).toBe("เปิดอีกครั้ง เสาร์ 09:00 น.");
    expect(openingStatus(weekdays, false, bkk("2026-12-04T18:00:00")).label).toBe("เปิดอีกครั้ง จันทร์ 08:30 น.");
  });
  test("closed before opening today says วันนี้", () => {
    expect(openingStatus(weekdays, false, bkk("2026-12-04T07:00:00")).label).toBe("เปิดอีกครั้ง วันนี้ 08:30 น.");
  });
  test("no hours: ask by phone", () => {
    expect(openingStatus([], false, bkk("2026-12-04T07:00:00")).label).toBe("ไม่มีเวลาเปิด โทรถามก่อนไป");
  });
});

test("weekend filter and plain capacity words", () => {
  expect(opensOnWeekend(weekdays)).toBe(false);
  expect(opensOnWeekend(withSat)).toBe(true);
  expect(loadLabel(47)).toBe("ยังรับได้");
  expect(loadLabel(92)).toBe("ใกล้เต็ม โทรถามก่อนไป");
});

test("soonestOpening names the closed point that opens first", () => {
  const points = [
    { name: "ก", open_now: false, opening_hours: weekdays },
    { name: "ข", open_now: false, opening_hours: withSat },
    { name: "ค", open_now: false, opening_hours: [] },
  ];
  expect(soonestOpening(points, bkk("2026-12-04T18:00:00"))).toEqual({ name: "ข", label: "เปิดอีกครั้ง เสาร์ 09:00 น." });
  expect(soonestOpening([points[2]], bkk("2026-12-04T18:00:00"))).toBeNull();
});
