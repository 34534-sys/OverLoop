"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, LocateFixed, RotateCcw, Trash2 } from "lucide-react";
import { ApiError, api } from "@/lib/client-api";
import { distanceM, newClientRef } from "@/lib/desk";
import { compressImage } from "@/lib/image";
import { useT } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/errors";
import { FINDINGS, type FieldResult, type Finding, type RadarCase } from "@/lib/types";

const RESULTS: FieldResult[] = ["found", "not_found", "need_follow_up"];
const MAX_PHOTOS = 5;

type Shot = { blob: Blob; url: string };
type Place = { lat: number; lng: number; accuracy: number };
type Gps = { state: "idle" | "locating" | "failed" | "skipped" } | { state: "ok"; place: Place };

function toBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

/**
 * The on-site inspection record, made for a phone in the field: result, what was found, notes, 1–5
 * photos (shrunk in the browser; the server strips metadata) and an optional GPS fix. A failed send
 * keeps everything on the page and retries with the same id, so nothing is lost or stored twice.
 */
export function FieldForm({ c, onSaved }: { c: RadarCase; onSaved: (c: RadarCase) => void }) {
  const t = useT();
  const [result, setResult] = useState<FieldResult | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [note, setNote] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [tooMany, setTooMany] = useState(false);
  const [gps, setGps] = useState<Gps>({ state: "idle" });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const ref = useRef<string>(newClientRef());
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => () => shots.forEach((s) => s.url && URL.revokeObjectURL(s.url)), [shots]);

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    const list = Array.from(files);
    const room = MAX_PHOTOS - shots.length;
    setTooMany(list.length > room);
    const added: Shot[] = [];
    for (const f of list.slice(0, Math.max(room, 0))) {
      const blob = await compressImage(f);
      added.push({ blob, url: typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : "" });
    }
    setShots((s) => [...s, ...added].slice(0, MAX_PHOTOS));
    if (fileInput.current) fileInput.current.value = ""; // the same photo can be picked again after removing it
  };

  const locate = () => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGps({ state: "failed" });
      return;
    }
    setGps({ state: "locating" });
    navigator.geolocation.getCurrentPosition(
      (p) => setGps({ state: "ok", place: { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) } }),
      () => setGps({ state: "failed" }),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  };

  const toggle = (f: Finding) => setFindings((fs) => (fs.includes(f) ? fs.filter((x) => x !== f) : [...fs, f]));

  const send = async () => {
    if (!result) return setError(t("desk.field.needResult"));
    if (shots.length === 0) return setError(t("desk.field.needPhoto"));
    setSending(true);
    setError(null);
    setSaved(false);
    try {
      const photos = await Promise.all(shots.map((s) => toBase64(s.blob)));
      const place = gps.state === "ok" ? gps.place : null;
      const next = await api<RadarCase>(`/radar/cases/${c.code}/field`, {
        method: "POST",
        body: JSON.stringify({
          result, findings: result === "found" ? findings : [], note: note.trim(), photos, client_ref: ref.current,
          ...(place ? { lat: place.lat, lng: place.lng, accuracy_m: place.accuracy } : {}),
        }),
      });
      setResult(null);
      setFindings([]);
      setNote("");
      setShots([]);
      setGps({ state: "idle" });
      setFailed(false);
      setSaved(true);
      ref.current = newClientRef();
      onSaved(next);
    } catch (e) {
      const offline = (typeof navigator !== "undefined" && navigator.onLine === false) || (e instanceof ApiError && e.code === "network");
      // A refusal from the API (4xx) says what to fix; anything else is worth sending again.
      const retryable = offline || !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
      setFailed(retryable);
      setError(offline ? t("desk.field.offline") : retryable ? t("desk.field.failed") : errorText(e, t, "desk.saveFailed"));
    } finally {
      setSending(false);
    }
  };

  if (c.status !== "open" && c.status !== "inspecting") {
    return <p className="rounded-[12px] bg-surface-2 p-3 text-base text-muted">{saved ? t("desk.field.saved") : t("desk.field.done")}</p>;
  }

  const place = gps.state === "ok" ? gps.place : null;
  const away = place && c.lat !== undefined && c.lng !== undefined ? distanceM(place.lat, place.lng, c.lat, c.lng) : null;

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void send(); }} aria-busy={sending}>
      <p className="text-sm text-muted">{t("desk.field.intro")}</p>

      <fieldset className="space-y-2">
        <legend className="mb-2 text-base font-bold">{t("desk.field.result")}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {RESULTS.map((r) => (
            <label key={r} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-[14px] border-2 px-4 py-3 text-base font-semibold ${result === r ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface"}`}>
              <input type="radio" name={`result-${c.code}`} value={r} checked={result === r} onChange={() => setResult(r)} className="h-6 w-6 accent-brand" />
              {t(`desk.field.results.${r}`)}
            </label>
          ))}
        </div>
      </fieldset>

      {result === "found" && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-base font-bold">{t("desk.field.findings")}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {FINDINGS.map((f) => (
              <label key={f} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-[12px] border px-3 py-2 text-base ${findings.includes(f) ? "border-brand bg-brand-soft" : "border-line bg-surface"}`}>
                <input type="checkbox" checked={findings.includes(f)} onChange={() => toggle(f)} className="h-6 w-6 accent-brand" />
                {t(`desk.field.finding.${f}`)}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="space-y-2">
        <p className="text-base font-bold" id={`photos-${c.code}`}>{t("desk.field.photos")}</p>
        {shots.length > 0 && (
          <ul className="grid grid-cols-3 gap-2" aria-labelledby={`photos-${c.code}`}>
            {shots.map((s, i) => (
              <li key={s.url || i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s.url ? <img src={s.url} alt={t("desk.field.photoAlt", { n: i + 1 })} className="aspect-square w-full rounded-[10px] object-cover" /> : <span className="block aspect-square w-full rounded-[10px] bg-surface-2" />}
                <button type="button" onClick={() => setShots((all) => all.filter((_, j) => j !== i))} aria-label={t("desk.field.removePhoto", { n: i + 1 })}
                  className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-full bg-surface/90 text-danger shadow"><Trash2 size={20} aria-hidden /></button>
              </li>
            ))}
          </ul>
        )}
        {shots.length < MAX_PHOTOS && (
          <label className="btn-outline btn-lg flex w-full cursor-pointer items-center justify-center gap-2">
            <Camera size={22} aria-hidden />{t("desk.field.addPhoto")}
            <input ref={fileInput} type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => void addPhotos(e.target.files)} />
          </label>
        )}
        <p className="text-sm text-muted">{t("desk.field.photoCount", { n: shots.length })}</p>
        {tooMany && <p role="alert" className="text-sm text-danger">{t("desk.field.tooManyPhotos")}</p>}
      </div>

      <div className="space-y-2">
        <p className="text-base font-bold">{t("desk.field.location")}</p>
        {place ? (
          <p className="rounded-[12px] bg-surface-2 p-3 text-base" role="status">
            {away !== null && <strong className="block">{t("desk.field.distance", { m: away.toLocaleString() })}</strong>}
            <span className="text-sm text-muted">{t("desk.field.accuracy", { m: place.accuracy })}</span>
          </p>
        ) : gps.state === "skipped" ? (
          <p className="text-base text-muted">{t("desk.field.locationSkipped")}</p>
        ) : null}
        {gps.state === "failed" && <p role="alert" className="text-sm text-danger">{t("desk.field.locationFailed")}</p>}
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <button type="button" onClick={locate} disabled={gps.state === "locating"} className="btn-secondary btn-lg flex items-center justify-center gap-2">
            <LocateFixed size={22} aria-hidden />{gps.state === "locating" ? t("desk.field.locating") : t("desk.field.useLocation")}
          </button>
          <button type="button" onClick={() => setGps({ state: "skipped" })} className="btn-ghost btn-lg">{t("desk.field.skipLocation")}</button>
        </div>
      </div>

      <div className="space-y-2">
        <label htmlFor={`field-note-${c.code}`} className="block text-base font-bold">{t("desk.field.note")}</label>
        <textarea id={`field-note-${c.code}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} className="input min-h-24 w-full text-base" placeholder={t("desk.field.notePlaceholder")} />
      </div>

      {error && <p role="alert" className="rounded-[12px] bg-danger-soft p-3 text-base text-danger">{error}</p>}
      {saved && <p role="status" className="rounded-[12px] bg-success-soft p-3 text-base text-success">{t("desk.field.saved")}</p>}
      <button type="submit" disabled={sending} className="btn-primary btn-lg flex w-full items-center justify-center gap-2">
        {failed && !sending && <RotateCcw size={20} aria-hidden />}
        {sending ? t("desk.field.saving") : failed ? t("desk.field.retry") : t("desk.field.save")}
      </button>
    </form>
  );
}
