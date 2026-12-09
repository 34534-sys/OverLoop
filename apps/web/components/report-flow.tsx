"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Camera, Check, ChevronLeft, Flame, LocateFixed, Moon, ShieldCheck, Sparkles, Trash2, Truck, Warehouse, X, type LucideIcon } from "lucide-react";
import { api } from "@/lib/client-api";
import { compressImage } from "@/lib/image";
import { DETAIL_FIELDS, EMPTY_DETAILS, applySuggestion, composeStory, touch, type AssistState, type DetailField, type ReportKind, type Suggestion } from "@/lib/story-assist";
import { PickPointMapLazy } from "./pick-point-map-lazy";
import { StoryBox } from "./story-box";
import { useT } from "@/lib/i18n/client";
import type { T } from "@/lib/i18n";
import { errorText } from "@/lib/i18n/errors";

type Kind = ReportKind;
const KINDS: { id: Kind; Icon: LucideIcon }[] = [
  { id: "burning", Icon: Flame },
  { id: "dumping", Icon: Warehouse },
  { id: "truck", Icon: Truck },
  { id: "smell", Icon: Moon },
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
  const t = useT();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [kind, setKind] = useState<Kind | null>(null);
  const [details, setDetails] = useState(EMPTY_DETAILS);
  const [suggested, setSuggested] = useState<AssistState["suggested"]>(new Set());
  const [unsure, setUnsure] = useState<Set<string>>(new Set());
  const [assisted, setAssisted] = useState(false);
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

  const assist = (sg: Suggestion) => {
    const next = applySuggestion({ kind, details, suggested, unsure }, sg);
    setKind(next.kind);
    setDetails(next.details);
    setSuggested(next.suggested);
    setUnsure(next.unsure);
    setAssisted(true);
  };
  const own = (field: "kind" | DetailField) => setSuggested((s) => touch({ kind, details, suggested: s, unsure }, field).suggested);
  const fullStory = composeStory(story, details);

  const send = async () => {
    if (!kind || !place) return;
    setSending(true);
    setError(null);
    try {
      const photos = await Promise.all(shots.map((s) => toBase64(s.blob)));
      const res = await api<Done>("/reports", {
        method: "POST",
        body: JSON.stringify({ kind, lat: place.lat, lng: place.lng, accuracy_m: place.accuracy, story: fullStory,
          anonymous, training_consent: consent, photos }),
      });
      setDone(res);
    } catch (e) {
      setError(errorText(e, t, "reportFlow.sendFailed"));
    } finally {
      setSending(false);
    }
  };

  if (done) return <DoneScreen done={done} t={t} />;

  const canNext = step === 1 ? kind !== null : place !== null && (shots.length > 0 || fullStory !== "");
  const kindTitle = kind ? t(`reportFlow.kinds.${kind}`) : "";

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-center gap-2">
        {step > 1 ? (
          <button type="button" onClick={() => setStep((s) => (s - 1) as 1 | 2)} aria-label={t("common.back")} className="grid h-12 w-12 place-items-center rounded-[12px] text-brand-strong hover:bg-surface-2"><ChevronLeft size={26} aria-hidden /></button>
        ) : (
          <Link href="/" aria-label={t("common.backHome")} className="grid h-12 w-12 place-items-center rounded-[12px] text-brand-strong hover:bg-surface-2"><ChevronLeft size={26} aria-hidden /></Link>
        )}
        <div className="leading-tight">
          <p className="text-sm font-semibold text-signal">{t("common.stepOf", { n: step })}</p>
          <h1 className="text-xl font-bold text-brand-strong">{step === 1 ? t("reportFlow.step1") : step === 2 ? t("reportFlow.step2") : t("reportFlow.step3")}</h1>
        </div>
      </header>
      <div className="flex flex-wrap gap-2" aria-hidden>{[t("reportFlow.chipWhat"), t("reportFlow.chipEvidence"), t("reportFlow.chipCheck")].map((label, i) => <span key={label} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${i + 1 === step ? "bg-brand text-on-brand" : i + 1 < step ? "bg-brand-soft text-brand-strong" : "bg-surface-2 text-muted"}`}>{i + 1} {label}</span>)}</div>

      {step === 1 && (
        <div className="space-y-5">
        <StoryBox story={story} onStory={setStory} onSuggestion={assist} />
        {assisted && (
          <section className="space-y-3 rounded-[16px] border-2 border-accent bg-accent-soft/40 p-4" aria-label={t("reportFlow.aiSection")}>
            <p className="flex items-center gap-2 font-semibold text-accent"><Sparkles size={18} aria-hidden />{t("reportFlow.aiCheck")}</p>
            <p className="text-sm text-muted">{t("reportFlow.aiEdit")}</p>
            {DETAIL_FIELDS.map(({ id }) => (
              <div key={id} className="space-y-1">
                <label htmlFor={`detail-${id}`} className="flex items-center gap-2 text-sm font-semibold text-brand-strong">
                  {t(`reportFlow.fields.${id}`)}
                  {suggested.has(id) && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">{t("reportFlow.aiCheck")}</span>}
                  {unsure.has(id) && details[id] && <span className="text-xs font-normal text-muted">{t("reportFlow.aiUnsure")}</span>}
                </label>
                <input id={`detail-${id}`} value={details[id]} maxLength={120} placeholder={t(`reportFlow.fields.${id}Hint`)}
                  onChange={(e) => { const v = e.target.value; setDetails((d) => ({ ...d, [id]: v })); own(id); }}
                  className={`input ${suggested.has(id) ? "border-accent" : ""}`} />
              </div>
            ))}
          </section>
        )}
        <fieldset className="space-y-3">
          <legend className="mb-1 text-[22px] font-bold text-brand-strong">{t("reportFlow.whatSaw")}</legend>
          <p className="text-base text-muted">{t("reportFlow.whatSawHint")}</p>
          {KINDS.map(({ id, Icon }) => { const title = t(`reportFlow.kinds.${id}`); return (
            <label key={id} className={`flex cursor-pointer items-center gap-4 rounded-[16px] border-[1.5px] p-4 ${kind === id ? "border-2 border-signal bg-signal-soft/40" : "border-line"}`}>
              <input type="radio" name="kind" value={id} checked={kind === id} onChange={() => { setKind(id); own("kind"); }} className="sr-only" aria-label={title} />
              <span className="grid h-13 w-13 shrink-0 place-items-center rounded-[14px] bg-signal-soft p-3 text-signal"><Icon size={26} aria-hidden /></span>
              <span><strong className="block text-lg text-brand-strong">{title}</strong><span className="text-sm text-muted">{t(`reportFlow.kinds.${id}Text`)}</span>
                {kind === id && suggested.has("kind") && <span className="mt-1 flex items-center gap-1 text-sm font-semibold text-accent"><Sparkles size={14} aria-hidden />{unsure.has("kind") ? t("reportFlow.aiCheckUnsure") : t("reportFlow.aiCheck")}</span>}</span>
              {kind === id && <Check size={22} className="ml-auto shrink-0 text-signal" aria-hidden />}
            </label>
          ); })}
        </fieldset>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <section className="space-y-2">
            <h2 className="text-lg font-bold text-brand-strong">{t("reportFlow.photos")}</h2>
            <div className="grid grid-cols-3 gap-2">
              {shots.map((s, i) => (
                <div key={s.url || i} className="relative aspect-square overflow-hidden rounded-[12px] bg-surface-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.url || undefined} alt={t("reportFlow.photoN", { n: i + 1 })} className="h-full w-full object-cover" />
                  <button type="button" onClick={() => setShots((x) => x.filter((_, j) => j !== i))} aria-label={t("reportFlow.removePhoto", { n: i + 1 })} className="absolute top-1 right-1 grid h-9 w-9 place-items-center rounded-full bg-black/60 text-white"><Trash2 size={18} aria-hidden /></button>
                </div>
              ))}
              {shots.length < 3 && (
                <label className="grid aspect-square cursor-pointer place-items-center rounded-[12px] border-2 border-dashed border-line bg-surface-2 text-center text-sm text-muted">
                  <span><Camera size={26} className="mx-auto mb-1" aria-hidden />{t("reportFlow.takePhoto")}</span>
                  <input type="file" accept="image/*" capture="environment" multiple className="sr-only" aria-label={t("reportFlow.takeOrPick")}
                    onChange={(e) => { void addPhotos(e.target.files); e.target.value = ""; }} />
                </label>
              )}
            </div>
            {tooMany && <p className="text-sm text-accent">{t("reportFlow.tooMany")}</p>}
            <p className="text-sm text-muted">{t("reportFlow.stripNote")}</p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-bold text-brand-strong">{t("reportFlow.place")}</h2>
            <button type="button" onClick={locate} disabled={locating} className="btn-secondary w-full"><LocateFixed size={20} aria-hidden />{locating ? t("reportFlow.locating") : t("reportFlow.useHere")}</button>
            {place && <p className="rounded-[12px] bg-success-soft p-3 text-base text-success">{t("reportFlow.gotPlace")}{place.accuracy !== null ? t("reportFlow.accuracy", { m: place.accuracy }) : t("reportFlow.pinned")}</p>}
            {(needPin || place) && (
              <div className="space-y-2">
                {needPin && !place && <p className="text-base text-muted">{t("reportFlow.needPin")}</p>}
                <div className="h-[220px] overflow-hidden rounded-[14px] border border-line">
                  <PickPointMapLazy value={place} onPick={(lat, lng) => setPlace({ lat, lng, accuracy: null })} />
                </div>
              </div>
            )}
          </section>

          <section className="space-y-2">
            <label htmlFor="story" className="block text-lg font-bold text-brand-strong">{t("reportFlow.story")} <span className="text-base font-normal text-muted">{t("reportFlow.storyOptional")}</span></label>
            <textarea id="story" value={story} onChange={(e) => setStory(e.target.value)} maxLength={1000} rows={4}
              placeholder={t("reportFlow.storyHint")} className="input min-h-28" />
            <p className="text-sm text-muted">{t("reportFlow.noPhone")}</p>
          </section>
        </div>
      )}

      {step === 3 && place && (
        <div className="space-y-4">
          <dl className="space-y-2 rounded-[16px] bg-surface-2 p-4 text-base">
            <div className="flex justify-between gap-4"><dt className="text-muted">{t("reportFlow.sumWhat")}</dt><dd className="text-right font-semibold text-brand-strong">{kindTitle}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted">{t("reportFlow.sumPhotos")}</dt><dd className="text-right font-semibold text-brand-strong">{t("reportFlow.sumPhotoCount", { n: shots.length })}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted">{t("reportFlow.sumPlace")}</dt><dd className="text-right font-semibold text-brand-strong">{place.accuracy !== null ? t("reportFlow.sumHere", { m: place.accuracy }) : t("reportFlow.sumPinned")}</dd></div>
            {fullStory && <div className="flex justify-between gap-4"><dt className="text-muted">{t("reportFlow.sumStory")}</dt><dd className="max-w-[65%] whitespace-pre-line text-right text-brand-strong">{fullStory}</dd></div>}
          </dl>
          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-[16px] border-[1.5px] border-line p-4">
            <span><strong className="block text-brand-strong">{t("reportFlow.anonymous")}</strong><span className="text-sm text-muted">{t("reportFlow.anonymousText")}</span></span>
            <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} className="h-6 w-6 accent-[var(--success)]" />
          </label>
          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-[16px] border-[1.5px] border-line p-4">
            <span><strong className="block text-brand-strong">{t("reportFlow.consent")}</strong><span className="text-sm text-muted">{t("reportFlow.consentText")}</span></span>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="h-6 w-6 accent-[var(--brand)]" />
          </label>
          <p className="flex gap-2 rounded-[12px] bg-success-soft p-3 text-sm text-success"><ShieldCheck size={18} className="mt-0.5 shrink-0" aria-hidden />{t("reportFlow.publicNote")}</p>
          {error && <p role="alert" className="flex gap-2 rounded-[12px] bg-danger-soft p-3 text-base text-danger"><X size={20} className="mt-0.5 shrink-0" aria-hidden />{error}</p>}
        </div>
      )}

      <div className="sticky bottom-20 space-y-2 bg-bg pt-2 lg:bottom-0">
        {step < 3 ? (
          <button type="button" disabled={!canNext} onClick={() => setStep((s) => (s + 1) as 2 | 3)} className="btn-signal btn-lg w-full">{t("reportFlow.next")}</button>
        ) : (
          <button type="button" disabled={sending} onClick={send} className="btn-signal btn-lg w-full">{sending ? t("reportFlow.sending") : t("reportFlow.send")}</button>
        )}
      </div>
    </div>
  );
}

function DoneScreen({ done, t }: { done: Done; t: T }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-4 pt-6 pb-10 text-center">
      <span className="grid h-20 w-20 place-items-center rounded-full bg-success-soft text-success"><Check size={42} aria-hidden /></span>
      <h1 className="text-[24px] font-bold text-brand-strong">{t("reportFlow.doneTitle", { province: done.province })}</h1>
      {done.merged && <p className="text-base text-muted">{t("reportFlow.merged")}</p>}
      <p className="text-base text-muted">{t("reportFlow.keepCode")}</p>
      <span className="mono-code rounded-[14px] bg-surface-2 px-5 py-2.5 text-[28px] text-brand-strong">{done.code}</span>
      <Link href={`/report/${done.code}`} className="btn-secondary w-full">{t("reportFlow.seeProgress")}</Link>
      <ol className="w-full space-y-3 text-left" aria-label={t("reportFlow.nextSteps")}>
        <li className="flex gap-3"><span className="mt-1 h-6 w-6 shrink-0 rounded-full bg-success" aria-hidden /><span><strong className="block text-brand-strong">{t("reportFlow.doneStep1")}</strong><span className="text-sm text-muted">{t("reportFlow.doneStep1Text")}</span></span></li>
        <li className="flex gap-3"><span className="mt-1 h-6 w-6 shrink-0 rounded-full border-4 border-signal-soft bg-signal" aria-hidden /><span><strong className="block text-brand-strong">{t("reportFlow.doneStep2")}</strong><span className="text-sm text-muted">{t("reportFlow.doneStep2Text")}</span></span></li>
        <li className="flex gap-3"><span className="mt-1 h-6 w-6 shrink-0 rounded-full border-[3px] border-line" aria-hidden /><span><strong className="block text-brand-strong">{t("reportFlow.doneStep3")}</strong><span className="text-sm text-muted">{t("reportFlow.doneStep3Text")}</span></span></li>
      </ol>
      <Link href="/" className="btn-primary w-full">{t("common.backHome")}</Link>
    </div>
  );
}
