import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { Tabs } from "@/components/tabs";

test("shows the first panel and switches on click, with tab semantics", async () => {
  render(<Tabs label="รายละเอียดล็อต" tabs={[
    { id: "history", label: "ประวัติการสแกน", content: <p>ไทม์ไลน์</p> },
    { id: "weights", label: "ตรวจสอบน้ำหนัก", content: <p>กราฟน้ำหนัก</p> },
  ]} />);
  expect(screen.getByRole("tablist", { name: "รายละเอียดล็อต" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "ประวัติการสแกน" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("ไทม์ไลน์")).toBeTruthy();
  expect(screen.queryByText("กราฟน้ำหนัก")).toBeNull();

  await userEvent.click(screen.getByRole("tab", { name: "ตรวจสอบน้ำหนัก" }));
  expect(screen.getByRole("tabpanel").textContent).toBe("กราฟน้ำหนัก");
  expect(screen.getByRole("tab", { name: "ตรวจสอบน้ำหนัก" }).getAttribute("aria-selected")).toBe("true");
});

test("arrow keys, Home and End move between tabs; only the selected tab is in the tab order", async () => {
  render(<Tabs label="งาน" tabs={[
    { id: "a", label: "รับของ", content: <p>A</p> },
    { id: "b", label: "อะไหล่", content: <p>B</p> },
    { id: "c", label: "นัดหมาย", content: <p>C</p> },
  ]} />);
  const [a, b, c] = screen.getAllByRole("tab");
  expect([a, b, c].map((t) => t.tabIndex)).toEqual([0, -1, -1]);
  expect(a.getAttribute("aria-controls")).toBe(screen.getByRole("tabpanel").id);
  a.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(b);
  expect(b.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel").textContent).toBe("B");
  await userEvent.keyboard("{End}");
  expect(document.activeElement).toBe(c);
  await userEvent.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(a);
  await userEvent.keyboard("{ArrowLeft}");
  expect(document.activeElement).toBe(c);
  await userEvent.keyboard("{Home}");
  expect(document.activeElement).toBe(a);
  expect([a, b, c].map((t) => t.tabIndex)).toEqual([0, -1, -1]);
});
