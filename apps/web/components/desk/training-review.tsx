"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";

/** Independent admin adjudication for supervised ranking; inspection status alone is insufficient. */
export function TrainingReview({ code }: { code: string }) {
  const [label, setLabel] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/radar/cases/${encodeURIComponent(code)}/training-review`, {
        method: "POST", body: JSON.stringify({ label, reason }),
      });
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "บันทึกผลทบทวนไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4 print:hidden">
    <h2 className="text-lg font-bold">ทบทวนป้ายกำกับสำหรับฝึก AI</h2>
    <p className="text-sm text-muted">ผล “ลงตรวจแล้วไม่พบ” ไม่ได้แปลว่าเหตุการณ์ก่อนหน้าปลอดภัย ต้องดูหลักฐานและระบุเหตุผลแยกต่างหาก</p>
    <select aria-label="ผลทบทวนสำหรับฝึก AI" className="input w-full" value={label}
      onChange={(e) => { setLabel(e.target.value); setSaved(false); }}>
      <option value="">เลือกผลทบทวน</option>
      <option value="confirmed">ยืนยันว่ามีเหตุจากหลักฐาน</option>
      <option value="ruled_out">หลักฐานเพียงพอว่าไม่ใช่เหตุ</option>
      <option value="uncertain">ยังสรุปไม่ได้</option>
    </select>
    <textarea aria-label="เหตุผลพร้อมหลักฐานประกอบ" className="input min-h-24 w-full" maxLength={2000} value={reason}
      onChange={(e) => { setReason(e.target.value); setSaved(false); }} placeholder="อ้างหลักฐานที่ใช้ทบทวน อย่างน้อย 20 ตัวอักษร" />
    <button type="button" className="btn-primary" disabled={busy || !label || reason.trim().length < 20} onClick={save}>บันทึกผลทบทวน</button>
    {saved && <p role="status" className="text-sm text-success">บันทึกผลทบทวนแล้ว</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </section>;
}
