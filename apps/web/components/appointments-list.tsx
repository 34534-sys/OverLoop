"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/client-api";
import { formatDate } from "@/lib/format";

type Appointment = { id: string; drop_point_name: string; drop_point_slug: string; category_name: string; member_code?: string; scheduled_at: string; quantity: number; status: string };

export function AppointmentsList({ staff = false }: { staff?: boolean }) {
  const [items, setItems] = useState<Appointment[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<{ appointments: Appointment[] }>(staff ? "/staff/appointments" : "/me/appointments")
    .then((r) => { setItems(r.appointments); setError(""); })
    .catch((e) => { setItems([]); setError(e instanceof ApiError ? e.message : "โหลดนัดหมายไม่สำเร็จ"); }), [staff]);
  useEffect(() => { void load(); }, [load]);
  async function change(id: string) {
    try { await api(staff ? `/staff/appointments/${id}/complete` : `/appointments/${id}/cancel`, { method: "POST" }); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "ทำรายการไม่สำเร็จ"); }
  }
  return <section className="space-y-3">
    <h2 className="text-lg font-semibold">{staff ? "นัดส่งอุปกรณ์ที่จุดรับ" : "นัดส่งอุปกรณ์ของฉัน"}</h2>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {items === null && <div className="h-20 animate-pulse rounded-xl bg-surface-2" />}
    {items?.length === 0 && <p className="card p-5 text-sm text-muted">ยังไม่มีนัดหมาย {staff ? "" : <Link href="/drop-points" className="underline">ดูจุดรับ</Link>}</p>}
    <ul className="space-y-2">{items?.map((a) => <li key={a.id} className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
      <div><Link href={`/drop-points/${a.drop_point_slug}`} className="font-semibold text-brand">{a.drop_point_name}</Link>
        <p>{formatDate(a.scheduled_at)} · {a.category_name} {a.quantity} ชิ้น</p>
        {staff && <p className="text-xs text-muted">สมาชิก {a.member_code}</p>}
        <p className="text-xs text-muted">{a.status === "booked" ? "รอส่งอุปกรณ์" : a.status === "completed" ? "รับแล้ว" : "ยกเลิกแล้ว"}</p></div>
      {a.status === "booked" && <button type="button" className="btn-ghost" onClick={() => change(a.id)}>{staff ? "ยืนยันรับแล้ว" : "ยกเลิกนัด"}</button>}
    </li>)}</ul>
  </section>;
}
