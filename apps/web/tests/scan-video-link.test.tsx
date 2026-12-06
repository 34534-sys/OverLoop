import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

let recorded = false;
vi.mock("@/lib/tutorials", () => ({ tutorialFor: (id: string) => (recorded && id === "scan" ? { id, title: "ตรวจของ", seconds: 64, bytes: 1 } : undefined) }));
vi.mock("@/lib/client-api", () => ({
  api: async (path: string) => path === "/categories"
    ? [{ slug: "phone-tablet", name_th: "มือถือ" }]
    : { version: "1", categories: { "phone-tablet": { shots: [{ id: "screen", label_th: "หน้าจอ", hint_th: "", required: true }], parts: [] } } },
  ApiError: class extends Error {},
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null }) }));

import { ScanFlow } from "@/components/scan-flow";

test("no video link until the scan clip is recorded", async () => {
  recorded = false;
  render(<ScanFlow />);
  await screen.findByLabelText("ประเภทอุปกรณ์");
  expect(screen.queryByRole("link", { name: /ดูวิดีโอสอน/ })).toBeNull();
});

test("links to the scan video on the help page, with its length", async () => {
  recorded = true;
  render(<ScanFlow />);
  const link = await screen.findByRole("link", { name: /ดูวิดีโอสอน \(1 นาที 4 วินาที\)/ });
  expect(link.getAttribute("href")).toBe("/help#scan");
});
