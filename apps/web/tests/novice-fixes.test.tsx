import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

const api = vi.fn();
vi.mock("@/lib/client-api", () => ({ api: (...a: unknown[]) => api(...a), ApiError: class extends Error {} }));

import { ChatAssistant } from "@/components/chat-assistant";
import NotFound from "@/app/not-found";

beforeEach(() => api.mockReset());

test("a wrong code or link lands on a Thai page with a way back, not an English 404", async () => {
  render(await NotFound());
  expect(screen.getByRole("heading", { name: /ไม่พบ/ })).toBeTruthy();
  const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
  expect(hrefs).toEqual(expect.arrayContaining(["/", "/report", "/help"]));
  expect(hrefs).not.toContain("/tracking");
  expect(document.body.textContent).not.toMatch(/could not be found/i);
});

test("an answer from the guide does not tell a novice that something is broken", async () => {
  api.mockResolvedValue({ answer: "แจ้งได้ที่ /report", source: "guide" });
  render(<ChatAssistant />);
  await userEvent.click(screen.getByRole("button", { name: "เห็นคนเผาขยะ ควรแจ้งอย่างไร" }));
  expect(await screen.findByText(/คำตอบจากคู่มือ Over-Loop/)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/ไม่พร้อม/);
});

test("an AI answer names the model that wrote it", async () => {
  api.mockResolvedValue({ answer: "ออกห่างและอยู่เหนือลม", source: "ai", provider: "pathumma" });
  render(<ChatAssistant />);
  await userEvent.click(screen.getByRole("button", { name: "เห็นคนเผาขยะ ควรแจ้งอย่างไร" }));
  expect(await screen.findByText(/ตอบโดย AI Pathumma/)).toBeTruthy();
});

test("the privacy note matches where questions really go", () => {
  render(<ChatAssistant />);
  expect(document.body.textContent).toMatch(/Pathumma/);
  expect(document.body.textContent).toMatch(/Gemini/);
});
