import { describe, expect, test } from "vitest";
import { countTags, formatItemCode, homeFor, itemSubtitle, parseAnyCode, parseLotCode, withinTolerance } from "@/lib/lots";

describe("parseAnyCode", () => {
  test("recognises item codes typed in any case, with or without the middle dash", () => {
    expect(parseAnyCode("it-89e7-ym34")).toEqual({ kind: "item", code: "IT-89E7YM34" });
    expect(parseAnyCode("IT-89E7YM34")).toEqual({ kind: "item", code: "IT-89E7YM34" });
  });

  test("accepts codes typed the way people read them off paper: spaces, lowercase, stray dashes", () => {
    expect(parseAnyCode("it 28ft jgrv")).toEqual({ kind: "item", code: "IT-28FTJGRV" });
    expect(parseAnyCode(" IT - 28FT - JGRV ")).toEqual({ kind: "item", code: "IT-28FTJGRV" });
    expect(parseAnyCode("wt 6v7 wxp")).toEqual({ kind: "lot", code: "WT-6V7WXP" });
  });

  test("an 8-character code without a prefix is an item (lot codes have 6)", () => {
    expect(parseAnyCode("28ft jgrv")).toEqual({ kind: "item", code: "IT-28FTJGRV" });
  });

  test("reads the code out of a scanned item QR URL", () => {
    expect(parseAnyCode("https://eco.example/i/IT-89E7-YM34")).toEqual({ kind: "item", code: "IT-89E7YM34" });
  });

  test("an /i/ URL is an item even when the code has no IT- prefix", () => {
    expect(parseAnyCode("https://eco.example/i/89e7ym34")).toEqual({ kind: "item", code: "IT-89E7YM34" });
  });

  test("treats WT codes, bare lot codes and /t/ URLs as lots", () => {
    expect(parseAnyCode("WT-ABC234")).toEqual({ kind: "lot", code: "WT-ABC234" });
    expect(parseAnyCode("abc234")).toEqual({ kind: "lot", code: "WT-ABC234" });
    expect(parseAnyCode("https://eco.example/t/WT-ABC234?utm=x")).toEqual({ kind: "lot", code: "WT-ABC234" });
  });

  test("returns null for blank input", () => {
    expect(parseAnyCode("   ")).toBeNull();
  });
});

test("parseLotCode adds the WT- prefix only when missing", () => {
  expect(parseLotCode("x2nxsj")).toBe("WT-X2NXSJ");
  expect(parseLotCode("WT-X2NXSJ")).toBe("WT-X2NXSJ");
});

test("formatItemCode groups the 8 characters as XXXX-XXXX", () => {
  expect(formatItemCode("IT-89E7YM34")).toBe("IT-89E7-YM34");
  expect(formatItemCode("IT-89E7-YM34")).toBe("IT-89E7-YM34");
});

describe("withinTolerance mirrors the API rule max(3%, 0.5 kg)", () => {
  test.each([
    [100, 97.5, true],
    [100, 96.9, false],
    [100, 103.2, false],
    [10, 9.6, true], // 0.5 kg floor beats 3%
    [10, 9.4, false],
  ])("expected %s, actual %s → ok=%s", (expected, actual, ok) => {
    expect(withinTolerance(expected, actual).ok).toBe(ok);
  });

  test("reports a signed difference", () => {
    const r = withinTolerance(120, 112);
    expect(r.diff).toBeCloseTo(-8);
    expect(r.pct).toBeCloseTo(-6.67, 1);
  });
});

test("homeFor sends each role to its workspace", () => {
  expect(homeFor("citizen")).toBe("/me");
  expect(homeFor("staff")).toBe("/staff");
  expect(homeFor("transporter")).toBe("/chain");
  expect(homeFor("recycler")).toBe("/chain");
  expect(homeFor("admin")).toBe("/admin");
  expect(homeFor("repairer")).toBe("/parts");
});

describe("countTags previews how many labels the counter will print", () => {
  const cats = [
    { slug: "phone-tablet", tag_mode: "unit" as const },
    { slug: "cable-charger", tag_mode: "bag" as const },
  ];

  test("unit categories get one tag per piece, bag categories one per row", () => {
    expect(countTags([{ category_slug: "phone-tablet", qty: "3" }, { category_slug: "cable-charger", qty: "5" }], cats)).toBe(4);
  });

  test("ignores rows without a category or a valid quantity", () => {
    expect(countTags([{ category_slug: "", qty: "2" }, { category_slug: "phone-tablet", qty: "" }, { category_slug: "phone-tablet", qty: "-1" }], cats)).toBe(0);
  });
});

describe("itemSubtitle", () => {
  test("does not repeat the category when the description is just the category name", () => {
    expect(itemSubtitle({ description: "มือถือและแท็บเล็ต", category_name: "มือถือและแท็บเล็ต", sibling_count: 1 })).toBe("ส่งคืนแบบรายชิ้น");
  });

  test("shows the category under an AI description and mentions siblings", () => {
    expect(itemSubtitle({ description: "สมาร์ตโฟน", category_name: "มือถือและแท็บเล็ต", sibling_count: 3 }))
      .toBe("มือถือและแท็บเล็ต · 1 ใน 3 ชิ้นที่ส่งพร้อมกัน");
  });
});
