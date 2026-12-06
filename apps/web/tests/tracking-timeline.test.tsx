import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { AuditorDetails, PlainTimeline, plainStep } from "@/components/lot-ui";

describe("plain timeline รับแล้ว → คัดแยก → ส่งรีไซเคิล/ซ่อม", () => {
  test("maps lot statuses onto three plain steps", () => {
    expect(["open", "sealed", "in_transit", "received", "completed"].map((s) => plainStep(s as never))).toEqual([0, 1, 2, 2, 2]);
  });

  test("a lot at the drop point is on step 1", () => {
    render(<PlainTimeline status="open" />);
    const steps = within(screen.getByRole("list", { name: "ของไปถึงไหนแล้ว" })).getAllByRole("listitem");
    expect(steps.map((s) => s.querySelector("[data-label]")?.textContent)).toEqual(["รับแล้ว", "คัดแยก", "ส่งรีไซเคิล"]);
    expect(steps[0].getAttribute("aria-current")).toBe("step");
    expect(steps.map((s) => s.dataset.state)).toEqual(["current", "todo", "todo"]);
  });

  test("a lot on the truck is on the last step; repair items say ส่งซ่อม", () => {
    render(<PlainTimeline status="in_transit" last="ส่งซ่อม" />);
    const steps = screen.getAllByRole("listitem");
    expect(steps.map((s) => s.dataset.state)).toEqual(["done", "done", "current"]);
    expect(steps[2].textContent).toContain("ส่งซ่อม");
  });
});

test("auditor data (hashes, weights) is folded under สำหรับผู้ตรวจสอบ", () => {
  const { container } = render(<AuditorDetails><p>#a1b2c3d4e5f6</p></AuditorDetails>);
  const details = container.querySelector("details")!;
  expect(details.open).toBe(false);
  expect(details.querySelector("summary")!.textContent).toContain("สำหรับผู้ตรวจสอบ");
  expect(details.textContent).toContain("#a1b2c3d4e5f6");
});

test("style C states: done = green check, current = blue ring, next = grey ring", () => {
  render(<PlainTimeline status="sealed" />);
  const marks = screen.getAllByRole("listitem").map((li) => li.querySelector("[data-mark]")!.className);
  expect(marks[0]).toMatch(/bg-success/);
  expect(marks[1]).toMatch(/border-brand/);
  expect(marks[1]).not.toMatch(/bg-success/);
  expect(marks[2]).toMatch(/border-line/);
});
