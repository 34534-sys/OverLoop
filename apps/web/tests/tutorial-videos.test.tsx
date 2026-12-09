import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// Pretend only the report clip has been recorded.
vi.mock("@/lib/tutorials", async (orig) => {
  const real = await orig<typeof import("@/lib/tutorials")>();
  const clips = [{ id: "report", title: "แจ้งเหตุ", seconds: 32, bytes: 1 }];
  return { ...real, tutorialFor: (id: string) => clips.find((c) => c.id === id) };
});

import HelpPage from "@/app/(public)/help/page";
import { TutorialVideo, videoLength } from "@/components/tutorial-video";

test("help cards with a recorded clip show it with Thai captions; nothing downloads before play", async () => {
  render(await HelpPage());
  const card = (name: string) => screen.getAllByRole("article").find((a) => within(a).getByRole("heading", { level: 2 }).textContent === name)!;
  const video = card("แจ้งเหตุ").querySelector("video")!;
  expect(video).toBeTruthy();
  expect(video.getAttribute("aria-label")).toBe("วิดีโอสอน: แจ้งเหตุ");
  expect(video.getAttribute("preload")).toBe("none");
  expect(video.getAttribute("poster")).toBe("/videos/report.jpg");
  expect(video.querySelector("source")!.getAttribute("src")).toBe("/videos/report.mp4");
  const track = video.querySelector("track")!;
  expect([track.getAttribute("kind"), track.getAttribute("srclang"), track.getAttribute("src")]).toEqual(["captions", "th", "/videos/report.vtt"]);
  // Captions are already recorded into the picture; the track is there for screen readers and the CC button.
  expect(track.hasAttribute("default")).toBe(false);
  for (const name of ["ติดตามเรื่องแจ้ง", "ดูแผนที่เรดาร์", "โต๊ะเจ้าหน้าที่"]) expect(card(name).querySelector("video"), name).toBeNull();
});

test("every help card has a recorded radar clip and the old recycling clips are gone", async () => {
  const real = await vi.importActual<typeof import("@/lib/tutorials")>("@/lib/tutorials");
  for (const id of ["report", "follow", "radar", "desk"]) expect(real.tutorialFor(id)?.seconds, id).toBeGreaterThan(0);
  for (const id of ["drop", "scan", "staff", "track"]) expect(real.tutorialFor(id)).toBeUndefined();
});

test("the length is shown in plain Thai", () => {
  expect(videoLength(32)).toBe("32 วินาที");
  expect(videoLength(95)).toBe("1 นาที 35 วินาที");
  render(<TutorialVideo id="report" title="แจ้งเหตุ" seconds={32} />);
  expect(screen.getByText(/32 วินาที/)).toBeTruthy();
});
