"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Camera, Check, ChevronLeft, Flame, LocateFixed, Moon, ShieldCheck, Trash2, Truck, Warehouse, X, type LucideIcon } from "lucide-react";
import { api } from "@/lib/client-api";
import { compressImage } from "@/lib/image";
import { PickPointMapLazy } from "./pick-point-map-lazy";

type Kind = "burning" | "dumping" | "truck" | "smell";
const KINDS: { id: Kind; Icon: LucideIcon; title: string; text: string }[] = [
  { id: "burning", Icon: Flame, title: "เผาขยะ / ควันดำ", text: "ควันดำ กลิ่นพลาสติกไหม้ ไฟในที่ดินว่าง" },
  { id: "dumping", Icon: Warehouse, title: "ถังสารเคมี / กองขยะ", text: "ถังรั่ว ซากเครื่องใช้ไฟฟ้า กากอุตสาหกรรม" },
  { id: "truck", Icon: Truck, title: "รถขนขยะต้องสงสัย", text: "ขนตอนกลางคืน เทลงที่ว่าง ไม่มีป้าย" },
  { id: "smell", Icon: Moon, title: "กลิ่นเหม็น / ควันตอนกลางคืน", text: "มองไม่เห็นต้นทาง แต่ได้กลิ่นซ้ำ ๆ" },
];

type Place = { lat: number; lng: number; accuracy: number | null };
type Shot = { blob: Blob; url: string };
type Done = { code: string; province: string; merged: boolean };

function toBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

