import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

// Only three clips recorded so far: scan is missing.
vi.mock("@/lib/tutorials", async (orig) => {
  const real = await orig<typeof import("@/lib/tutorials")>();
  const clips = [
    { id: "drop", title: "หาจุดรับ", seconds: 47, bytes: 1 },
    { id: "staff", title: "เคาน์เตอร์", seconds: 38, bytes: 1 },
    { id: "track", title: "ติดตาม", seconds: 32, bytes: 1 },
  ];
  return { ...real, tutorialFor: (id: string) => clips.find((c) => c.id === id) };
});

import HelpPage from "@/app/(public)/help/page";
import { TutorialVideo, videoLength } from "@/components/tutorial-video";

test("help cards with a recorded clip show it with Thai captions; nothing downloads before play", () => {
  render(<HelpPage />);
  const card = (name: string) => screen.getAllByRole("article").find((a) => within(a).getByRole("heading", { level: 2 }).textContent === name)!;
  for (const [name, id] of [["ส่งของ", "drop"], ["ติดตาม", "track"], ["เจ้าหน้าที่", "staff"]]) {
    const video = card(name).querySelector("video")!;
    expect(video, name).toBeTruthy();
    expect(video.getAttribute("aria-label")).toBe(`วิดีโอสอน: ${name}`);
    expect(video.getAttribute("preload")).toBe("none");
    expect(video.getAttribute("poster")).toBe(`/videos/${id}.jpg`);
    expect(video.querySelector("source")!.getAttribute("src")).toBe(`/videos/${id}.mp4`);
    const track = video.querySelector("track")!;
    expect([track.getAttribute("kind"), track.getAttribute("srclang"), track.getAttribute("src")]).toEqual(["captions", "th", `/videos/${id}.vtt`]);
    // Captions are already recorded into the picture; the track is there for screen readers and the CC button.
    expect(track.hasAttribute("default")).toBe(false);
  }
  expect(card("ตรวจของ").querySelector("video")).toBeNull(); // not recorded yet
});

test("the length is shown in plain Thai", () => {
  expect(videoLength(32)).toBe("32 วินาที");
  expect(videoLength(95)).toBe("1 นาที 35 วินาที");
  render(<TutorialVideo id="track" title="ติดตาม" seconds={32} />);
  expect(screen.getByText(/32 วินาที/)).toBeTruthy();
});
