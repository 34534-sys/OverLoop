"use client";

import { useEffect, useState } from "react";
import { api, getToken } from "@/lib/client-api";
import { apiBase } from "@/lib/api-base";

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
const EXPORTS: [string, string, string][] = [
  ["ภาพและสัญญาณ", "/admin/training/export", "overloop-training.jsonl"],
  ["ข้อความที่ตรวจแล้ว", "/admin/training/text", "overloop-text-labels.jsonl"],
  ["ภาพดาวเทียมที่ตรวจแล้ว", "/admin/training/satellite", "overloop-satellite-labels.jsonl"],
];

/** Admin-only collection status. Counts are not model metrics or a claim of readiness. */
export function TrainingReadiness() {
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
      if (!res.ok) throw new Error("ส่งออกข้อมูลไม่สำเร็จ");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ส่งออกข้อมูลไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <p role="alert" className="card p-4 text-danger">{error}</p>;
  if (!data) return <div className="h-32 animate-pulse rounded-xl bg-surface-2" />;
  const items = [
    ["รายงานที่ยินยอมให้ฝึก", data.counts.consented_reports],
    ["รายงานภาพที่ติดป้ายใช้ได้", data.counts.usable_photo_reports],
    ["ข้อความที่เจ้าหน้าที่ตรวจแล้ว", data.counts.usable_text_reports],
    ["ภาพดาวเทียมคู่ที่ตรวจแล้ว", data.counts.usable_satellite_pairs],
    ["ดาวเทียม: พบการเปลี่ยนแปลง", data.counts.satellite_positive_pairs],
    ["ดาวเทียม: ไม่เห็นการเปลี่ยนแปลง", data.counts.satellite_negative_pairs],
    ["เคสทบทวนว่ายืนยัน", data.counts.reviewed_confirmed_cases],
    ["เคสทบทวนว่าไม่ใช่เหตุ", data.counts.reviewed_ruled_out_cases],
  ] as const;
  return <section className="space-y-4">
    <div className="card space-y-2 p-5">
      <h2 className="text-xl font-bold">ข้อมูลสำหรับฝึก AI</h2>
      <p className="text-base">สถานะ: กำลังเก็บและตรวจข้อมูล ยังไม่มีหลักฐานว่าโมเดลฝึกเสร็จหรือพร้อมใช้</p>
      <p className="text-sm text-muted">{data.note}</p>
    </div>
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map(([label, count]) => <div key={label} className="card p-4"><dt className="text-sm text-muted">{label}</dt><dd className="text-2xl font-bold tabular-nums">{count.toLocaleString("th-TH")}</dd></div>)}
    </dl>
    <p className="text-sm text-muted">เกณฑ์ขั้นต่ำหลังแยกชุด: ภาพ {data.minimums.photo_per_class} ต่อป้าย, ข้อความ {data.minimums.text_per_class} ต่อชนิด,
      ดาวเทียม {data.minimums.satellite_per_binary_class} ต่อกลุ่ม, เคสทบทวน {data.minimums.fusion_per_class} ต่อกลุ่ม</p>
    <div className="card space-y-3 p-5">
      <h3 className="text-lg font-bold">ส่งออกข้อมูลที่ตรวจแล้ว</h3>
      <div className="flex flex-wrap gap-2">{EXPORTS.map(([label, path, filename]) =>
        <button key={path} type="button" className="btn-ghost" disabled={busy !== null} onClick={() => download(path, filename)}>{busy === path ? "กำลังส่งออก…" : label}</button>)}</div>
      <p className="text-sm text-muted">ไฟล์นี้สำหรับเครื่องฝึกที่ได้รับอนุญาตเท่านั้น ภาพและพิกัดต้องเก็บในที่ควบคุมสิทธิ์</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  </section>;
}
