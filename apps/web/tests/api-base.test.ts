import { expect, test } from "vitest";
import { apiBase } from "@/lib/api-base";

test("unset falls back to the local dev API", () => {
  expect(apiBase(undefined)).toBe("http://localhost:8080");
});

test("an empty value means same origin (single-container deploy behind Next rewrites)", () => {
  expect(apiBase("")).toBe("");
});

test("an explicit URL is used without a trailing slash", () => {
  expect(apiBase("https://api.example.org/")).toBe("https://api.example.org");
});
