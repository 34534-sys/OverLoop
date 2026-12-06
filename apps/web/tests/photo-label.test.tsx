import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

const api = vi.fn();
vi.mock("@/lib/client-api", () => ({ api: (...a: unknown[]) => api(...a) }));

import { PhotoLabel } from "@/components/desk/photo-label";

test("labels what is visible; 'nothing' and 'unclear' stand alone", async () => {
  api.mockResolvedValueOnce({});
  render(<PhotoLabel code="RP-AAAA-BB" />);
  const save = screen.getByRole("button", { name: "บันทึกป้ายกำกับ" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "ควัน" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "ไฟ" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "ดูไม่ออก" }));
  expect((screen.getByRole("checkbox", { name: "ควัน" }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole("checkbox", { name: "ควัน" }));
  expect((screen.getByRole("checkbox", { name: "ดูไม่ออก" }) as HTMLInputElement).checked).toBe(false);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "blurry" } });
  fireEvent.click(save);
  await screen.findByText("บันทึกแล้ว");
  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(api.mock.calls[0][0]).toBe("/radar/reports/RP-AAAA-BB/annotation");
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ visible: ["smoke"], quality: "blurry" });
  expect(screen.getByText(/สำหรับฝึก AI/)).toBeTruthy();
});
