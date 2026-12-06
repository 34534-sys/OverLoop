import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const signInWithOAuth = vi.fn();
vi.mock("@/lib/supabase", () => ({
  AUTH_MODE: "supabase",
  supabase: () => Promise.resolve({ auth: { signInWithOAuth: (...a: unknown[]) => signInWithOAuth(...a) } }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, sendEmailCode: vi.fn(), verifyEmailCode: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

import { LoginForm } from "@/components/login-form";

beforeEach(() => signInWithOAuth.mockReset());
afterEach(() => vi.unstubAllEnvs());

test("no LINE button until LINE is set up", () => {
  vi.stubEnv("NEXT_PUBLIC_LINE_LOGIN", "0");
  render(<LoginForm />);
  expect(screen.queryByRole("button", { name: /LINE/ })).toBeNull();
});

test("LINE comes first, says what it uses, and starts the Supabase LINE sign-in", async () => {
  vi.stubEnv("NEXT_PUBLIC_LINE_LOGIN", "1");
  signInWithOAuth.mockResolvedValue({ error: null });
  render(<LoginForm />);
  const line = screen.getByRole("button", { name: "เข้าสู่ระบบด้วย LINE" });
  const email = screen.getByLabelText(/อีเมล/);
  expect(line.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // LINE above email
  expect(screen.getByText(/ไม่เห็นแชตหรือรายชื่อเพื่อน/)).toBeTruthy();
  expect(screen.getByText("หรือใช้อีเมล")).toBeTruthy();
  await userEvent.click(line);
  expect(signInWithOAuth).toHaveBeenCalledWith({ provider: "custom:line", options: { redirectTo: `${window.location.origin}/login` } });
});

test("a failed LINE sign-in explains in Thai and offers email", async () => {
  vi.stubEnv("NEXT_PUBLIC_LINE_LOGIN", "1");
  signInWithOAuth.mockResolvedValue({ error: { message: "provider not enabled" } });
  render(<LoginForm />);
  await userEvent.click(screen.getByRole("button", { name: "เข้าสู่ระบบด้วย LINE" }));
  expect((await screen.findByRole("alert")).textContent).toBe("เข้าสู่ระบบด้วย LINE ไม่สำเร็จ ลองใหม่ หรือใช้อีเมลแทน");
});
