"use client";

import { LocateFixed } from "lucide-react";
import { CategoryIcon } from "./icons";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { DAY_TH, formatKg, summarizeHours } from "@/lib/format";
import { getPosition } from "@/lib/lots";
import type { Category, DropPoint, Hours } from "@/lib/types";

type Form = {
  slug: string; name: string; address: string; district: string; province: string;
  lat: string; lng: string; capacity_kg: string; phone: string; active: boolean;
  categories: string[];
  days: { on: boolean; open: string; close: string }[]; // index = day (0 = Sunday)
};

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function blank(cats: Category[]): Form {
  return {
    slug: "", name: "", address: "", district: "", province: "", lat: "", lng: "", capacity_kg: "500", phone: "", active: true,
    categories: cats.map((c) => c.slug),
    days: Array.from({ length: 7 }, (_, d) => ({ on: d >= 1 && d <= 5, open: "08:30", close: "16:30" })),
  };
}

function fromPoint(p: DropPoint): Form {
  const days = Array.from({ length: 7 }, () => ({ on: false, open: "08:30", close: "16:30" }));
  for (const h of p.opening_hours) days[h.day] = { on: true, open: h.open, close: h.close };
  return {
    slug: p.slug, name: p.name, address: p.address, district: p.district, province: p.province,
    lat: String(p.lat), lng: String(p.lng), capacity_kg: String(p.capacity_kg), phone: p.phone, active: p.active,
    categories: p.categories, days,
  };
}

export function AdminDropPoints() {
  const [points, setPoints] = useState<DropPoint[] | null>(null);
  const [cats, setCats] = useState<Category[]>([]);
  const [editing, setEditing] = useState<{ id: string | null; form: Form } | null>(null);

  const load = useCallback(() => {
    api<DropPoint[]>("/admin/drop-points").then(setPoints).catch(() => setPoints([]));
  }, []);
  useEffect(() => {
    load();
    api<Category[]>("/categories").then(setCats).catch(() => {});
  }, [load]);

  if (editing) {
    return <Editor id={editing.id} initial={editing.form} cats={cats} onDone={() => { setEditing(null); load(); }} />;
  }
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">จุดที่ปิดใช้งานจะไม่แสดงบนแผนที่สาธารณะ หน้าเว็บสาธารณะอัปเดตภายในไม่กี่นาที</p>
        <button className="btn-primary" disabled={cats.length === 0} onClick={() => setEditing({ id: null, form: blank(cats) })}>+ เพิ่มจุดรับ</button>
      </div>
      {points === null && <div className="h-32 animate-pulse rounded-2xl bg-surface-2" />}
      {points?.length === 0 && <p className="card p-6 text-center text-sm text-muted">ยังไม่มีจุดรับ เริ่มจากเพิ่มจุดแรกของชุมชนคุณ</p>}
      {points?.map((p) => (
        <div key={p.id} className={`card flex flex-wrap items-center justify-between gap-3 p-4 ${p.active ? "" : "opacity-60"}`}>
          <div className="min-w-0">
            <p className="font-semibold">{p.name} {!p.active && <span className="badge-neutral">ปิดใช้งาน</span>}</p>
            <p className="text-xs text-muted">{p.district}, {p.province} · {summarizeHours(p.opening_hours).join(", ")} · โหลด {formatKg(p.current_load_kg)}/{formatKg(p.capacity_kg)}</p>
          </div>
          <div className="flex gap-2">
            <Link className="btn-ghost text-xs" href={`/drop-points/${p.slug}`}>ดูหน้า</Link>
            <button className="btn-ghost text-xs" onClick={() => setEditing({ id: p.id, form: fromPoint(p) })}>แก้ไข</button>
          </div>
        </div>
      ))}
    </section>
  );
}

