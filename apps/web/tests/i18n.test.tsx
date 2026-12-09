import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, loading: false, logout: vi.fn() }) }));
vi.mock("@/lib/use-hydrated", () => ({ useHydrated: () => true }));

import { th } from "@/lib/i18n/th";
import { en } from "@/lib/i18n/en";
import { createT, LANG_SCRIPT, toLocale } from "@/lib/i18n";
import { I18nProvider } from "@/lib/i18n/client";
import { getI18n } from "@/lib/i18n/server";
import { formatDay } from "@/lib/format";
import { SiteHeader } from "@/components/site-header";
import { LanguageToggle } from "@/components/language-toggle";
import NotFound from "@/app/not-found";

type Leaf = string | readonly string[];
function leaves(node: unknown, path = ""): Map<string, Leaf> {
  const out = new Map<string, Leaf>();
  for (const [k, v] of Object.entries(node as object)) {
    const p = path ? `${path}.${k}` : k;
    if (typeof v === "string" || Array.isArray(v)) out.set(p, v as Leaf);
    else for (const [pp, vv] of leaves(v, p)) out.set(pp, vv);
  }
  return out;
}
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("dictionaries", () => {
  const thai = leaves(th);
  const english = leaves(en);

  test("English has exactly the keys Thai has", () => {
    expect([...english.keys()].sort()).toEqual([...thai.keys()].sort());
  });

  test("each English text has the same shape and placeholders as the Thai one", () => {
    for (const [key, t] of thai) {
      const e = english.get(key)!;
      expect(Array.isArray(e), key).toBe(Array.isArray(t));
      if (Array.isArray(t)) expect((e as readonly string[]).length, key).toBe(t.length);
      else expect(vars(e as string), key).toEqual(vars(t as string));
    }
  });

  test("English is filled in and is not Thai copied over", () => {
    // Empty on purpose: the follow card has no link button (it has the code form instead).
    const mayBeEmpty = (k: string) => k === "help.tasks.follow.action";
    for (const [key, e] of english) {
      const texts = Array.isArray(e) ? e : [e as string];
      for (const text of texts) {
        if (!mayBeEmpty(key)) expect(text.trim(), key).not.toBe("");
        // Thai letters only where English keeps a Thai example (plates, register numbers) or names the language.
        if (/[ก-๙]/.test(text)) expect(["admin.provincePlaceholder", "doc.hints.facility_reg", "lang.group"], key).toContain(key);
      }
    }
  });

  test("t fills placeholders and falls back to Thai for a missing locale", () => {
    expect(createT("th")("radar.days", { n: 7 })).toBe("7 วัน");
    expect(createT("en")("radar.days", { n: 7 })).toBe("7 days");
    expect(toLocale("fr")).toBe("th");
    expect(toLocale("en")).toBe("en");
  });

  test("dates follow the language: Buddhist year in Thai, en-GB in English", () => {
    const iso = "2026-12-05T03:00:00Z";
    expect(formatDay(iso, "th")).toMatch(/2569/);
    expect(formatDay(iso, "en")).toMatch(/2026/);
    expect(formatDay(iso, "en")).toMatch(/Dec/);
  });
});

describe("language switch", () => {
  beforeEach(() => {
    refresh.mockReset();
    document.documentElement.lang = "th";
  });

  test("the header shows ไทย | EN; choosing EN sets the cookie, switches the text and refreshes the page", async () => {
    render(<I18nProvider locale="th"><SiteHeader /></I18nProvider>);
    const group = screen.getByRole("group", { name: /ภาษา/ });
    expect(group.textContent).toMatch(/ไทย\s*\|\s*EN/);
    expect(within(group).getByRole("button", { name: "ภาษาไทย" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("link", { name: "แผนที่เรดาร์" })).toBeTruthy();

    await userEvent.click(within(group).getByRole("button", { name: "English" }));

    expect(document.cookie).toMatch(/(^|; )lang=en/);
    expect(document.documentElement.lang).toBe("en");
    expect(refresh).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Radar map" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Report" }).getAttribute("href")).toBe("/report");
    expect(screen.getByRole("button", { name: "English" }).getAttribute("aria-pressed")).toBe("true");
  });

  test("works from the keyboard and switches back to Thai", async () => {
    render(<I18nProvider locale="en"><LanguageToggle /></I18nProvider>);
    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "ภาษาไทย" }));
    await user.keyboard("{Enter}");
    expect(document.cookie).toMatch(/(^|; )lang=th/);
    expect(screen.getByRole("group", { name: /ภาษา/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "ภาษาไทย" }).getAttribute("aria-pressed")).toBe("true");
  });

  test("the html lang follows the cookie before paint", () => {
    expect(LANG_SCRIPT).toContain("lang=(en|th)");
  });
});

describe("server pages read the lang cookie", () => {
  const jar = (globalThis as { __cookies?: Map<string, string> }).__cookies!;

  test("Thai by default", async () => {
    expect((await getI18n()).locale).toBe("th");
    render(await NotFound());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("ไม่พบหน้านี้");
  });

  test("English with lang=en", async () => {
    jar.set("lang", "en");
    expect((await getI18n()).locale).toBe("en");
    render(await NotFound());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Page not found");
    expect(screen.getByRole("link", { name: /Back to home/ }).getAttribute("href")).toBe("/");
  });
});
