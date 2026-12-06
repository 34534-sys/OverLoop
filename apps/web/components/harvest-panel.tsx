"use client";

import { useState } from "react";
import { Wrench } from "lucide-react";
import { api, ApiError } from "@/lib/client-api";
import type { RubricPart } from "@/lib/integrity";
import type { PartView } from "@/lib/parts";

/** Tick the parts physically removed from a device; each gets its own IT tag. */
export function HarvestPanel({
  deviceCode,
  parts,
  defaults,
  onDone,
}: {
  deviceCode: string;
  parts: RubricPart[];
  defaults: string[];
  onDone: (created: PartView[]) => void;
}) {
  const salvageable = parts.filter((p) => p.salvageable);
  const [picked, setPicked] = useState<string[]>(defaults.filter((d) => salvageable.some((p) => p.id === d)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const ordered = salvageable.map((p) => p.id).filter((id) => picked.includes(id));
      const r = await api<{ parts: PartView[] }>(`/staff/items/${encodeURIComponent(deviceCode)}/harvest`, {
        method: "POST",
        body: JSON.stringify({ parts: ordered }),
      });
      onDone(r.parts);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ถอดชิ้นส่วนไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  if (salvageable.length === 0) return <p className="text-sm text-muted">อุปกรณ์ประเภทนี้ไม่มีชิ้นส่วนที่ถอดไปใช้ต่อได้</p>;
  return (
    <div className="space-y-3">
      <ul className="grid gap-2 sm:grid-cols-2">
        {salvageable.map((p) => (
          <li key={p.id}>
            <label className={`flex cursor-pointer items-center gap-3 rounded-[10px] border p-3 text-sm ${picked.includes(p.id) ? "border-brand bg-brand-soft" : "border-line"}`}>
              <input type="checkbox" checked={picked.includes(p.id)} aria-label={p.label_th}
                onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, p.id] : cur.filter((x) => x !== p.id)))} />
              <span className="flex-1">{p.label_th}</span>
              {p.stores_data && <span className="badge-warn">ต้องล้างข้อมูล</span>}
            </label>
          </li>
        ))}
      </ul>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <button type="button" className="btn-primary w-full" disabled={busy || picked.length === 0} onClick={submit}>
        <Wrench size={16} aria-hidden /> {busy ? "กำลังบันทึก…" : `ถอด ${picked.length} ชิ้น และพิมพ์ป้าย`}
      </button>
    </div>
  );
}
