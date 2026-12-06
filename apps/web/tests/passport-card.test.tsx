import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { PassportCard } from "@/components/passport-card";

afterEach(() => vi.restoreAllMocks());

test("shows the code, subtitle and a QR for the public URL", () => {
  render(<PassportCard kind="Waste Tag" code="WT-X2NXSJ" subtitle="แบตเตอรี่ 6 ชิ้น" url="https://eco.example/t/WT-X2NXSJ" />);
  expect(screen.getAllByText("WT-X2NXSJ").length).toBeGreaterThan(0);
  expect(screen.getByText("แบตเตอรี่ 6 ชิ้น")).toBeTruthy();
  expect(screen.getByLabelText("QR https://eco.example/t/WT-X2NXSJ")).toBeTruthy();
});

test("copy code puts the code on the clipboard and confirms", async () => {
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  render(<PassportCard kind="Item tag" code="IT-89E7-YM34" url="https://eco.example/i/IT-89E7YM34" />);
  await user.click(screen.getByRole("button", { name: /คัดลอกรหัส/ }));
  expect(writeText).toHaveBeenCalledWith("IT-89E7-YM34");
  expect(await screen.findByText("คัดลอกแล้ว")).toBeTruthy();
});

test("download QR saves an SVG file named after the code", async () => {
  const user = userEvent.setup();
  const createObjectURL = vi.fn(() => "blob:qr");
  const revokeObjectURL = vi.fn();
  Object.assign(URL, { createObjectURL, revokeObjectURL });
  const clicks: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push(this.download);
  });
  render(<PassportCard kind="Waste Tag" code="WT-X2NXSJ" url="https://eco.example/t/WT-X2NXSJ" />);
  await user.click(screen.getByRole("button", { name: /ดาวน์โหลด QR/ }));
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  expect(clicks).toEqual(["WT-X2NXSJ.svg"]);
});
