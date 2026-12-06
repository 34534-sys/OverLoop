"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";

type Result = {
  smoke_probability: number;
  fire_probability: number;
  waste_pile_probability: number;
  model: string;
  scope: string;
};

export function FireSmokeCheck() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function analyze() {
    if (!file) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const body = new FormData();
      body.append("image", file);
      setResult(await api<Result>("/fire-smoke", { method: "POST", body }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "วิเคราะห์ภาพไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <label className="block space-y-2 text-sm font-medium text-slate-800">
        <span>เลือกภาพ (ไม่เกิน 5 MB)</span>
        <input type="file" accept="image/jpeg,image/png" onChange={(event) => {
          setFile(event.target.files?.[0] ?? null);
          setResult(null);
          setError("");
        }} className="block w-full text-sm" />
      </label>
      <button type="button" disabled={!file || busy || (file?.size ?? 0) > 5 * 1024 * 1024}
        onClick={analyze} className="rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">
        {busy ? "กำลังวิเคราะห์..." : "ตรวจภาพ"}
      </button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {result && <div role="status" className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-800">
        <p>พบสัญญาณควัน: {(result.smoke_probability * 100).toFixed(1)}%</p>
        <p>พบสัญญาณไฟ: {(result.fire_probability * 100).toFixed(1)}%</p>
        <p>พบกองขยะ: {(result.waste_pile_probability * 100).toFixed(1)}%</p>
      </div>}
      <p className="text-xs text-slate-600">ผลนี้ประเมินจากภาพเท่านั้น ไม่ระบุสาเหตุของควันหรือไฟ ไม่ยืนยันว่ามีการเผาขยะ และไม่ใช่ผลสรุปคดี</p>
    </div>
  );
}
