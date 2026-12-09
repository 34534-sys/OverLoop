import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Overview, OverviewWeek } from "@/lib/types";

const api = vi.fn();
vi.mock("@/lib/client-api", () => ({ api: (...a: unknown[]) => api(...a), getToken: async () => "tok" }));
let pathname = "/desk/overview";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, logout: () => {} }) }));

import { ProvinceOverview, bySource, duration } from "@/components/desk/overview";
import { DownloadCsv } from "@/components/desk/download-csv";
import { CasesList } from "@/components/desk/cases-list";
import { WorkspaceNav } from "@/components/workspace-shell";
import { tTh } from "@/lib/i18n";

const weeks: OverviewWeek[] = Array.from({ length: 12 }, (_, i) => ({
  start: `2026-${String(9 + Math.floor(i / 4)).padStart(2, "0")}-${String(1 + (i % 4) * 7).padStart(2, "0")}`,
  signals: (i === 11 ? { hotspot: 3, report: 1, doc_mismatch: 1 } : { hotspot: 1 }) as Record<string, number>,
  cases_opened: i === 11 ? 2 : 0,
}));

const overview: Overview = {
  province: "ฉะเชิงเทรา", generated_at: "2026-12-09T03:00:00Z",
  signals_7d: { hotspot: 3, report: 1 }, signals_30d: { hotspot: 6, report: 2, air_anomaly: 1, document: 1 },
  open_cases: { open: 2, inspecting: 1 }, closed_30d: 4, found_30d: 1, not_found_30d: 3, found_rate_pct: 25,
  median_hours_to_case: 72, median_hours_to_visit: 20, weeks,
  todo: {
    new_reports_count: 2, new_reports: [{ code: "RP-AAA", kind: "burning", district: "พนมสารคาม", created_at: "2026-12-09T01:00:00Z" }],
    waiting_cases: [{ code: "CSWAIT1", target_key: "c:1,2", province: "ฉะเชิงเทรา", created_at: "2026-11-20T00:00:00Z", days: 19 }],
    high_targets: [{ key: "c:13.720,101.230", province: "ฉะเชิงเทรา", lat: 13.72, lng: 101.23, score: 82, signal_count: 5, last_signal_at: "2026-12-05T20:00:00Z", reasons: [] }],
  },
};

beforeEach(() => { api.mockReset(); pathname = "/desk/overview"; });
afterEach(() => { vi.unstubAllGlobals(); });

test("helpers fold unknown sources into other and word durations plainly", () => {
  expect(bySource({ hotspot: 2, doc_mismatch: 1, document: 3 })).toEqual({ hotspot: 2, air_anomaly: 0, report: 0, satellite_change: 0, other: 4 });
  expect(duration(20, tTh)).toBe("20 ชม.");
  expect(duration(72, tTh)).toBe("3 วัน");
  expect(duration(null, tTh)).toBe("ยังไม่มีข้อมูล");
});

test("the overview shows the province's numbers, trend and to-do list", async () => {
  api.mockResolvedValueOnce(overview);
  render(<ProvinceOverview />);
  await screen.findByText("ต้องทำวันนี้");
  expect(api).toHaveBeenCalledWith("/radar/overview");
  const kpi = (label: string) => screen.getByText(label).parentElement?.textContent ?? "";
  expect(kpi("สัญญาณ 7 วัน")).toMatch(/4/);
  expect(kpi("สัญญาณ 30 วัน")).toMatch(/10/);
  expect(kpi("เคสที่ยังไม่จบ")).toMatch(/3.*รอลงตรวจ 2 · กำลังลงตรวจ 1/);
  expect(kpi("ตรวจแล้วพบเหตุจริง")).toMatch(/25%.*พบ 1 · ไม่พบ 3/);
  expect(kpi("จากสัญญาณแรกถึงเปิดเคส")).toMatch(/3 วัน/);
  expect(kpi("จากเปิดเคสถึงลงพื้นที่")).toMatch(/20 ชม\./);
  // Charts have a text alternative and a table view.
  expect(screen.getByRole("img", { name: /สัญญาณต่อสัปดาห์ 12 สัปดาห์ รวม 16 สัญญาณ สัปดาห์ล่าสุด 5/ })).toBeTruthy();
  expect(screen.getByRole("img", { name: /เคสที่เปิดต่อสัปดาห์ .*รวม 2 เคส/ })).toBeTruthy();
  expect(screen.getAllByRole("row").length).toBeGreaterThan(12);
  // To-do links go where the work is.
  expect(screen.getByText("เรื่องจากประชาชนที่ยังไม่ได้เปิดดู (2)")).toBeTruthy();
  expect(screen.getByRole("link", { name: "เปิดดูเรื่องจากประชาชน" }).getAttribute("href")).toBe("/desk/reports");
  expect(screen.getByRole("link", { name: /CSWAIT1/ }).getAttribute("href")).toBe("/desk/cases/CSWAIT1");
  expect(screen.getByRole("link", { name: /คะแนน 82/ }).getAttribute("href")).toBe("/desk/target?key=c%3A13.720%2C101.230");
  // Officers get no province picker, and the wording stays non-accusatory.
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.getByText(/ไม่ได้บอกว่าโรงงานหรือใครทำผิด/)).toBeTruthy();
});

