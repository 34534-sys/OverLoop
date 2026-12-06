import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { lotStats, StatRow } from "@/components/stat-row";
import type { LotSummary } from "@/lib/types";

test("StatRow shows each label with its value", () => {
  render(<StatRow items={[{ label: "ล็อตทั้งหมด", value: "3" }, { label: "น้ำหนักรวม", value: "1,820 kg" }]} />);
  expect(screen.getByText("ล็อตทั้งหมด").nextElementSibling?.textContent).toBe("3");
  expect(screen.getByText("1,820 kg")).toBeTruthy();
});

test("lotStats counts lots by stage and flags", () => {
  const lot = (status: LotSummary["status"], flagged = false, kg = 10) => ({ status, flagged, items_kg: kg }) as LotSummary;
  expect(lotStats([lot("open", false, 5), lot("in_transit", true), lot("in_transit"), lot("completed")])).toEqual({
    total: 4, open: 1, moving: 2, done: 1, flagged: 1, openKg: 5,
  });
});
