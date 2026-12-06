import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { TrackingForm } from "@/components/tracking-form";

beforeEach(() => push.mockReset());

async function submit(text: string) {
  render(<TrackingForm />);
  if (text) await userEvent.type(screen.getByRole("textbox"), text);
  await userEvent.click(screen.getByRole("button", { name: /ติดตาม/ }));
}

test("an item code opens the item page", async () => {
  await submit("it-89e7-ym34");
  expect(push).toHaveBeenCalledWith("/i/IT-89E7YM34");
});

test("a lot code opens the lot page", async () => {
  await submit("x2nxsj");
  expect(push).toHaveBeenCalledWith("/t/WT-X2NXSJ");
});

test("an empty box goes nowhere", async () => {
  await submit("");
  expect(push).not.toHaveBeenCalled();
});
