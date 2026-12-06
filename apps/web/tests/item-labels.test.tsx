import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { ItemLabelSheet } from "@/components/item-labels";
import type { ItemTagLabel } from "@/lib/types";

const tags: ItemTagLabel[] = [
  { code: "IT-89E7YM34", category_slug: "phone-tablet", category_name: "มือถือและแท็บเล็ต", condition: "reusable",
    description: "สมาร์ตโฟน", drop_point_name: "จุดรับจตุจักร", received_at: "2026-12-01T06:47:00Z" },
  { code: "IT-F58RAZGB", category_slug: "cable-charger", category_name: "สายไฟและที่ชาร์จ", condition: "recycle",
    description: "สายไฟและที่ชาร์จ", drop_point_name: "จุดรับจตุจักร", received_at: "2026-12-01T06:47:00Z" },
];

test("renders one 50×30 mm thermal label per tag", () => {
  const { container } = render(<ItemLabelSheet tags={tags} origin="https://eco.example" />);
  expect(container.querySelectorAll(".print-itemlabel")).toHaveLength(2);
});

test("each label carries the grouped code, description and condition", () => {
  const { container } = render(<ItemLabelSheet tags={tags} origin="https://eco.example" />);
  const first = container.querySelectorAll(".print-itemlabel")[0];
  expect(first.textContent).toContain("IT-89E7-YM34");
  expect(first.textContent).toContain("สมาร์ตโฟน");
  expect(first.textContent).toContain("ใช้ซ้ำได้");
});

test("each QR is labelled with the public item URL it encodes", () => {
  const { getByLabelText } = render(<ItemLabelSheet tags={tags} origin="https://eco.example" />);
  expect(getByLabelText("QR https://eco.example/i/IT-F58RAZGB")).toBeTruthy();
});
