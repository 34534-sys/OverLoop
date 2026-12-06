"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Camera, Check, RotateCcw, ScanLine, Star } from "lucide-react";
import { api, ApiError } from "@/lib/client-api";
import { compressImage } from "@/lib/image";
import { canAssess, missingRequired, type CaptureGuides } from "@/lib/integrity";
import type { ScanResult } from "@/lib/types";
import { CategoryIcon } from "./icons";

type Photo = { blob: Blob; url: string };
type Photos = Record<string, Photo>;

/**
 * Guided capture, one angle at a time with a big shutter (★ = required angle).
 * Photos are kept per device type, so switching type and back loses nothing.
 */
export function CaptureWizard({
  guides,
  categoryNames,
  initialCategory = "",
  focusShot,
  onResult,
}: {
  guides: CaptureGuides;
  categoryNames: Record<string, string>;
  initialCategory?: string;
  focusShot?: string | null;
  onResult: (r: ScanResult, shots: string[]) => void;
}) {
  // Same order as the rest of the site (categoryNames comes from /categories); phones first by default.
  const slugs = [...Object.keys(categoryNames).filter((s) => guides.categories[s]),
    ...Object.keys(guides.categories).filter((s) => !(s in categoryNames))];
  const fallback = guides.categories["phone-tablet"] ? "phone-tablet" : slugs[0] ?? "";
  const [category, setCategory] = useState(initialCategory && guides.categories[initialCategory] ? initialCategory : fallback);
  const [byCategory, setByCategory] = useState<Record<string, Photos>>({});
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shots = useMemo(() => guides.categories[category]?.shots ?? [], [guides, category]);
  const photos = byCategory[category] ?? {};
  const taken = shots.map((s) => s.id).filter((id) => photos[id]);
  const rootRef = useRef<HTMLDivElement>(null);

  // A "retake this angle" request from the result jumps straight to that angle.
  const [seenFocus, setSeenFocus] = useState<string | null | undefined>(null);
  if (focusShot !== seenFocus) {
    setSeenFocus(focusShot);
    if (focusShot && shots.some((s) => s.id === focusShot)) setCurrentId(focusShot);
  }
  useEffect(() => {
    if (focusShot) rootRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focusShot]);

  // Free every preview URL once, when the wizard goes away.
  const allUrls = useRef<string[]>([]);
  useEffect(() => () => allUrls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const index = Math.max(0, shots.findIndex((s) => s.id === currentId));
  const shot = shots[index];
  const photo = shot ? photos[shot.id] : undefined;

  async function take(file?: File) {
    if (!file || !shot) return;
    const blob = await compressImage(file);
    const url = URL.createObjectURL(blob);
    allUrls.current.push(url);
    const next = { ...photos, [shot.id]: { blob, url } };
    setByCategory((b) => ({ ...b, [category]: next }));
    // Move on to the next angle that still has no photo.
    const after = [...shots.slice(index + 1), ...shots.slice(0, index)].find((s) => !next[s.id]);
    if (after) setCurrentId(after.id);
  }

  async function assess() {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      for (const id of taken) {
        fd.append("image", photos[id].blob, `${id}.jpg`);
        fd.append("shot", id);
      }
      fd.append("category", category);
      onResult(await api<ScanResult>("/scans", { method: "POST", body: fd }), taken);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ประเมินไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  const ready = canAssess(taken, shots);
  const missing = missingRequired(taken, shots);

  return (
    <div ref={rootRef} className="scroll-mt-24 space-y-5">
      <label className="block text-base font-semibold">
        ประเภทอุปกรณ์
        <select className="input mt-1.5" value={category} onChange={(e) => { setCategory(e.target.value); setCurrentId(null); }}>
          {slugs.map((s) => <option key={s} value={s}>{categoryNames[s] ?? s}</option>)}
        </select>
      </label>

      {shot && (
        <section aria-label="ถ่ายรูปทีละมุม" className="space-y-4">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-base font-semibold text-brand">มุมที่ {index + 1} จาก {shots.length}</p>
            <p className="text-sm text-muted">ถ่ายแล้ว {taken.length} รูป</p>
          </div>

          <div className={`overflow-hidden rounded-[16px] border-2 ${focusShot === shot.id ? "border-accent" : photo ? "border-brand" : "border-dashed border-line"}`}>
            {/* A camera viewfinder stays dark in both themes. */}
            <div className="relative aspect-[4/3] bg-[#0b1f33]">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- local preview
                <img src={photo.url} alt={`รูป${shot.label_th}ที่ถ่ายไว้`} className="h-full w-full object-cover" />
              ) : (
                <span className="grid h-full place-items-center" aria-hidden>
                  <span className="grid h-[78%] aspect-[3/5] place-items-center rounded-[22px] border-[3px] border-dashed border-white/70 text-white/80">
                    <CategoryIcon slug={category} size={56} />
                  </span>
                </span>
              )}
            </div>
            <div className="space-y-1 p-4">
              <h3 className="flex items-center gap-2 text-xl font-bold">
                {shot.required && <Star size={18} className="fill-accent text-accent" aria-label="จำเป็น" />}
                {shot.label_th}
              </h3>
              {shot.hint_th && <p className="text-base leading-relaxed text-muted">{shot.hint_th}</p>}
            </div>
          </div>

          <label className="mx-auto flex w-fit cursor-pointer flex-col items-center gap-2 rounded-full focus-within:outline-3 focus-within:outline-offset-4 focus-within:outline-[var(--focus)]">
            <span className="grid h-[84px] w-[84px] place-items-center rounded-full border-[6px] border-brand-soft bg-brand-strong text-surface transition active:scale-95" aria-hidden>
              {photo ? <RotateCcw size={32} /> : <Camera size={34} />}
            </span>
            <span className="text-base font-semibold">{photo ? `ถ่ายใหม่: ${shot.label_th}` : `ถ่ายรูป${shot.label_th}`}</span>
            <input key={`${category}-${shot.id}`} type="file" accept="image/*" capture="environment" className="sr-only"
              onChange={(e) => take(e.target.files?.[0])} />
          </label>

          <ol className="flex gap-2 overflow-x-auto pb-1" aria-label="มุมทั้งหมด">
            {shots.map((s, i) => {
              const done = !!photos[s.id];
              return (
                <li key={s.id} className="shrink-0">
                  <button type="button" onClick={() => setCurrentId(s.id)} aria-current={i === index ? "step" : undefined}
                    className={`flex min-h-12 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-semibold transition ${
                      i === index ? "border-brand bg-brand-soft text-brand-strong" : done ? "border-brand/40 text-ink" : "border-line text-muted"}`}>
                    {done ? <Check size={16} className="text-brand" aria-hidden /> : s.required ? <Star size={14} className="fill-accent text-accent" aria-hidden /> : null}
                    {s.label_th}
                    {done && <span className="sr-only">(ถ่ายแล้ว)</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {!ready && missing.length > 0 && (
        <p className="text-base text-muted">ยังขาดมุมที่จำเป็น: {missing.map((m) => shots.find((s) => s.id === m)?.label_th).join(", ")}</p>
      )}
      {error && <div className="rounded-xl bg-danger-soft p-4 text-base text-danger" role="alert">
        <p>{error}</p>
        <p className="mt-1">คุณยังเลือกประเภทอุปกรณ์และดูวิธีเตรียมด้วยตัวเองได้ที่ <Link href="/guide" className="font-semibold underline">คู่มือเตรียมอุปกรณ์</Link></p>
      </div>}
      <button type="button" className="btn-primary btn-lg w-full" disabled={!ready || busy} onClick={assess}>
        <ScanLine size={22} aria-hidden /> {busy ? "AI กำลังประเมิน…" : `ประเมิน (${taken.length} รูป)`}
      </button>
    </div>
  );
}
