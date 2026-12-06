"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";

const VISIBLE: [string, string][] = [
  ["smoke", "ควัน"], ["fire", "ไฟ"], ["waste_pile", "กองขยะ"], ["chemical_drums", "ถังสารเคมี"],
  ["ewaste", "ซากเครื่องใช้ไฟฟ้า"], ["truck", "รถขนขยะ"], ["ground_change", "พื้นดินถูกขุด/เปลี่ยน"],
];
const QUALITY: [string, string][] = [["usable", "ใช้ได้"], ["blurry", "เบลอ"], ["dark", "มืด"], ["unusable", "ใช้ไม่ได้"]];
const ALONE: [string, string][] = [["none", "ไม่เห็นสิ่งผิดปกติ"], ["unclear", "ดูไม่ออก"]];

/**
 * What an officer sees in the photos (label schema v1). This is not the inspection result:
 * a photo can show smoke while the inspection later finds nothing, and vice versa.
 */
export function PhotoLabel({ code }: { code: string }) {
  const [visible, setVisible] = useState<string[]>([]);
  const [quality, setQuality] = useState("usable");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const toggle = (v: string) => {
    setState("idle");
    setVisible((cur) => {
      if (v === "none" || v === "unclear") return cur.includes(v) ? [] : [v];
      const base = cur.filter((x) => x !== "none" && x !== "unclear");
      return base.includes(v) ? base.filter((x) => x !== v) : [...base, v];
    });
  };

  const save = async () => {
    setState("saving");
    setError(null);
    try {
      await api(`/radar/reports/${code}/annotation`, { method: "POST", body: JSON.stringify({ visible, quality }) });
      setState("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
      setState("idle");
    }
  };

  const chip = ([v, label]: [string, string]) => (
    <label key={v} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border px-3 text-base ${visible.includes(v) ? "border-brand bg-brand-soft font-semibold text-brand-strong" : "border-line"}`}>
      <input type="checkbox" checked={visible.includes(v)} onChange={() => toggle(v)} className="h-5 w-5 accent-[var(--brand)]" />{label}
    </label>
  );

  return (
    <fieldset className="space-y-2 rounded-[12px] bg-surface-2 p-3">
      <legend className="text-sm font-semibold text-muted">ป้ายกำกับสำหรับฝึก AI: ในรูปเห็นอะไร</legend>
      <div className="flex flex-wrap gap-2">{VISIBLE.map(chip)}</div>
      <div className="flex flex-wrap gap-2">{ALONE.map(chip)}</div>
      <label className="flex flex-wrap items-center gap-2 text-base">
        <span className="text-sm font-semibold text-muted">คุณภาพรูป</span>
        <select value={quality} onChange={(e) => { setQuality(e.target.value); setState("idle"); }} className="input w-auto min-w-36">
          {QUALITY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <div className="flex items-center gap-3">
        <button type="button" disabled={visible.length === 0 || state === "saving"} onClick={save} className="btn-primary">บันทึกป้ายกำกับ</button>
        {state === "saved" && <span role="status" className="text-base text-success">บันทึกแล้ว</span>}
      </div>
      {error && <p role="alert" className="text-base text-danger">{error}</p>}
    </fieldset>
  );
}
