import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { RubricPart } from "@/lib/integrity";

const api = vi.fn();
vi.mock("@/lib/client-api", () => ({ api: (...a: unknown[]) => api(...a), ApiError: class extends Error {} }));

import { PartChecklist } from "@/components/part-checklist";
import { intakeBody } from "@/lib/lots";

const parts: RubricPart[] = [
  { id: "screen", label_th: "หน้าจอ", weight: 30, salvageable: true },
  { id: "camera", label_th: "กล้อง", weight: 10, salvageable: true },
];

beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue({ integrity_score: 70, grade: "C", route: "repair", condition: "repairable", completeness: 1,
    needs_more_shots: [], explanation: [], salvageable_parts: ["camera"], hazards: [] });
});

test("changing a part re-scores on the server and shows the new route", async () => {
  const onChange = vi.fn();
  render(<PartChecklist category="phone-tablet" parts={parts} shots={["screen", "back"]}
    initial={[{ part: "screen", state: "ok", severity: 0 }, { part: "camera", state: "ok", severity: 0 }]} onChange={onChange} />);
  await userEvent.selectOptions(screen.getByLabelText("หน้าจอ"), "damaged-3");
  expect(api).toHaveBeenCalledWith("/assess/score", expect.objectContaining({ method: "POST" }));
  const sent = JSON.parse((api.mock.calls.at(-1)![1] as { body: string }).body);
  expect(sent).toEqual({ category: "phone-tablet", shots: ["screen", "back"], hazards: [],
    observations: [{ part: "screen", state: "damaged", severity: 3 }, { part: "camera", state: "ok", severity: 0 }] });
  expect(await screen.findByText("ซ่อมได้")).toBeTruthy();
  expect(onChange).toHaveBeenLastCalledWith(sent.observations, expect.objectContaining({ condition: "repairable" }));
});

test("manual mode starts every part as ok and scores immediately", async () => {
  render(<PartChecklist category="phone-tablet" parts={parts} shots={[]} onChange={() => {}} />);
  expect((screen.getByLabelText("กล้อง") as HTMLSelectElement).value).toBe("ok-0");
  expect(api).toHaveBeenCalledTimes(1);
});

test("confirmed observations travel with the intake item", () => {
  const body = intakeBody("EC-1", [{ category_slug: "phone-tablet", condition: "repairable", weight_kg: "0.2", qty: "1",
    observations: [{ part: "screen", state: "damaged", severity: 3 }], shots: ["screen", "back"] }], "k");
  expect(body.items[0]).toMatchObject({ observations: [{ part: "screen", state: "damaged", severity: 3 }], shots: ["screen", "back"] });
});

test("needs_check parts come first, are highlighted, and must be confirmed by staff", async () => {
  const onPending = vi.fn();
  render(<PartChecklist category="phone-tablet" parts={parts} shots={["screen"]} needsCheck={["camera"]}
    initial={[{ part: "screen", state: "ok", severity: 0 }, { part: "camera", state: "unseen", severity: 0 }]}
    onChange={() => {}} onPendingChange={onPending} />);
  const selects = screen.getAllByRole("combobox");
  expect(selects.map((s) => s.getAttribute("aria-label"))).toEqual(["กล้อง", "หน้าจอ"]);
  const row = screen.getByLabelText("กล้อง").closest("[data-needs-check]")!;
  expect(row.textContent).toContain("AI ไม่แน่ใจ");
  expect(onPending).toHaveBeenLastCalledWith(1);

  await userEvent.click(screen.getByRole("button", { name: "ยืนยันกล้อง" }));
  expect(onPending).toHaveBeenLastCalledWith(0);
  expect(screen.queryByRole("button", { name: "ยืนยันกล้อง" })).toBeNull();
});

test("choosing a state for a needs_check part also confirms it", async () => {
  const onPending = vi.fn();
  render(<PartChecklist category="phone-tablet" parts={parts} shots={[]} needsCheck={["camera"]} onChange={() => {}} onPendingChange={onPending} />);
  await userEvent.selectOptions(screen.getByLabelText("กล้อง"), "damaged-2");
  expect(onPending).toHaveBeenLastCalledWith(0);
});
