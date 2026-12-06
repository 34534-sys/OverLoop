import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TextLabel } from "@/components/desk/text-label";

describe("reviewed narrative label", () => {
  it("requires a category and explicit personal-data review before saving", () => {
    render(<TextLabel code="RP-123" story="มีควันดำในช่วงกลางคืน" />);
    const save = screen.getByRole("button", { name: "บันทึกข้อความสำหรับฝึก" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "ชนิดเหตุจากข้อความ" }), { target: { value: "burning" } });
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(save.disabled).toBe(false);
    expect((screen.getByRole("textbox", { name: "ข้อความสำหรับฝึก AI" }) as HTMLTextAreaElement).value).toBe("มีควันดำในช่วงกลางคืน");
  });
});
