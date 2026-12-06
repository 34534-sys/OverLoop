import { render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { intakeBody, itemStage, safeDecode, safeNextPath } from "@/lib/lots";

vi.mock("@/lib/client-api", () => ({
  api: vi.fn(async () => ({ organizations: [] })),
  ApiError: class extends Error {},
}));

import { PickupForm } from "@/components/chain-desk";
import type { Lot } from "@/lib/types";

describe("safeNextPath only allows same-site paths after login", () => {
  test.each([
    ["/me", "/me"],
    ["/t/WT-ABC234?x=1", "/t/WT-ABC234?x=1"],
    ["//evil.example", null],
    ["/\\evil.example", null],
    ["https://evil.example/me", null],
    ["javascript:alert(1)", null],
    [null, null],
  ])("%s → %s", (input, out) => {
    expect(safeNextPath(input)).toBe(out);
  });
});

test("safeDecode falls back to the raw text on malformed escapes", () => {
  expect(safeDecode("WT-ABC%20")).toBe("WT-ABC ");
  expect(safeDecode("WT-%E0%A4%A")).toBe("WT-%E0%A4%A");
});

describe("itemStage", () => {
  test("items received before lot tracking say so instead of 'at the drop point'", () => {
    const s = itemStage(null);
    expect(s.status).toBeNull();
    expect(s.message).toContain("ก่อนเริ่มระบบติดตาม");
  });
  test("items in a lot follow the lot status", () => {
    expect(itemStage({ status: "in_transit" }).status).toBe("in_transit");
  });
});

test("intakeBody carries the idempotency key so a retry can't credit points twice", () => {
  const body = intakeBody("EC-7K3P9Q", [{ category_slug: "battery", condition: "hazardous", weight_kg: "0.5", qty: "2" }], "key-1");
  expect(body).toEqual({
    member_code: "EC-7K3P9Q",
    idempotency_key: "key-1",
    items: [{ category_slug: "battery", condition: "hazardous", weight_kg: 0.5, qty: 2, scan_id: null }],
  });
});

test("the pickup weight starts blank so the driver must weigh, with the sealed weight as reference", () => {
  const lot = { code: "WT-X2NXSJ", stream: "general", sealed_kg: 59.6 } as Lot;
  render(<PickupForm lot={lot} onDone={() => {}} />);
  const weight = screen.getByLabelText(/น้ำหนักที่ชั่งได้/) as HTMLInputElement;
  expect(weight.value).toBe("");
  expect(screen.getByText(/59\.6/)).toBeTruthy();
});
