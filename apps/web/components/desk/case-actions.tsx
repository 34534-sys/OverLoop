"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { ACTION_LABEL, NEXT_STATUS } from "@/lib/desk";
import type { CaseStatus, RadarCase } from "@/lib/types";

/** Record the next step of an inspection. Only the steps the workflow allows are offered. */
export function CaseActions({ code, status, onChange }: { code: string; status: CaseStatus; onChange: (c: RadarCase) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = NEXT_STATUS[status];
  if (next.length === 0) return <p className="rounded-[12px] bg-surface-2 p-3 text-base text-muted">ปิดเคสแล้ว ประวัติด้านล่างแก้ไขย้อนหลังไม่ได้</p>;

  const act = async (to: CaseStatus) => {
    setBusy(true);
    setError(null);
    try {
      const c = await api<RadarCase>(`/radar/cases/${code}/events`, { method: "POST", body: JSON.stringify({ status: to, note: note.trim() }) });
      setNote("");
      onChange(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className={`grid gap-2 ${next.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {next.map((to) => (
          <button key={to} type="button" disabled={busy} onClick={() => act(to)}
            className={to === "found" ? "btn-signal btn-lg" : to === "inspecting" ? "btn-primary btn-lg" : "btn-ghost btn-lg"}>{ACTION_LABEL[to]}</button>
        ))}
      </div>
      <label htmlFor="case-note" className="block text-sm font-semibold text-muted">บันทึกจากการลงพื้นที่</label>
      <textarea id="case-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} className="input min-h-24" placeholder="สิ่งที่เห็น สิ่งที่สั่งการ เลขหนังสือ" />
      <p className="text-sm text-muted">ถ้าบันทึกว่า “ไม่พบ” หลักฐานก่อนหน้าจะมีน้ำหนักลดลง แต่ถ้ามีหลักฐานใหม่เข้ามา จุดนี้จะกลับขึ้นรายการ</p>
      {error && <p role="alert" className="rounded-[12px] bg-danger-soft p-3 text-base text-danger">{error}</p>}
    </div>
  );
}
