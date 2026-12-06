import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { StatusBadge, StatusStepper, StreamBadge } from "@/components/lot-ui";
import { CategoryIcon } from "@/components/icons";

describe("StatusStepper", () => {
  test("marks the current step for assistive tech and completes the earlier ones", () => {
    render(<StatusStepper status="in_transit" />);
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps).toHaveLength(5);
    const current = steps.filter((s) => s.getAttribute("aria-current") === "step");
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain("กำลังขนส่ง");
    expect(steps.map((s) => s.dataset.state)).toEqual(["done", "done", "current", "todo", "todo"]);
  });

  test("a completed lot has every step done and the last one current", () => {
    render(<StatusStepper status="completed" />);
    const steps = screen.getAllByRole("listitem");
    expect(steps.map((s) => s.dataset.state)).toEqual(["done", "done", "done", "done", "current"]);
  });
});

test("StatusBadge shows the Thai status label", () => {
  render(<StatusBadge status="received" />);
  expect(screen.getByText("ถึงโรงงานแล้ว")).toBeTruthy();
});

test("StreamBadge flags hazardous lots in the danger style", () => {
  const { container } = render(<StreamBadge stream="hazardous" />);
  expect(container.textContent).toContain("สายอันตราย");
  expect(container.firstElementChild?.className).toContain("badge-danger");
});

test("CategoryIcon falls back to a generic icon for unknown categories", () => {
  const { container } = render(<><CategoryIcon slug="phone-tablet" /><CategoryIcon slug="new-category" /></>);
  const svgs = container.querySelectorAll("svg");
  expect(svgs).toHaveLength(2);
  expect(svgs[0].getAttribute("class")).not.toBe(svgs[1].getAttribute("class"));
});
