import { expect, test } from "vitest";
import { loadLabel, openingStatus, opensOnWeekend, soonestOpening } from "@/lib/format";
import type { Hours } from "@/lib/types";

// Mon–Fri 08:30–17:00, Sat 09:00–15:00, Sun closed (the demo drop point)
const week: Hours[] = [1, 2, 3, 4, 5].map((day) => ({ day, open: "08:30", close: "17:00" })).concat([{ day: 6, open: "09:00", close: "15:00" }]);
// Bangkok is UTC+7: 2026-12-05 is a Saturday.
const bkk = (iso: string) => new Date(`${iso}+07:00`);

test("open now says until when", () => {
  expect(openingStatus(week, true, bkk("2026-12-05T10:00:00")).label).toBe("เปิดอยู่ ถึง 15:00 น.");
});

test("before opening today says today", () => {
  expect(openingStatus(week, false, bkk("2026-12-05T07:00:00")).label).toBe("เปิดอีกครั้ง วันนี้ 09:00 น.");
});

test("after Saturday closing skips closed Sunday to Monday", () => {
  const s = openingStatus(week, false, bkk("2026-12-05T16:00:00"));
  expect(s.label).toBe("เปิดอีกครั้ง จันทร์ 08:30 น.");
  expect(s.inMinutes).toBe(8 * 60 + 24 * 60 + 8 * 60 + 30); // 16:00 Sat → 08:30 Mon
});

test("late Friday night goes to Saturday, using Bangkok time not the server's", () => {
  // 01:30 Bangkok on Saturday is still Friday 18:30 UTC.
  expect(openingStatus(week, false, bkk("2026-12-05T01:30:00")).label).toBe("เปิดอีกครั้ง วันนี้ 09:00 น.");
});

test("no hours at all asks people to phone", () => {
  expect(openingStatus([], false, bkk("2026-12-05T10:00:00")).label).toBe("ไม่มีเวลาเปิด โทรถามก่อนไป");
});

test("capacity in words and weekend detection", () => {
  expect(loadLabel(47)).toBe("ยังรับได้");
  expect(loadLabel(92)).toBe("ใกล้เต็ม โทรถามก่อนไป");
  expect(opensOnWeekend(week)).toBe(true);
  expect(opensOnWeekend(week.filter((h) => h.day !== 6))).toBe(false);
});

test("the soonest closed point is suggested when nothing is open", () => {
  const points = [
    { name: "จตุจักร", open_now: false, opening_hours: week },
    { name: "ขอนแก่น", open_now: false, opening_hours: [{ day: 6, open: "08:00", close: "12:00" }] },
    { name: "เปิดอยู่", open_now: true, opening_hours: week },
  ];
  expect(soonestOpening(points, bkk("2026-12-05T07:00:00"))).toEqual({ name: "ขอนแก่น", label: "เปิดอีกครั้ง วันนี้ 08:00 น." });
});
