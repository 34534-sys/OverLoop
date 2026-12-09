"use client";

import { useEffect, useState } from "react";
import { api, getToken } from "@/lib/client-api";
import { apiBase } from "@/lib/api-base";
import { intlLocale, type TKey } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";

type Readiness = {
  status: "collecting_data";
  counts: { consented_reports: number; usable_photo_reports: number; usable_text_reports: number;
    usable_satellite_pairs: number; satellite_positive_pairs: number; satellite_negative_pairs: number;
    reviewed_confirmed_cases: number; reviewed_ruled_out_cases: number;
    reviewed_uncertain_cases: number };
  minimums: { photo_per_class: number; text_per_class: number; satellite_per_binary_class: number; fusion_per_class: number };
  note: string;
};

const API = apiBase(process.env.NEXT_PUBLIC_API_URL);
const EXPORTS: [TKey, string, string][] = [
  ["training.exportPhotos", "/admin/training/export", "overloop-training.jsonl"],
  ["training.exportText", "/admin/training/text", "overloop-text-labels.jsonl"],
  ["training.exportSatellite", "/admin/training/satellite", "overloop-satellite-labels.jsonl"],
];

/** Admin-only collection status. Counts are not model metrics or a claim of readiness. */
export function TrainingReadiness() {
  const { t, locale } = useI18n();
  const [data, setData] = useState<Readiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { api<Readiness>("/admin/training/readiness").then(setData, (e: Error) => setError(e.message)); }, []);

  const download = async (path: string, filename: string) => {
    setBusy(path);
    setError(null);
    try {
      const token = await getToken();
      const res = await fetch(`${API}/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new Error(t("training.exportFailed"));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("training.exportFailed"));
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <p role="alert" className="card p-4 text-danger">{error}</p>;
  if (!data) return <div className="h-32 animate-pulse rounded-xl bg-surface-2" />;
  const items = [
    [t("training.consented"), data.counts.consented_reports],
    [t("training.photos"), data.counts.usable_photo_reports],
    [t("training.texts"), data.counts.usable_text_reports],
    [t("training.satPairs"), data.counts.usable_satellite_pairs],
    [t("training.satPositive"), data.counts.satellite_positive_pairs],
    [t("training.satNegative"), data.counts.satellite_negative_pairs],
    [t("training.confirmed"), data.counts.reviewed_confirmed_cases],
    [t("training.ruledOut"), data.counts.reviewed_ruled_out_cases],
  ] as const;
  return <section className="space-y-4">
    <div className="card space-y-2 p-5">
      <h2 className="text-xl font-bold">{t("training.title")}</h2>
      <p className="text-base">{t("training.status")}</p>
      <p className="text-sm text-muted">{data.note}</p>
    </div>
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map(([label, count]) => <div key={label} className="card p-4"><dt className="text-sm text-muted">{label}</dt><dd className="text-2xl font-bold tabular-nums">{count.toLocaleString(intlLocale(locale))}</dd></div>)}
    </dl>
    <p className="text-sm text-muted">{t("training.minimums", { photo: data.minimums.photo_per_class, text: data.minimums.text_per_class,
      satellite: data.minimums.satellite_per_binary_class, fusion: data.minimums.fusion_per_class })}</p>
    <div className="card space-y-3 p-5">
      <h3 className="text-lg font-bold">{t("training.exportTitle")}</h3>
      <div className="flex flex-wrap gap-2">{EXPORTS.map(([label, path, filename]) =>
        <button key={path} type="button" className="btn-ghost" disabled={busy !== null} onClick={() => download(path, filename)}>{busy === path ? t("training.exporting") : t(label)}</button>)}</div>
      <p className="text-sm text-muted">{t("training.exportNote")}</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  </section>;
}