test("with no results yet the found rate says so instead of 0%", async () => {
  api.mockResolvedValueOnce({ ...overview, found_rate_pct: null, found_30d: 0, not_found_30d: 0, median_hours_to_visit: null,
    todo: { new_reports_count: 0, new_reports: [], waiting_cases: [], high_targets: [] } });
  render(<ProvinceOverview />);
  await screen.findByText("ต้องทำวันนี้");
  expect(screen.getByText("ตรวจแล้วพบเหตุจริง").parentElement?.textContent).toMatch(/ยังไม่มีผลตรวจ/);
  expect(screen.getByText("ไม่มีเคสที่รอนานเกิน 7 วัน")).toBeTruthy();
  expect(screen.getByText("ไม่มีจุดคะแนนสูงที่ยังไม่มีเคส")).toBeTruthy();
});

test("admins pick a province and the overview reloads for it", async () => {
  api.mockResolvedValueOnce({ ...overview, province: "", provinces: ["ฉะเชิงเทรา", "ระยอง"] }).mockResolvedValueOnce({ ...overview, province: "ระยอง" });
  render(<ProvinceOverview isAdmin />);
  const select = await screen.findByRole("combobox", { name: /จังหวัด/ });
  expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["ทุกจังหวัด", "ฉะเชิงเทรา", "ระยอง"]);
  fireEvent.change(select, { target: { value: "ระยอง" } });
  await waitFor(() => expect(api).toHaveBeenLastCalledWith(`/radar/overview?province=${encodeURIComponent("ระยอง")}`));
});

test("the CSV button downloads with the officer's token", async () => {
  const fetchMock = vi.fn(async () => new Response("﻿a,b\n", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const createObjectURL = vi.fn(() => "blob:x");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(<DownloadCsv path="/radar/cases.csv" filename="cases.csv" />);
  fireEvent.click(screen.getByRole("button", { name: "ดาวน์โหลด CSV" }));
  await waitFor(() => expect(click).toHaveBeenCalled());
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toMatch(/\/api\/v1\/radar\/cases\.csv$/);
  expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  click.mockRestore();
});

test("a failed download is said out loud", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
  render(<DownloadCsv path="/radar/reports.csv" filename="r.csv" />);
  fireEvent.click(screen.getByRole("button", { name: "ดาวน์โหลด CSV" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/ดาวน์โหลดไม่สำเร็จ/);
});

test("the officer menu starts with the overview and shows new-item badges", async () => {
  api.mockImplementation(async (path: string) => (path === "/radar/seen" ? { reports: 3, cases: 0 } : {}));
  render(<WorkspaceNav role="officer" />);
  const links = screen.getAllByRole("link");
  expect(links[0].getAttribute("href")).toBe("/desk/overview");
  expect(links[0].getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: /^เรดาร์$/ }).getAttribute("aria-current")).toBeNull();
  expect(await screen.findByRole("link", { name: /เรื่องจากประชาชน ใหม่ 3/ })).toBeTruthy();
  expect(screen.getByRole("link", { name: /^เคสตรวจ$/ })).toBeTruthy(); // no badge at 0
});

test("opening the cases list marks it seen and the badge drops at once", async () => {
  let cases = 2;
  api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/radar/seen" && init?.method === "POST") { cases = 0; return { reports: 0, cases }; }
    if (path === "/radar/seen") return { reports: 0, cases };
    return { cases: [] };
  });
  render(<WorkspaceNav role="officer" />);
  expect(await screen.findByRole("link", { name: /เคสตรวจ ใหม่ 2/ })).toBeTruthy();
  await act(async () => { render(<CasesList />); });
  await waitFor(() => expect(screen.getByRole("link", { name: /^เคสตรวจ$/ })).toBeTruthy());
  const post = api.mock.calls.find(([p, i]) => p === "/radar/seen" && (i as RequestInit | undefined)?.method === "POST");
  expect(JSON.parse((post?.[1] as RequestInit).body as string)).toEqual({ area: "cases" });
});
