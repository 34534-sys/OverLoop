"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Sparkles, Square } from "lucide-react";
import { api } from "@/lib/client-api";
import { MAX_SECONDS, canRecord, pickMimeType, recordingToWav } from "@/lib/audio";
import type { Suggestion } from "@/lib/story-assist";
import { useHydrated } from "@/lib/use-hydrated";
import { useT } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/errors";

type Rec = "idle" | "recording" | "working";

/**
 * "เล่าเหตุการณ์" by typing or voice. The textarea always works; recording is an extra when the
 * browser and microphone allow it. AI answers come back as suggestions only.
 */
export function StoryBox({ story, onStory, onSuggestion }: {
  story: string;
  onStory: (s: string) => void;
  onSuggestion: (s: Suggestion) => void;
}) {
  const t = useT();
  const [rec, setRec] = useState<Rec>("idle");
  const [seconds, setSeconds] = useState(0);
  const [assisting, setAssisting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const storyRef = useRef(story);
  const recordable = useHydrated() && canRecord(); // server render shows typing only

  useEffect(() => { storyRef.current = story; }, [story]);
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  const assist = async (text: string) => {
    if (text.trim().length < 5) return;
    setAssisting(true);
    setNote(null);
    try {
      const res = await api<{ suggestion: Suggestion }>("/reports/extract", { method: "POST", body: JSON.stringify({ text: text.trim() }) });
      onSuggestion(res.suggestion);
    } catch (e) {
      setNote(errorText(e, t, "story.assistDown"));
    } finally {
      setAssisting(false);
    }
  };

  const transcribe = async (blob: Blob) => {
    setRec("working");
    try {
      let wav: Blob;
      try {
        wav = await recordingToWav(blob);
      } catch {
        setNote(t("story.cannotConvert"));
        return;
      }
      const res = await api<{ text: string }>("/reports/transcribe", { method: "POST", body: wav, headers: { "Content-Type": "audio/wav" } });
      const joined = [storyRef.current.trim(), res.text].filter(Boolean).join(" ").slice(0, 1000);
      onStory(joined);
      setRec("idle");
      await assist(joined);
    } catch (e) {
      setNote(errorText(e, t, "story.transcribeDown"));
    } finally {
      setRec("idle");
    }
  };

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (recorder.current?.state === "recording") recorder.current.stop();
  };

  const start = async () => {
    setNote(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setNote(t("story.noMic"));
      return;
    }
    let mr: MediaRecorder;
    try {
      const mimeType = pickMimeType();
      mr = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      setNote(t("story.cannotRecord"));
      return;
    }
    const chunks: Blob[] = [];
    mr.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
      if (blob.size > 0) void transcribe(blob);
      else setRec("idle");
    };
    recorder.current = mr;
    mr.start(1000);
    setSeconds(0);
    setRec("recording");
    const began = Date.now();
    timer.current = setInterval(() => {
      const s = Math.floor((Date.now() - began) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) stop();
    }, 250);
  };

  const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <section className="space-y-2 rounded-[16px] border-[1.5px] border-line p-4">
      <label htmlFor="story-tell" className="block text-lg font-bold text-brand-strong">{t("story.title")} <span className="text-base font-normal text-muted">{t("story.optional")}</span></label>
      <p className="text-sm text-muted">{t("story.hint")}</p>
      <textarea id="story-tell" value={story} onChange={(e) => onStory(e.target.value)} maxLength={1000} rows={3}
        placeholder={t("story.placeholder")} className="input min-h-24" />
      <div className="flex flex-wrap gap-2">
        {recordable && (rec === "recording" ? (
          <button type="button" onClick={stop} className="btn-secondary flex-1" aria-label={t("story.stopLabel", { time: mmss })}>
            <Square size={18} className="text-danger" aria-hidden />{t("story.stop")} <span className="tabular-nums" aria-live="polite">{mmss} / 1:00</span>
          </button>
        ) : (
          <button type="button" onClick={start} disabled={rec === "working" || assisting} className="btn-secondary flex-1">
            <Mic size={18} aria-hidden />{rec === "working" ? t("story.transcribing") : t("story.record")}
          </button>
        ))}
        <button type="button" onClick={() => void assist(story)} disabled={story.trim().length < 5 || assisting || rec !== "idle"} className="btn-secondary flex-1">
          <Sparkles size={18} aria-hidden />{assisting ? t("story.reading") : t("story.assist")}
        </button>
      </div>
      {rec === "recording" && <p className="flex items-center gap-2 text-sm text-danger"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" aria-hidden />{t("story.recording")}</p>}
      {note && <p role="status" className="rounded-[12px] bg-surface-2 p-3 text-sm text-muted">{note}</p>}
      <p className="text-sm text-muted">{t("story.noAudioKept")}</p>
    </section>
  );
}
