"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";

const VISIBLE: [string, string][] = [
  ["burn_scar", "รอยไหม้"], ["bare_soil", "พื้นดินโล่ง"], ["vegetation_loss", "พืชพรรณลดลง"],
  ["water_change", "แหล่งน้ำเปลี่ยน"], ["no_clear_change", "ไม่เห็นการเปลี่ยนแปลงชัด"], ["unclear", "ดูไม่ออก"],
];
const QUALITY: [string, string][] = [["usable", "ใช้ได้"], ["cloudy", "เมฆบัง"], ["misaligned", "ภาพเหลื่อม"], ["unusable", "ใช้ไม่ได้"]];

/** Human visual label for future satellite model training, separate from an inspection outcome. */
export function SatelliteLabel({ signalId }: { signalId: string }) {
  const [visible, setVisible] = useState("");
  const [quality, setQuality] = useState("usable");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setState("saving");
    setError(null);
    try {
      await api(`/radar/signals/${encodeURIComponent(signalId)}/annotation`, {
        method: "POST", body: JSON.stringify({ visible, quality }),
      });
      setState("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
      setState("idle");
    }
  };

  return <fieldset className="mt-2 space-y-2 border-t border-line pt-2 print:hidden">
    <legend className="text-sm font-semibold">เจ้าหน้าที่เห็นอะไรในภาพ · สำหรับฝึก AI</legend>
    <div className="flex flex-wrap gap-2">
      <select aria-label="สิ่งที่เห็นในภาพดาวเทียม" className="input min-w-48" value={visible}
        onChange={(e) => { setVisible(e.target.value); setState("idle"); }}>
        <option value="">เลือกสิ่งที่เห็น</option>
        {VISIBLE.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <select aria-label="คุณภาพภาพดาวเทียม" className="input min-w-36" value={quality}
        onChange={(e) => { setQuality(e.target.value); setState("idle"); }}>
        {QUALITY.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button type="button" className="btn-primary" disabled={!visible || state === "saving"} onClick={save}>บันทึกป้ายกำกับ</button>
    </div>
    {state === "saved" && <p role="status" className="text-sm text-success">บันทึกแล้ว</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </fieldset>;
}
