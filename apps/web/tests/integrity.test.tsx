import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { canAssess, missingRequired, type CaptureShot, type IntegrityResultData } from "@/lib/integrity";
import { IntegrityResult } from "@/components/integrity-result";

const shots: CaptureShot[] = [
  { id: "screen", label_th: "หน้าจอ", hint_th: "", required: true },
  { id: "back", label_th: "ด้านหลัง", hint_th: "", required: true },
  { id: "edges", label_th: "ขอบและพอร์ต", hint_th: "", required: false },
];

describe("canAssess", () => {
  test("needs every required shot and at most four photos", () => {
    expect(canAssess([], shots)).toBe(false);
    expect(canAssess(["screen"], shots)).toBe(false);
    expect(canAssess(["screen", "back"], shots)).toBe(true);
    expect(canAssess(["screen", "back", "edges", "x", "y"], shots)).toBe(false);
    expect(missingRequired(["back"], shots)).toEqual(["screen"]);
  });
});

const result: IntegrityResultData = {
  integrity_score: 72, grade: "C", route: "repair", completeness: 0.55,
  needs_more_shots: ["edges"], salvageable_parts: ["camera"], hazards: [],
  explanation: [
    { part: "screen", text: "หน้าจอเสียหายปานกลาง", points: -20 },
    { part: "battery", text: "มองไม่เห็นแบตเตอรี่ในรูป (ไม่หักคะแนน)", points: 0 },
    { part: "body", text: "ตัวเครื่องเสียหายเล็กน้อย", points: -3 },
  ],
};
const parts = { camera: "กล้อง", screen: "หน้าจอ", battery: "แบตเตอรี่", body: "ตัวเครื่อง" };

describe("IntegrityResult", () => {
  test("shows the score, grade and route", () => {
    render(<IntegrityResult result={result} partLabels={parts} shotLabels={{ edges: "ขอบและพอร์ต" }} />);
    expect(screen.getByRole("img", { name: /คะแนนความสมบูรณ์ 72 จาก 100 เกรด C/ })).toBeTruthy();
    expect(screen.getByText("ซ่อมได้")).toBeTruthy();
  });

  test("lists deductions biggest first and unseen parts last", () => {
    render(<IntegrityResult result={result} partLabels={parts} shotLabels={{}} />);
    const items = within(screen.getByRole("list", { name: "ทำไมได้คะแนนนี้" })).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining("หน้าจอเสียหายปานกลาง"),
      expect.stringContaining("ตัวเครื่องเสียหายเล็กน้อย"),
      expect.stringContaining("มองไม่เห็นแบตเตอรี่"),
    ]);
  });

  test("names salvageable parts and offers to retake missing shots", async () => {
    const onRetake = vi.fn();
    render(<IntegrityResult result={result} partLabels={parts} shotLabels={{ edges: "ขอบและพอร์ต" }} onRetake={onRetake} />);
    expect(screen.getByText("กล้อง")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /ถ่ายเพิ่ม: ขอบและพอร์ต/ }));
    expect(onRetake).toHaveBeenCalledWith("edges");
  });

  test("a hazard is shown as an alert", () => {
    render(<IntegrityResult result={{ ...result, route: "hazardous", hazards: ["แบตบวม"] }} partLabels={parts} shotLabels={{}} />);
    expect(screen.getByRole("alert").textContent).toContain("แบตบวม");
  });
});

describe("result layout for first-time users", () => {
  test("opens with a ทำอะไรต่อ card and one primary button; numbers are folded under รายละเอียด", () => {
    const { container } = render(<IntegrityResult result={result} partLabels={parts} shotLabels={{}} category="phone-tablet" />);
    const next = screen.getByRole("region", { name: "ทำอะไรต่อ" });
    // Style C adds a secondary "นัดส่งล่วงหน้า"; there is still exactly one primary button.
    const links = within(next).getAllByRole("link").filter((a) => a.className.includes("btn-primary"));
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/drop-points?category=phone-tablet");
    expect(next.textContent).toMatch(/ร้านซ่อม/);

    const details = container.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(within(details).getByText("รายละเอียด")).toBeTruthy();
    expect(details.contains(container.querySelector('svg[role="img"]'))).toBe(true);
    expect(details.textContent).toContain("ความครบถ้วน");
    expect(next.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("parts the AI is unsure about say staff will check again", () => {
    render(<IntegrityResult result={{ ...result, observations: [
      { part: "battery", state: "damaged", severity: 0.5, confidence: 0.4 },
      { part: "screen", state: "damaged", severity: 0.5, confidence: 0.95 },
    ] }} partLabels={parts} shotLabels={{}} />);
    const unsure = screen.getByRole("region", { name: "ทำอะไรต่อ" });
    expect(unsure.textContent).toContain("แบตเตอรี่");
    expect(unsure.textContent).toContain("เจ้าหน้าที่จะตรวจซ้ำ");
    expect(unsure.textContent).not.toMatch(/หน้าจอ.*เจ้าหน้าที่จะตรวจซ้ำ/);
  });
});

test("parts the AI flagged for a second look (needs_check) are named in Thai with เจ้าหน้าที่จะตรวจซ้ำ", () => {
  render(<IntegrityResult result={{ ...result, needs_check: ["battery", "camera"] }} partLabels={parts} shotLabels={{}} />);
  const next = screen.getByRole("region", { name: "ทำอะไรต่อ" });
  expect(next.textContent).toContain("แบตเตอรี่, กล้อง");
  expect(next.textContent).toContain("เจ้าหน้าที่จะตรวจซ้ำ");
});

describe("IntegrityResult style C", () => {
  const parts = { screen: "หน้าจอ", battery: "แบตเตอรี่", camera: "กล้อง", body: "ตัวเครื่อง" };

  test("devices that store data get the yellow 'ก่อนส่ง' wipe note; others don't", () => {
    const { unmount } = render(<IntegrityResult result={result} partLabels={parts} shotLabels={{}} category="phone-tablet" />);
    const note = screen.getByRole("note", { name: "ก่อนส่ง" });
    expect(note.textContent).toMatch(/ล้างข้อมูล|รีเซ็ต/);
    expect(within(note).getByRole("link").getAttribute("href")).toBe("/guide/phone-tablet");
    unmount();
    render(<IntegrityResult result={result} partLabels={parts} shotLabels={{}} category="battery" />);
    expect(screen.queryByRole("note", { name: "ก่อนส่ง" })).toBeNull();
  });

  test("next step card: navy outline, the route as the headline, find and book buttons", () => {
    render(<IntegrityResult result={result} partLabels={parts} shotLabels={{}} category="phone-tablet" />);
    const card = screen.getByRole("region", { name: "ทำอะไรต่อ" });
    expect(card.className).toMatch(/border-brand-strong/);
    expect(within(card).getByRole("link", { name: /หาจุดรับใกล้ฉัน/ })).toBeTruthy();
    expect(within(card).getByRole("link", { name: /นัดส่งล่วงหน้า/ }).getAttribute("href")).toBe("/drop-points?category=phone-tablet");
  });
});
