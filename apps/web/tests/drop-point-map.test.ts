import { expect, test } from "vitest";
import { pinHtml, PIN_SIZE } from "@/lib/pin";

test("map pins are at least 44px and carry the drop point's name", () => {
  expect(PIN_SIZE).toBeGreaterThanOrEqual(44);
  const html = pinHtml("#0f6e56", "จุดรับ <จตุจักร>", false);
  expect(html).toContain('aria-label="จุดรับ &lt;จตุจักร&gt;"');
  expect(html).toContain(`width="${PIN_SIZE}"`);
});
