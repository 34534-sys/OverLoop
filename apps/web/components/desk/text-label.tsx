"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";

const CATEGORIES: [string, string][] = [["burning", "การเผา/ควัน"], ["dumping", "ทิ้งกองวัสดุ"],
  ["truck", "รถขนส่ง"], ["smell", "กลิ่น/มลพิษ"], ["unrelated", "ไม่เกี่ยวข้อง"], ["unclear", "สรุปจากข้อความไม่ได้"]];
const QUALITIES: [string, string][] = [["usable", "ใช้ฝึกได้"], ["ambiguous", "กำกวม"], ["unusable", "ใช้ไม่ได้"]];

/** Officers explicitly review and redact a consented narrative before it enters a training export. */
export function TextLabel({ code, story }: { code: string; story: string }) {
  const [text, setText] = useState(story);
  const [category, setCategory] = useState("");
  const [quality, setQuality] = useState("usable");
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setState("saving");
    setError(null);
    try {
      await api(`/radar/reports/${encodeURIComponent(code)}/text-annotation`, {
        method: "POST", body: JSON.stringify({ text, category, quality, redaction_confirmed: confirmed }),
      });
      setState("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
      setState("idle");
    }
  };

  return <fieldset className="space-y-2 rounded-[12px] bg-surface-2 p-3">
    <legend className="text-sm font-semibold text-muted">ป้ายกำกับข้อความสำหรับฝึก AI</legend>
    <label className="block text-sm font-semibold">ข้อความหลังลบข้อมูลส่วนบุคคล
      <textarea value={text} maxLength={1000} rows={3} className="input mt-1 w-full" aria-label="ข้อความสำหรับฝึก AI"
        onChange={(e) => { setText(e.target.value); setState("idle"); }} />
    </label>
    <div className="flex flex-wrap gap-2">
      <select className="input min-w-44" aria-label="ชนิดเหตุจากข้อความ" value={category}
        onChange={(e) => { setCategory(e.target.value); setState("idle"); }}>
        <option value="">เลือกชนิดเหตุ</option>
        {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <select className="input min-w-36" aria-label="คุณภาพข้อความ" value={quality}
        onChange={(e) => { setQuality(e.target.value); setState("idle"); }}>
        {QUALITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} className="mt-1 h-5 w-5"
      onChange={(e) => { setConfirmed(e.target.checked); setState("idle"); }} />ตรวจแล้วว่าไม่มีชื่อ เบอร์โทร ที่อยู่ เลขทะเบียน หรือข้อมูลที่ระบุตัวบุคคลได้</label>
    <div className="flex items-center gap-3"><button type="button" className="btn-primary" disabled={!category || !confirmed || text.trim().length < 10 || state === "saving"}
      onClick={save}>บันทึกข้อความสำหรับฝึก</button>{state === "saved" && <span role="status" className="text-sm text-success">บันทึกแล้ว</span>}</div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </fieldset>;
}
