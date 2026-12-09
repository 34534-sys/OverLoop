import { describe, expect, test } from "vitest";
import { safeNextPath } from "@/lib/roles";

describe("safeNextPath only allows same-site paths after login", () => {
  test.each([
    ["/report", "/report"],
    ["/report/RP-ABC234?x=1", "/report/RP-ABC234?x=1"],
    ["//evil.example", null],
    ["/\\evil.example", null],
    ["https://evil.example/report", null],
    ["javascript:alert(1)", null],
    [null, null],
  ])("%s → %s", (input, out) => {
    expect(safeNextPath(input)).toBe(out);
  });
});
