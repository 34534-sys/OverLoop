import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/client-api", () => ({
  api: async (path: string) => path === "/categories"
    ? [{ slug: "phone-tablet", name_th: "มือถือ" }]
    : { version: "1", categories: { "phone-tablet": { shots: [{ id: "screen", label_th: "หน้าจอ", hint_th: "", required: true }], parts: [] } } },
  ApiError: class extends Error {},
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null }) }));

import { ScanFlow } from "@/components/scan-flow";

test("how-to steps, privacy note and prep links come before the camera", async () => {
  render(<ScanFlow />);
  const select = await screen.findByLabelText("ประเภทอุปกรณ์");
  const howTo = screen.getByRole("heading", { name: /ทำอย่างไร/ });
  const privacy = screen.getByText(/ไม่เก็บรูป/);
  for (const el of [howTo, privacy]) expect(el.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole("link", { name: /ล้างข้อมูลมือถือ/ }).getAttribute("href")).toBe("/guide/phone-tablet");
  expect(screen.getByRole("link", { name: /แยกแบต/ }).getAttribute("href")).toBe("/guide/battery");
});
