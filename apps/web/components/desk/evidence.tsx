"use client";

import type { AirEvidence, RiskReason, ShadowScore, SignalView } from "@/lib/types";
import { SatelliteLabel } from "./satellite-label";
import { intlLocale, type Locale, type TKey } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";

const fmt = (iso: string, locale: Locale) => new Date(iso).toLocaleString(intlLocale(locale), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Score breakdown: which reasons add how many points. */
export function Reasons({ reasons }: { reasons: RiskReason[] }) {
  const { t } = useI18n();
  const max = Math.max(...reasons.map((r) => r.points), 1);
  return (
    <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4">
      <h2 className="text-lg font-bold">{t("desk.whyListed")}</h2>
      <ul className="space-y-3">
        {reasons.map((r) => (
          <li key={r.kind} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3"><strong>{r.label}</strong><span className="font-bold tabular-nums">{r.points}</span></div>
            <span className="block h-2.5 overflow-hidden rounded-full bg-surface-2" aria-hidden><span className="block h-full rounded-full bg-signal" style={{ width: `${(r.points / max) * 100}%` }} /></span>
            <p className="text-sm text-muted">{r.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const COMPASS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
const compass = (deg: number): TKey => `desk.compass.${COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]}`;

/** What an air spike rests on: one station's night reading, its usual level, and the wind. */
function AirBox({ air }: { air: AirEvidence }) {
  const { t } = useI18n();
  return (
    <div className="mt-2 rounded-[10px] border border-line bg-surface-2 p-3 text-sm">
      <p className="font-semibold">{t("desk.airStation", { name: air.station_name, id: air.station_id, pm: air.pm25.toFixed(1) })}</p>
      <p>{t("desk.airUsual", { median: air.median.toFixed(1), ratio: air.ratio.toFixed(1), z: air.z.toFixed(1), days: air.history_days })}</p>
      <p>{t("desk.airWind", { from: t(compass(air.wind_from_deg)), deg: Math.round(air.wind_from_deg), speed: air.wind_speed_ms.toFixed(1), bearing: t(compass(air.bearing_deg)) })}</p>
      {air.location_precision !== "exact" && <p>{t("desk.airApprox")}</p>}
      <p className="text-muted">{t("desk.airCaution")}</p>
    </div>
  );
}

/** Every signal behind the score, newest first, with its source. */
export function Evidence({ signals }: { signals: SignalView[] }) {
  const { t, locale } = useI18n();
  return (
    <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4">
      <h2 className="text-lg font-bold">{t("desk.timeline")}</h2>
      <ol className="space-y-3">
        {signals.map((s) => (
          <li key={s.id} className="grid grid-cols-[110px_1fr] gap-3 text-base">
            <span className="text-right text-sm text-muted">{fmt(s.occurred_at, locale)}</span>
            <span>
              <strong className="block">{s.label}{s.night ? t("desk.night") : ""}</strong>
              <span className="text-sm text-muted">{s.reason}{!s.air && s.distance_m !== null && s.distance_m >= 0 ? t("desk.distance", { m: Math.round(s.distance_m) }) : ""}</span>
              {s.model && <span className="block text-sm text-brand">{t("desk.source", { model: s.model })}</span>}
              {s.satellite && <div className="mt-2 rounded-[10px] border border-line bg-surface-2 p-3 text-sm">
                <p className="font-semibold">{t("desk.satBeforeAfter", { index: s.satellite.index, delta: s.satellite.delta.toFixed(3) })}</p>
                <p>{t("desk.satResolution", { m: s.satellite.resolution_m, pct: Math.round(s.satellite.cloud_cover * 100) })}</p>
                {s.satellite.before_preview && s.satellite.after_preview &&
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <figure><img className="aspect-square w-full rounded-lg object-cover" alt={t("desk.satBeforeAlt")} src={`data:image/jpeg;base64,${s.satellite.before_preview}`} /><figcaption>{t("desk.satBefore")}</figcaption></figure>
                    <figure><img className="aspect-square w-full rounded-lg object-cover" alt={t("desk.satAfterAlt")} src={`data:image/jpeg;base64,${s.satellite.after_preview}`} /><figcaption>{t("desk.satAfter")}</figcaption></figure>
                  </div>}
                <p className="text-muted">{t("desk.satCaution")}</p>
                <div className="mt-1 flex flex-wrap gap-3">
                  <a className="text-brand underline" href={`https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/${encodeURIComponent(s.satellite.before_id)}`} target="_blank" rel="noopener noreferrer">{t("desk.satBeforeData")}</a>
                  <a className="text-brand underline" href={`https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/${encodeURIComponent(s.satellite.after_id)}`} target="_blank" rel="noopener noreferrer">{t("desk.satAfterData")}</a>
                </div>
              </div>}
              {s.satellite && <SatelliteLabel signalId={s.id} />}
              {s.air && <AirBox air={s.air} />}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

const INPUTS = ["photos", "text", "satellite", "signals"];

const signedPoints = (delta: number) => {
  const n = Math.round(delta * 100);
  return n === 0 ? "0" : n > 0 ? `+${n}` : `−${-n}`;
};

/** Offline multimodal score in shadow mode: shown for comparison, never used to order the queue. */
export function ShadowScoreBox({ score }: { score?: ShadowScore | null }) {
  const { t } = useI18n();
  if (!score) return null;
  return (
    <section aria-labelledby="shadow-score-title" className="space-y-2 rounded-[16px] border border-dashed border-line bg-surface-2 p-4 text-base print:hidden">
      <h2 id="shadow-score-title" className="text-lg font-bold">{t("desk.shadowTitle")}</h2>
      <p className="flex flex-wrap items-baseline gap-2">
        <strong className="text-2xl tabular-nums">{Math.round(score.p_confirmed * 100)}%</strong>
        <span className="text-muted">{t("desk.shadowChance")}</span>
      </p>
      {score.reasons?.length > 0 && (
        <ul className="space-y-1">
          {score.reasons.map((r) => (
            <li key={r.modality} className="flex justify-between gap-3">
              <span>{r.label}</span>
              <span className="tabular-nums">{signedPoints(r.delta)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">{t("desk.shadowInputs", { list: score.inputs_present.map((i) => (INPUTS.includes(i) ? t(`desk.inputs.${i}` as TKey) : i)).join(" · "), model: score.model_version })}</p>
      <p className="text-sm text-muted">{t("desk.shadowNote")}</p>
    </section>
  );
}
