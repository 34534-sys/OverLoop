"use client";

import { lotStats, StatRow } from "./stat-row";
import { TriangleAlert } from "lucide-react";
import { StatusBadge, StreamBadge } from "./lot-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { formatDate, formatKg, nf } from "@/lib/format";
import { getPosition, STREAM, withinTolerance } from "@/lib/lots";
import type { Lot, LotSummary } from "@/lib/types";
import { RequireRole } from "./require-role";

export function StaffLots() {
  return <RequireRole roles={["staff", "admin"]}>{() => <LotsBoard />}</RequireRole>;
}

function LotsBoard() {
  const [data, setData] = useState<{ open: LotSummary[]; recent: LotSummary[] } | null>(null);
  const [sealing, setSealing] = useState<LotSummary | null>(null);

  const load = useCallback(() => {
    api<{ open: LotSummary[]; recent: LotSummary[] }>("/staff/lots").then(setData).catch(() => setData({ open: [], recent: [] }));
  }, []);
  useEffect(load, [load]);

  if (!data) return <div className="h-48 animate-pulse rounded-2xl bg-surface-2" />;
  const st = lotStats([...data.open, ...data.recent]);

  return (
    <div className="space-y-6">
    <StatRow items={[
      { label: "ล็อตที่เปิดอยู่", value: nf(st.open) },
      { label: "น้ำหนักรอส่ง", value: formatKg(st.openKg) },
      { label: "กำลังเดินทาง", value: nf(st.moving) },
      { label: "รอตรวจน้ำหนัก", value: nf(st.flagged), tone: st.flagged ? "warn" : undefined },
    ]} />
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section className="space-y-3">
        <h2 className="font-bold">ล็อตที่กำลังรับของ</h2>
        <p className="text-sm text-muted">
          ของที่รับเข้าเคาน์เตอร์จะเข้าล็อตอัตโนมัติ แยกสายทั่วไปกับสายอันตราย เมื่อพร้อมส่งให้ชั่งรวมแล้วกด “ปิดล็อต” เพื่อพิมพ์ Waste Tag
        </p>
        {data.open.length === 0 && (
          <div className="card p-6 text-center text-sm text-muted">ยังไม่มีล็อตที่เปิดอยู่ — รับของที่เคาน์เตอร์แล้วล็อตจะถูกสร้างให้เอง</div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {data.open.map((l) => (
            <div key={l.code} className={`card space-y-3 p-5 ${l.stream === "hazardous" ? "border-danger/40" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <StreamBadge stream={l.stream} />
                  <p className="font-mono text-lg font-bold">{l.code}</p>
                </div>
                <StatusBadge status="open" />
              </div>
              <dl className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-surface-2 p-2"><dt className="text-xs text-muted">ชิ้น</dt><dd className="text-xl font-bold">{nf(l.items_count)}</dd></div>
                <div className="rounded-xl bg-surface-2 p-2"><dt className="text-xs text-muted">น้ำหนักรวมรายการ</dt><dd className="text-xl font-bold">{formatKg(l.items_kg)}</dd></div>
              </dl>
              <button className="btn-primary w-full" disabled={l.items_count === 0} onClick={() => setSealing(l)}>
                ปิดล็อต + พิมพ์ Waste Tag
              </button>
            </div>
          ))}
        </div>
      </section>

      <aside className="space-y-3">
        <h2 className="font-bold">ล็อตล่าสุดของจุดนี้</h2>
        {data.recent.length === 0 && <p className="text-sm text-muted">ยังไม่มีล็อตที่ส่งออก</p>}
        {data.recent.map((l) => (
          <div key={l.code} className="card space-y-1 p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-semibold">{l.code}</span>
              <StatusBadge status={l.status} />
            </div>
            <p className="text-xs text-muted">
              {STREAM[l.stream].label} · {l.items_count} ชิ้น · ชั่ง {l.sealed_kg != null ? formatKg(l.sealed_kg) : "–"}
              {l.updated_at && ` · ${formatDate(l.updated_at)}`}
            </p>
            {l.flagged && <p className="flex items-center gap-1 text-xs font-semibold text-danger"><TriangleAlert size={13} aria-hidden /> น้ำหนักไม่ตรง รอผู้ดูแลตรวจสอบ</p>}
            <div className="flex gap-3 pt-1 text-xs">
              {l.status !== "cancelled" && <Link className="underline" href={`/staff/lots/${l.code}/tag`}>พิมพ์ Tag ซ้ำ</Link>}
              <Link className="underline" href={`/t/${l.code}`}>ติดตาม</Link>
            </div>
          </div>
        ))}
      </aside>

      {sealing && <SealDialog lot={sealing} onClose={() => setSealing(null)} />}
    </div>
    </div>
  );
}

function SealDialog({ lot, onClose }: { lot: LotSummary; onClose: () => void }) {
  const router = useRouter();
  const [weight, setWeight] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const w = parseFloat(weight);
  const check = w > 0 ? withinTolerance(lot.items_kg, w) : null;

  async function seal() {
    setBusy(true);
    setError(null);
    try {
      const pos = await getPosition();
      await api<Lot>(`/staff/lots/${lot.code}/seal`, {
        method: "POST",
        body: JSON.stringify({ weight_kg: w, ...(pos ?? {}) }),
      });
      router.push(`/staff/lots/${lot.code}/tag`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ปิดล็อตไม่สำเร็จ");
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/50 p-0 sm:place-items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="seal-title"
        className="w-full max-w-md space-y-4 rounded-t-3xl bg-surface p-6 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <p className="text-xs text-muted">สาย{STREAM[lot.stream].label} · {lot.items_count} ชิ้น</p>
          <h3 id="seal-title" className="text-lg font-bold">ปิดล็อต {lot.code}</h3>
        </div>
        <label className="block text-sm font-medium">
          น้ำหนักจากตาชั่ง (kg)
          <input className="input mt-1 text-2xl font-bold" inputMode="decimal" autoFocus value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="0.00" />
        </label>
        <div className="rounded-xl bg-surface-2 p-3 text-sm">
          <div className="flex justify-between"><span className="text-muted">น้ำหนักรวมจากรายการ</span><span className="font-semibold">{formatKg(lot.items_kg)}</span></div>
          {check && (
            <p className={`mt-2 font-semibold ${check.ok ? "text-brand-strong" : "text-danger"}`}>
              {check.ok ? "อยู่ในเกณฑ์" : "ต่างเกินเกณฑ์ ระบบจะแจ้งผู้ดูแลตรวจสอบ"} ({check.diff >= 0 ? "+" : ""}{nf(check.diff, 2)} kg · {check.pct >= 0 ? "+" : ""}{nf(check.pct, 1)}%)
            </p>
          )}
        </div>
        <p className="text-xs text-muted">หลังปิดล็อต ของชิ้นใหม่จะเข้าล็อตถัดไปอัตโนมัติ ระบบบันทึกตำแหน่งของเครื่องนี้ด้วยถ้าคุณอนุญาต</p>
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-ghost" onClick={onClose} disabled={busy}>ยกเลิก</button>
          <button className="btn-primary" onClick={seal} disabled={!(w > 0) || busy}>{busy ? "กำลังบันทึก…" : "ยืนยันปิดล็อต"}</button>
        </div>
      </div>
    </div>
  );
}
