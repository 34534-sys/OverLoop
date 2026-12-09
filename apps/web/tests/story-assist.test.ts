import { expect, test } from "vitest";
import { EMPTY_DETAILS, applySuggestion, composeStory, touch, type AssistState, type Suggestion } from "@/lib/story-assist";
import { encodeWav, pickMimeType, toMono16k } from "@/lib/audio";

const blank = (): AssistState => ({ kind: null, details: { ...EMPTY_DETAILS }, suggested: new Set(), unsure: new Set() });
const sg = (over: Partial<Suggestion> = {}): Suggestion => ({
  kind: "truck", place_text: "ข้างคลองหลังวัด", when_text: "ตีสอง", plate: "80-1234", smell_or_colour: "", summary_th: "สรุป", unsure: [], ...over,
});

test("a suggestion fills empty fields and marks them for checking", () => {
  const s = applySuggestion(blank(), sg({ unsure: ["when_text"] }));
  expect(s.kind).toBe("truck");
  expect(s.details).toEqual({ place_text: "ข้างคลองหลังวัด", when_text: "ตีสอง", plate: "80-1234", smell_or_colour: "" });
  expect([...s.suggested].sort()).toEqual(["kind", "place_text", "plate", "when_text"]);
  expect(s.unsure.has("when_text")).toBe(true);
});

test("a suggestion never overrides what the reporter chose or typed", () => {
  const mine: AssistState = { ...blank(), kind: "smell", details: { ...EMPTY_DETAILS, place_text: "หน้าบ้านผม" } };
  const s = applySuggestion(mine, sg());
  expect(s.kind).toBe("smell");
  expect(s.details.place_text).toBe("หน้าบ้านผม");
  expect(s.suggested.has("kind")).toBe(false);
  expect(s.suggested.has("place_text")).toBe(false);
});

test("an unknown or missing kind is ignored", () => {
  expect(applySuggestion(blank(), sg({ kind: "fire" })).kind).toBeNull();
  expect(applySuggestion(blank(), sg({ kind: null })).kind).toBeNull();
});

test("editing a field removes its AI highlight", () => {
  const s = touch(applySuggestion(blank(), sg()), "plate");
  expect(s.suggested.has("plate")).toBe(false);
  expect(s.suggested.has("place_text")).toBe(true);
});

test("the saved story is the reporter's text plus checked details it does not already say", () => {
  const story = composeStory("รถมาเทถังข้างคลองหลังวัด", { place_text: "ข้างคลองหลังวัด", when_text: "ตีสอง", plate: "", smell_or_colour: " " });
  expect(story).toBe("รถมาเทถังข้างคลองหลังวัด\nเวลา: ตีสอง");
  expect(composeStory("", EMPTY_DETAILS)).toBe("");
  expect(composeStory("ก".repeat(990), { ...EMPTY_DETAILS, place_text: "ตลาดสด" }).length).toBe(1000);
});

test("recording picks a supported container and falls back to the browser default", () => {
  expect(pickMimeType((t) => t === "audio/mp4")).toBe("audio/mp4"); // iPhone Safari
  expect(pickMimeType((t) => t.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
  expect(pickMimeType(() => false)).toBe("");
  expect(pickMimeType(() => { throw new Error("x"); })).toBe("");
});

test("audio becomes 16 kHz mono 16-bit WAV, at most 60 s", async () => {
  const left = new Float32Array(48000).fill(0.5), right = new Float32Array(48000).fill(-0.5);
  const mono = toMono16k([left, right], 48000);
  expect(mono.length).toBe(16000);
  expect(Math.abs(mono[100])).toBeLessThan(1e-6);
  expect(toMono16k([new Float32Array(44100 * 70)], 44100).length).toBe(60 * 16000);
  expect(toMono16k([new Float32Array(8000)], 8000).length).toBe(16000);

  const wav = encodeWav(new Float32Array(16000).fill(1));
  expect(wav.type).toBe("audio/wav");
  const v = new DataView(await wav.arrayBuffer());
  const tag = (o: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => v.getUint8(o + i)));
  expect([tag(0), tag(8), tag(36)]).toEqual(["RIFF", "WAVE", "data"]);
  expect(v.getUint16(22, true)).toBe(1);
  expect(v.getUint32(24, true)).toBe(16000);
  expect(v.getUint16(34, true)).toBe(16);
  expect(v.getInt16(44, true)).toBe(0x7fff);
  expect(wav.size).toBe(44 + 32000);
  expect(44 + 60 * 16000 * 2).toBeLessThan(2 << 20); // fits the API's 2 MB cap
});
