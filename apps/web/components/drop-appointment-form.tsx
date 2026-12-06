"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { api, ApiError } from "@/lib/client-api";
import type { Category, DropPoint } from "@/lib/types";

export function DropAppointmentForm({ point, categories }: { point: DropPoint; categories: Category[] }) {
  const { user } = useAuth();
  const [date, setDate] = useState("");
  const [hour, setHour] = useState("");
  const [category, setCategory] = useState(categories[0]?.slug ?? "");
  const [quantity, setQuantity] = useState(1);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const hours = useMemo(() => {
    if (!date) return [];
    const day = new Date(`${date}T12:00:00+07:00`).getUTCDay();
    const opening = point.opening_hours.find((h) => h.day === day);
    if (!opening) return [];
    const start = Number(opening.open.slice(0, 2));
    const end = Number(opening.close.slice(0, 2));
    return Array.from({ length: Math.max(0, end - start) }, (_, i) => `${String(start + i).padStart(2, "0")}:00`)
      .filter((h) => h >= opening.open && `${String(Number(h.slice(0, 2)) + 1).padStart(2, "0")}:00` <= opening.close);
  }, [date, point.opening_hours]);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMessage("");
    try {
      await api("/appointments", { method: "POST", body: JSON.stringify({ drop_point_slug: point.slug, category_slug: category, slot: `${date}T${hour}`, quantity }) });
      setMessage("นัดหมายสำเร็จ ดูรายการนัดและยกเลิกได้ในหน้าสมาชิก");
    } catch (error) { setMessage(error instanceof ApiError ? error.message : "นัดหมายไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  return <section className="card space-y-3 p-5">
    <h2 className="font-bold">นัดส่งอุปกรณ์</h2>
    <p className="text-sm text-muted">เลือกเวลาเต็มชั่วโมง ล่วงหน้าไม่เกิน 14 วัน · สูงสุด 8 นัดต่อช่วงเวลา</p>
    {!user ? <Link className="btn-primary" href={`/login?next=/drop-points/${point.slug}`}>เข้าสู่ระบบเพื่อนัดหมาย</Link> :
      <form className="grid gap-3" onSubmit={submit}>
        <label className="text-sm">วันที่<input className="input mt-1" type="date" required value={date} onChange={(e) => { setDate(e.target.value); setHour(""); }} /></label>
        <label className="text-sm">เวลา<select className="input mt-1" required value={hour} onChange={(e) => setHour(e.target.value)}><option value="">เลือกเวลา</option>{hours.map((h) => <option key={h} value={h}>{h} น.</option>)}</select></label>
        <label className="text-sm">ประเภท<select className="input mt-1" required value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((c) => <option key={c.slug} value={c.slug}>{c.name_th}</option>)}</select></label>
        <label className="text-sm">จำนวนชิ้น<input className="input mt-1" type="number" min="1" max="20" required value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} /></label>
        <button className="btn-primary" disabled={busy || !hour || !category}>ยืนยันนัดหมาย</button>
      </form>}
    {message && <p role="status" className="text-sm text-brand">{message} {message.startsWith("นัดหมายสำเร็จ") && <Link className="underline" href="/me">ดูรายการนัด</Link>}</p>}
  </section>;
}
