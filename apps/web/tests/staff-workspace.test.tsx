import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

vi.mock("@/components/staff-counter", () => ({ StaffCounter: () => <p>เคาน์เตอร์</p> }));
vi.mock("@/components/staff-parts", () => ({ StaffParts: () => <p>อะไหล่ทั้งหมด</p> }));
vi.mock("@/components/staff-lots", () => ({ StaffLots: () => <p>ล็อตทั้งหมด</p> }));
vi.mock("@/components/appointments-list", () => ({ AppointmentsList: () => <p>นัดทั้งหมด</p> }));

import { StaffWorkspace } from "@/components/staff-workspace";

test("staff tabs are a labelled tablist that works with the keyboard", async () => {
  render(<StaffWorkspace />);
  screen.getByRole("tablist", { name: "งานเจ้าหน้าที่" });
  const first = screen.getByRole("tab", { name: /รับของ/ });
  expect(first.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel").textContent).toBe("เคาน์เตอร์");
  first.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: /อะไหล่/ }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel").textContent).toBe("อะไหล่ทั้งหมด");
});
