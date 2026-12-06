import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

const sendEmailCode = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/supabase", () => ({ AUTH_MODE: "supabase" }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, sendEmailCode, verifyEmailCode: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

import { LoginForm } from "@/components/login-form";

test("after the email is sent, the code box is large, numeric and fills from the SMS/email keyboard", async () => {
  render(<LoginForm />);
  await userEvent.type(screen.getByLabelText("อีเมล"), "a@b.co");
  await userEvent.click(screen.getByRole("button", { name: /ส่งรหัส/ }));
  expect(sendEmailCode).toHaveBeenCalledWith("a@b.co");

  const otp = screen.getByLabelText(/รหัส 6 หลัก/) as HTMLInputElement;
  expect(otp.getAttribute("inputmode")).toBe("numeric");
  expect(otp.getAttribute("autocomplete")).toBe("one-time-code");
  expect(otp.maxLength).toBe(6);
  expect(otp.className).toMatch(/text-4xl/);
  expect(otp.className).toMatch(/min-h-16/);
});

test("the heading says sign-in also creates a free account and explains the emailed code", () => {
  render(<LoginForm />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("เข้าสู่ระบบ หรือ สมัครสมาชิกฟรี");
  expect(screen.getByText(/ส่งรหัส 6 หลักไปที่อีเมล/)).toBeTruthy();
});
