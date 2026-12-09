"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { markSeen } from "@/lib/use-new-counts";
import { apiBase } from "@/lib/api-base";
import { api, getToken } from "@/lib/client-api";
import { targetHref } from "@/lib/desk";
import { intlLocale, type TKey } from "@/lib/i18n";
import { useI18n, useT } from "@/lib/i18n/client";
import type { OfficerReport } from "@/lib/types";
import { PhotoLabel } from "./photo-label";
import { TextLabel } from "./text-label";

const API = apiBase(process.env.NEXT_PUBLIC_API_URL);
const QUALITY = ["usable", "dark", "bright", "blurry", "too_small", "invalid", "unknown"];

/** A private report photo: fetched with the officer's token, never a public URL. */
function ReportPhoto({ code, n }: { code: string; n: number }) {
  const t = useT();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoke: string | null = null;
    (async () => {
      const token = await getToken();
      const res = await fetch(`${API}/api/v1/radar/reports/${code}/photos/${n}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) return;
      revoke = URL.createObjectURL(await res.blob());
      setUrl(revoke);
    })().catch(() => {});
    return () => { if (revoke) URL.revokeObjectURL(revoke); };
  }, [code, n]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={t("reports.photoAlt", { n, code })} className="h-24 w-32 rounded-[10px] object-cover" /> : <span className="block h-24 w-32 animate-pulse rounded-[10px] bg-surface-2" />;
}

export function ReportsList() {
  const { t, locale } = useI18n();
  const quality = (q: string | undefined) => t(`reports.quality.${QUALITY.includes(q ?? "") ? q : "unknown"}` as TKey);
  const [reports, setReports] = useState<OfficerReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ reports: OfficerReport[] }>("/radar/reports").then((r) => setReports(r.reports), (e: Error) => setError(e.message));
    void markSeen("reports"); // opening the list clears its "ใหม่" badge
  }, []);
  if (error) return <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>;
  if (!reports) return <div className="h-64 animate-pulse rounded-[20px] bg-surface-2" />;
  if (reports.length === 0) return <p className="card p-6 text-center text-base text-muted" role="status">{t("reports.empty")}</p>;
  return (
    <ul className="space-y-3">
      {reports.map((r) => (
        <li key={r.code} className="space-y-2 rounded-[14px] border border-line bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <strong className="text-base">{r.kind_label}{r.merged ? t("reports.merged") : ""}</strong>
            <span className="text-sm text-muted">{new Date(r.created_at).toLocaleString(intlLocale(locale), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
          </div>
          <p className="text-sm text-muted">{t("reports.place", { sub: r.subdistrict, district: r.district })} · {r.anonymous ? t("reports.anonymous") : t("reports.named")} · <span className="mono-code">{r.code}</span>{r.accuracy_m !== null ? t("reports.accuracy", { m: r.accuracy_m }) : t("reports.pinned")}</p>
          {r.story && <p className="text-base">{r.story}</p>}
          {r.photo_count > 0 && <div className="flex flex-wrap gap-2">{Array.from({ length: r.photo_count }, (_, i) => <div key={i} className="space-y-1"><ReportPhoto code={r.code} n={i + 1} /><span className="block text-xs text-muted">{t("reports.photoQuality", { q: quality(r.photo_quality?.[i]) })}</span></div>)}</div>}
          {r.photo_count > 0 && <PhotoLabel code={r.code} />}
          {r.training_consent && r.story && <TextLabel code={r.code} story={r.story} />}
          <div className="flex flex-wrap gap-3 text-base">
            <a href={`https://www.google.com/maps?q=${r.lat},${r.lng}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand underline-offset-4 hover:underline">{t("reports.openMap")}</a>
            {r.target_key && <Link href={targetHref(r.target_key)} className="font-semibold text-brand underline-offset-4 hover:underline">{t("reports.seeOnRadar")}</Link>}
          </div>
        </li>
      ))}
    </ul>
  );
}
