"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiBase } from "@/lib/api-base";
import { api, getToken } from "@/lib/client-api";
import { targetHref } from "@/lib/desk";
import type { OfficerReport } from "@/lib/types";
import { PhotoLabel } from "./photo-label";
import { TextLabel } from "./text-label";

const API = apiBase(process.env.NEXT_PUBLIC_API_URL);
const qualityLabel: Record<string, string> = { usable: "ใช้ได้", dark: "มืด", bright: "สว่างจ้า", blurry: "เบลอ", too_small: "ขนาดเล็ก", invalid: "ตรวจไม่ได้", unknown: "ยังไม่ได้ตรวจ" };

/** A private report photo: fetched with the officer's token, never a public URL. */
function ReportPhoto({ code, n }: { code: string; n: number }) {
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
  return url ? <img src={url} alt={`รูปที่ ${n} ของ ${code}`} className="h-24 w-32 rounded-[10px] object-cover" /> : <span className="block h-24 w-32 animate-pulse rounded-[10px] bg-surface-2" />;
}

export function ReportsList() {
  const [reports, setReports] = useState<OfficerReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<{ reports: OfficerReport[] }>("/radar/reports").then((r) => setReports(r.reports), (e: Error) => setError(e.message)); }, []);
  if (error) return <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>;
  if (!reports) return <div className="h-64 animate-pulse rounded-[20px] bg-surface-2" />;
  if (reports.length === 0) return <p className="card p-6 text-center text-base text-muted" role="status">ยังไม่มีเรื่องแจ้งในพื้นที่ของคุณ</p>;
  return (
    <ul className="space-y-3">
      {reports.map((r) => (
        <li key={r.code} className="space-y-2 rounded-[14px] border border-line bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <strong className="text-base">{r.kind_label}{r.merged ? " · รวมกับเรื่องใกล้กัน" : ""}</strong>
            <span className="text-sm text-muted">{new Date(r.created_at).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
          </div>
          <p className="text-sm text-muted">ต.{r.subdistrict} อ.{r.district} · {r.anonymous ? "ไม่เปิดเผยชื่อ" : "ผู้แจ้งเปิดเผยตัว"} · <span className="mono-code">{r.code}</span>{r.accuracy_m !== null ? ` · ±${r.accuracy_m} ม.` : " · ปักหมุดเอง"}</p>
          {r.story && <p className="text-base">{r.story}</p>}
          {r.photo_count > 0 && <div className="flex flex-wrap gap-2">{Array.from({ length: r.photo_count }, (_, i) => <div key={i} className="space-y-1"><ReportPhoto code={r.code} n={i + 1} /><span className="block text-xs text-muted">คุณภาพรูป: {qualityLabel[r.photo_quality?.[i] ?? "unknown"] ?? "ยังไม่ได้ตรวจ"}</span></div>)}</div>}
          {r.photo_count > 0 && <PhotoLabel code={r.code} />}
          {r.training_consent && r.story && <TextLabel code={r.code} story={r.story} />}
          <div className="flex flex-wrap gap-3 text-base">
            <a href={`https://www.google.com/maps?q=${r.lat},${r.lng}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand underline-offset-4 hover:underline">เปิดตำแหน่งในแผนที่</a>
            {r.target_key && <Link href={targetHref(r.target_key)} className="font-semibold text-brand underline-offset-4 hover:underline">ดูจุดนี้บนเรดาร์</Link>}
          </div>
        </li>
      ))}
    </ul>
  );
}