function Editor({ id, initial, cats, onDone }: { id: string | null; initial: Form; cats: Category[]; onDone: () => void }) {
  const [f, setF] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));
  const field = (key: "name" | "address" | "district" | "province" | "phone" | "slug", label: string, hint?: string) => (
    <label className="block text-sm font-medium">
      {label}
      <input className="input mt-1" value={f[key]} onChange={(e) => set({ [key]: e.target.value } as Partial<Form>)} />
      {hint && <span className="text-xs font-normal text-muted">{hint}</span>}
    </label>
  );

  async function save() {
    setBusy(true);
    setError(null);
    const opening_hours: Hours[] = f.days.flatMap((d, day) => (d.on ? [{ day, open: d.open, close: d.close }] : []));
    try {
      await api(id ? `/admin/drop-points/${id}` : "/admin/drop-points", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify({
          slug: f.slug, name: f.name, address: f.address, district: f.district, province: f.province, phone: f.phone,
          lat: parseFloat(f.lat), lng: parseFloat(f.lng), capacity_kg: parseFloat(f.capacity_kg), active: f.active,
          categories: f.categories, opening_hours,
        }),
      });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-5 p-5">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-bold">{id ? "แก้ไขจุดรับ" : "เพิ่มจุดรับ"}</h3>
        <button className="text-sm text-muted underline" onClick={onDone}>ยกเลิก</button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {field("name", "ชื่อจุดรับ", "เช่น สำนักงานเขตจตุจักร")}
        {field("slug", "slug (ส่วนท้ายของลิงก์)", "a-z 0-9 และ - เช่น bangkok-chatuchak · ใช้ใน URL และ SEO")}
        {field("address", "ที่อยู่")}
        {field("district", "เขต / อำเภอ")}
        {field("province", "จังหวัด")}
        {field("phone", "เบอร์โทร (ไม่บังคับ)")}
      </div>
      <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <label className="block text-sm font-medium">ละติจูด<input className="input mt-1" inputMode="decimal" value={f.lat} onChange={(e) => set({ lat: e.target.value })} placeholder="13.8028" /></label>
        <label className="block text-sm font-medium">ลองจิจูด<input className="input mt-1" inputMode="decimal" value={f.lng} onChange={(e) => set({ lng: e.target.value })} placeholder="100.5537" /></label>
        <button type="button" className="btn-ghost" onClick={async () => {
          const p = await getPosition();
          if (p) set({ lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) });
        }}><LocateFixed size={16} aria-hidden /> ใช้ตำแหน่งปัจจุบัน</button>
      </div>
      <p className="-mt-3 text-xs text-muted">หรือคลิกขวาที่จุดใน Google Maps แล้วคัดลอกพิกัดมาวาง</p>
      <label className="block max-w-xs text-sm font-medium">ความจุพื้นที่เก็บ (kg)
        <input className="input mt-1" inputMode="decimal" value={f.capacity_kg} onChange={(e) => set({ capacity_kg: e.target.value })} />
      </label>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">เวลาทำการ</legend>
        {DAY_ORDER.map((d) => (
          <div key={d} className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex w-28 items-center gap-2">
              <input type="checkbox" checked={f.days[d].on} onChange={(e) => set({ days: f.days.map((x, i) => (i === d ? { ...x, on: e.target.checked } : x)) })} />
              {DAY_TH[d]}
            </label>
            {f.days[d].on ? (
              <>
                <input type="time" className="input w-auto py-1.5" value={f.days[d].open} onChange={(e) => set({ days: f.days.map((x, i) => (i === d ? { ...x, open: e.target.value } : x)) })} />
                –
                <input type="time" className="input w-auto py-1.5" value={f.days[d].close} onChange={(e) => set({ days: f.days.map((x, i) => (i === d ? { ...x, close: e.target.value } : x)) })} />
              </>
            ) : <span className="text-muted">ปิด</span>}
          </div>
        ))}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">ประเภทขยะที่รับ</legend>
        <div className="flex flex-wrap gap-2">
          {cats.map((c) => {
            const on = f.categories.includes(c.slug);
            return (
              <label key={c.slug} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-sm ${on ? "border-brand bg-brand-soft/60" : "border-line"}`}>
                <input type="checkbox" className="sr-only" checked={on} onChange={() => set({ categories: on ? f.categories.filter((s) => s !== c.slug) : [...f.categories, c.slug] })} />
                <CategoryIcon slug={c.slug} size={15} /> {c.name_th}
              </label>
            );
          })}
        </div>
      </fieldset>

      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> เปิดใช้งาน (แสดงบนแผนที่สาธารณะ)</label>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <button className="btn-primary btn-lg w-full" disabled={busy} onClick={save}>{busy ? "กำลังบันทึก…" : "บันทึกจุดรับ"}</button>
    </section>
  );
}