/** Citizen report in three steps: what you saw → photos and place → check and send. */
export function ReportFlow() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [kind, setKind] = useState<Kind | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [tooMany, setTooMany] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [locating, setLocating] = useState(false);
  const [needPin, setNeedPin] = useState(false);
  const [story, setStory] = useState("");
  const [anonymous, setAnonymous] = useState(true);
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  useEffect(() => () => shots.forEach((s) => URL.revokeObjectURL(s.url)), [shots]);
  // Each step (and the receipt) starts at the top on a phone.
  useEffect(() => { if (typeof window.scrollTo === "function") try { window.scrollTo({ top: 0 }); } catch { /* jsdom */ } }, [step, done]);

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    const list = Array.from(files);
    const room = 3 - shots.length;
    setTooMany(list.length > room);
    const added: Shot[] = [];
    for (const f of list.slice(0, Math.max(room, 0))) {
      const blob = await compressImage(f);
      added.push({ blob, url: typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : "" });
    }
    setShots((s) => [...s, ...added].slice(0, 3));
  };

  const locate = () => {
    setLocating(true);
    setNeedPin(false);
    if (!("geolocation" in navigator)) {
      setLocating(false);
      setNeedPin(true);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => { setPlace({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }); setLocating(false); },
      () => { setLocating(false); setNeedPin(true); },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const send = async () => {
    if (!kind || !place) return;
    setSending(true);
    setError(null);
    try {
      const photos = await Promise.all(shots.map((s) => toBase64(s.blob)));
      const res = await api<Done>("/reports", {
        method: "POST",
        body: JSON.stringify({ kind, lat: place.lat, lng: place.lng, accuracy_m: place.accuracy, story: story.trim(),
          anonymous, training_consent: consent, photos }),
      });
      setDone(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ส่งไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setSending(false);
    }
  };

  if (done) return <DoneScreen done={done} />;

  const canNext = step === 1 ? kind !== null : place !== null && (shots.length > 0 || story.trim() !== "");
  const kindTitle = KINDS.find((k) => k.id === kind)?.title ?? "";

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-center gap-2">
        {step > 1 ? (
          <button type="button" onClick={() => setStep((s) => (s - 1) as 1 | 2)} aria-label="กลับ" className="grid h-12 w-12 place-items-center rounded-[12px] text-brand-strong hover:bg-surface-2"><ChevronLeft size={26} aria-hidden /></button>
        ) : (
          <Link href="/" aria-label="กลับหน้าแรก" className="grid h-12 w-12 place-items-center rounded-[12px] text-brand-strong hover:bg-surface-2"><ChevronLeft size={26} aria-hidden /></Link>
        )}
        <div className="leading-tight">
          <p className="text-sm font-semibold text-signal">ขั้นที่ {step} จาก 3</p>
          <h1 className="text-xl font-bold text-brand-strong">{step === 1 ? "แจ้งเหตุ" : step === 2 ? "รูปและตำแหน่ง" : "ตรวจแล้วส่ง"}</h1>
        </div>
      </header>
      <div className="flex flex-wrap gap-2" aria-hidden>{["เหตุการณ์", "หลักฐาน", "ตรวจทาน"].map((label, i) => <span key={label} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${i + 1 === step ? "bg-brand text-on-brand" : i + 1 < step ? "bg-brand-soft text-brand-strong" : "bg-surface-2 text-muted"}`}>{i + 1} {label}</span>)}</div>

      {step === 1 && (
        <fieldset className="space-y-3">
          <legend className="mb-1 text-[22px] font-bold text-brand-strong">คุณเห็นอะไร</legend>
          <p className="text-base text-muted">เลือกข้อที่ใกล้ที่สุด ไม่แน่ใจก็เลือกได้ เจ้าหน้าที่จะดูอีกครั้ง</p>
          {KINDS.map(({ id, Icon, title, text }) => (
            <label key={id} className={`flex cursor-pointer items-center gap-4 rounded-[16px] border-[1.5px] p-4 ${kind === id ? "border-2 border-signal bg-signal-soft/40" : "border-line"}`}>
              <input type="radio" name="kind" value={id} checked={kind === id} onChange={() => setKind(id)} className="sr-only" aria-label={title} />
              <span className="grid h-13 w-13 shrink-0 place-items-center rounded-[14px] bg-signal-soft p-3 text-signal"><Icon size={26} aria-hidden /></span>
              <span><strong className="block text-lg text-brand-strong">{title}</strong><span className="text-sm text-muted">{text}</span></span>
              {kind === id && <Check size={22} className="ml-auto shrink-0 text-signal" aria-hidden />}
            </label>
          ))}
        </fieldset>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <section className="space-y-2">
            <h2 className="text-lg font-bold text-brand-strong">รูป (ไม่เกิน 3 รูป)</h2>
            <div className="grid grid-cols-3 gap-2">
              {shots.map((s, i) => (
                <div key={s.url || i} className="relative aspect-square overflow-hidden rounded-[12px] bg-surface-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.url || undefined} alt={`รูปที่ ${i + 1}`} className="h-full w-full object-cover" />
                  <button type="button" onClick={() => setShots((x) => x.filter((_, j) => j !== i))} aria-label={`ลบรูปที่ ${i + 1}`} className="absolute top-1 right-1 grid h-9 w-9 place-items-center rounded-full bg-black/60 text-white"><Trash2 size={18} aria-hidden /></button>
                </div>
              ))}
              {shots.length < 3 && (
                <label className="grid aspect-square cursor-pointer place-items-center rounded-[12px] border-2 border-dashed border-line bg-surface-2 text-center text-sm text-muted">
                  <span><Camera size={26} className="mx-auto mb-1" aria-hidden />ถ่ายรูป</span>
                  <input type="file" accept="image/*" capture="environment" multiple className="sr-only" aria-label="ถ่ายรูปหรือเลือกรูป"
                    onChange={(e) => { void addPhotos(e.target.files); e.target.value = ""; }} />
                </label>
              )}
            </div>
            {tooMany && <p className="text-sm text-accent">แนบได้ไม่เกิน 3 รูป เราเก็บไว้ 3 รูปแรก</p>}
            <p className="text-sm text-muted">ระบบลบข้อมูลตำแหน่งและรุ่นมือถือออกจากรูปก่อนเก็บ</p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-bold text-brand-strong">ตำแหน่ง</h2>
            <button type="button" onClick={locate} disabled={locating} className="btn-secondary w-full"><LocateFixed size={20} aria-hidden />{locating ? "กำลังหาตำแหน่ง…" : "ใช้ตำแหน่งปัจจุบัน"}</button>
            {place && <p className="rounded-[12px] bg-success-soft p-3 text-base text-success">ได้ตำแหน่งแล้ว{place.accuracy !== null ? ` · แม่นยำราว ${place.accuracy} ม.` : " · ปักหมุดเอง"}</p>}
            {(needPin || place) && (
              <div className="space-y-2">
                {needPin && !place && <p className="text-base text-muted">หาตำแหน่งอัตโนมัติไม่ได้ แตะบนแผนที่เพื่อปักหมุดจุดที่เห็นเหตุ</p>}
                <div className="h-[220px] overflow-hidden rounded-[14px] border border-line">
                  <PickPointMapLazy value={place} onPick={(lat, lng) => setPlace({ lat, lng, accuracy: null })} />
                </div>
              </div>
            )}
          </section>

          <section className="space-y-2">
            <label htmlFor="story" className="block text-lg font-bold text-brand-strong">เล่าเหตุการณ์ <span className="text-base font-normal text-muted">(ไม่บังคับถ้ามีรูป)</span></label>
            <textarea id="story" value={story} onChange={(e) => setStory(e.target.value)} maxLength={1000} rows={4}
              placeholder="เห็นอะไร ตั้งแต่กี่โมง มีกลิ่นหรือรถเข้าออกไหม" className="input min-h-28" />
            <p className="text-sm text-muted">ไม่ต้องใส่เบอร์โทร ระบบจะลบออก</p>
          </section>
        </div>
      )}

      {step === 3 && place && (
        <div className="space-y-4">
          <dl className="space-y-2 rounded-[16px] bg-surface-2 p-4 text-base">
            <div className="flex justify-between gap-4"><dt className="text-muted">เหตุ</dt><dd className="text-right font-semibold text-brand-strong">{kindTitle}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted">รูป</dt><dd className="text-right font-semibold text-brand-strong">{shots.length} รูป</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted">ตำแหน่ง</dt><dd className="text-right font-semibold text-brand-strong">{place.accuracy !== null ? `ตำแหน่งปัจจุบัน (±${place.accuracy} ม.)` : "ปักหมุดเอง"}</dd></div>
            {story.trim() && <div className="flex justify-between gap-4"><dt className="text-muted">เรื่องที่เล่า</dt><dd className="max-w-[65%] text-right text-brand-strong">{story.trim()}</dd></div>}
          </dl>
          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-[16px] border-[1.5px] border-line p-4">
            <span><strong className="block text-brand-strong">ไม่เปิดเผยชื่อ</strong><span className="text-sm text-muted">เจ้าหน้าที่จะไม่เห็นชื่อและบัญชีของคุณ</span></span>
            <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} className="h-6 w-6 accent-[var(--success)]" />
          </label>
          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-[16px] border-[1.5px] border-line p-4">
            <span><strong className="block text-brand-strong">อนุญาตให้ใช้รูปนี้ฝึก AI</strong><span className="text-sm text-muted">ไม่บังคับ ใช้เมื่อเจ้าหน้าที่ตรวจแล้ว และปิดบังหน้าคนกับทะเบียนรถก่อน</span></span>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="h-6 w-6 accent-[var(--brand)]" />
          </label>
          <p className="flex gap-2 rounded-[12px] bg-success-soft p-3 text-sm text-success"><ShieldCheck size={18} className="mt-0.5 shrink-0" aria-hidden />บนแผนที่สาธารณะ จุดนี้จะคลาดราว 1 กม. และไม่แสดงรูปหรือเรื่องที่เล่า</p>
          {error && <p role="alert" className="flex gap-2 rounded-[12px] bg-danger-soft p-3 text-base text-danger"><X size={20} className="mt-0.5 shrink-0" aria-hidden />{error}</p>}
        </div>
      )}

      <div className="sticky bottom-20 space-y-2 bg-bg pt-2 lg:bottom-0">
        {step < 3 ? (
          <button type="button" disabled={!canNext} onClick={() => setStep((s) => (s + 1) as 2 | 3)} className="btn-signal btn-lg w-full">ถัดไป</button>
        ) : (
          <button type="button" disabled={sending} onClick={send} className="btn-signal btn-lg w-full">{sending ? "กำลังส่ง…" : "ส่งเรื่อง"}</button>
        )}
      </div>
    </div>
  );
}

function DoneScreen({ done }: { done: Done }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-4 pt-6 pb-10 text-center">
      <span className="grid h-20 w-20 place-items-center rounded-full bg-success-soft text-success"><Check size={42} aria-hidden /></span>
      <h1 className="text-[24px] font-bold text-brand-strong">เรื่องของคุณถึงเจ้าหน้าที่ จ.{done.province} แล้ว</h1>
      {done.merged && <p className="text-base text-muted">มีคนแจ้งเหตุใกล้ ๆ กันไว้แล้ว เรารวมเรื่องของคุณเข้ากับเรื่องนั้น</p>}
      <p className="text-base text-muted">เก็บรหัสนี้ไว้ดูความคืบหน้า</p>
      <span className="mono-code rounded-[14px] bg-surface-2 px-5 py-2.5 text-[28px] text-brand-strong">{done.code}</span>
      <Link href={`/report/${done.code}`} className="btn-secondary w-full">ดูความคืบหน้า</Link>
      <ol className="w-full space-y-3 text-left" aria-label="ขั้นตอนต่อไป">
        <li className="flex gap-3"><span className="mt-1 h-6 w-6 shrink-0 rounded-full bg-success" aria-hidden /><span><strong className="block text-brand-strong">รับเรื่องแล้ว</strong><span className="text-sm text-muted">ตอนนี้</span></span></li>
        <li className="flex gap-3"><span className="mt-1 h-6 w-6 shrink-0 rounded-full border-4 border-signal-soft bg-signal" aria-hidden /><span><strong className="block text-brand-strong">เจ้าหน้าที่ดูหลักฐาน</strong><span className="text-sm text-muted">แล้วตัดสินใจว่าจะลงพื้นที่หรือไม่</span></span></li>
        <li className="flex gap-3"><span className="mt-1 h-6 w-6 shrink-0 rounded-full border-[3px] border-line" aria-hidden /><span><strong className="block text-brand-strong">ลงพื้นที่ แล้วแจ้งผล</strong><span className="text-sm text-muted">ดูได้จากรหัสนี้</span></span></li>
      </ol>
      <Link href="/" className="btn-primary w-full">กลับหน้าแรก</Link>
    </div>
  );
}
