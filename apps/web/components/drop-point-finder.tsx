"use client";

import { LocateFixed } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { opensOnWeekend } from "@/lib/format";
import type { Category, DropPoint } from "@/lib/types";
import { DropPointCard } from "./drop-point-card";

const DropPointMap = dynamic(() => import("./drop-point-map"), {
  ssr: false,
  loading: () => <div className="h-full animate-pulse rounded-2xl bg-surface-2" />,
});

type GeoState = "idle" | "locating" | "located" | "denied" | "unsupported";

export function DropPointFinder({
  initial,
  categories,
  initialCategory = "",
  near = false,
}: {
  initial: DropPoint[];
  categories: Category[];
  initialCategory?: string;
  /** Came from a "near me" button: ask for the location straight away. */
  near?: boolean;
}) {
  const [nearby, setNearby] = useState<DropPoint[] | null>(null);
  const [user, setUser] = useState<[number, number] | null>(null);
  const [geo, setGeo] = useState<GeoState>(near && initial.length > 0 ? "locating" : "idle");
  const [category, setCategory] = useState(initialCategory);
  const [openOnly, setOpenOnly] = useState(false);
  const [weekend, setWeekend] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Only the geolocation callbacks set state, so this can also run from an effect.
  const request = useCallback(() => {
    if (!("geolocation" in navigator)) {
      void Promise.resolve().then(() => setGeo("unsupported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUser([pos.coords.latitude, pos.coords.longitude]);
        setGeo("located");
      },
      () => setGeo("denied"),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }, []);
  const locate = () => {
    setGeo("locating");
    request();
  };

  // Came from a "near me" button (?near=1): ask straight away; geo starts as "locating".
  useEffect(() => {
    if (near && initial.length > 0) request();
  }, [near, initial.length, request]);

  // With a GPS fix, ask the API (PostGIS) for distance-sorted results; otherwise filter the full list locally.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const q = new URLSearchParams({ lat: String(user[0]), lng: String(user[1]), radius_km: "100" });
    if (category) q.set("category", category);
    api<DropPoint[]>(`/drop-points/nearby?${q}`)
      .then((r) => { if (!cancelled) { setNearby(r); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e instanceof ApiError ? e.message : "ค้นหาไม่สำเร็จ"); });
    return () => { cancelled = true; };
  }, [user, category]);

  const points = user && nearby ? nearby : category ? initial.filter((p) => p.categories.includes(category)) : initial;
  const visible = points.filter((p) => (!openOnly || p.open_now) && (!weekend || opensOnWeekend(p.opening_hours)));

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <div className="space-y-2 lg:sticky lg:top-24 lg:self-start">
        {initial.length === 0 ? (
          <div className="card flex min-h-[220px] items-center justify-center p-6 text-center text-base text-muted">
            แผนที่จะพร้อมเมื่อมีจุดรับที่เปิดให้บริการ
          </div>
        ) : (
          <>
            <div className="h-[320px] overflow-hidden rounded-[20px] border border-line lg:h-[560px]">
              <DropPointMap points={visible} user={user} selected={selected} onSelect={setSelected} height="100%" />
            </div>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted"><span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-success" />เปิดอยู่</span><span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#6b7280]" />ปิดแล้ว</span><span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-accent" />ใกล้เต็ม</span></p>
          </>
        )}
      </div>
      <div className="space-y-3">
        <div className="card space-y-4 p-4">
          <button onClick={locate} disabled={geo === "locating"} className="btn-primary btn-lg w-full">
            <LocateFixed size={22} aria-hidden /> {geo === "locating" ? "กำลังหาตำแหน่ง…" : geo === "located" ? "หาใกล้ฉันอีกครั้ง" : "ใกล้ฉัน"}
          </button>
          {geo === "denied" && (
            <p className="text-base text-danger">ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง — เปิดสิทธิ์ตำแหน่งในเบราว์เซอร์ หรือเลือกจากรายการด้านล่าง</p>
          )}
          {geo === "unsupported" && <p className="text-base text-danger">เบราว์เซอร์นี้หาตำแหน่งไม่ได้ เลือกจากรายการด้านล่างแทน</p>}
          <label className="block text-base font-semibold">
            จะส่งของอะไร
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="input mt-1.5">
              <option value="">ทุกประเภท</option>
              {categories.map((c) => (
                <option key={c.slug} value={c.slug}>{c.name_th}</option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-full border-[1.5px] border-line bg-surface px-4 text-base transition has-[:checked]:border-brand-strong has-[:checked]:bg-brand-strong has-[:checked]:font-semibold has-[:checked]:text-surface has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus)]">
              <input type="checkbox" checked={weekend} onChange={(e) => setWeekend(e.target.checked)} className="h-5 w-5 accent-[var(--brand-strong)]" />
              เปิดวันเสาร์/อาทิตย์
            </label>
            <label className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-full border-[1.5px] border-line bg-surface px-4 text-base transition has-[:checked]:border-brand-strong has-[:checked]:bg-brand-strong has-[:checked]:font-semibold has-[:checked]:text-surface has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus)]">
              <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} className="h-5 w-5 accent-[var(--brand-strong)]" />
              เฉพาะที่เปิดอยู่ตอนนี้
            </label>
          </div>
        </div>
        <p className="px-1 text-base text-muted" aria-live="polite">
          {error ?? (user ? `พบ ${visible.length} จุด เรียงจากใกล้ที่สุด` : `ทั้งหมด ${visible.length} จุด`)}
        </p>
        <div className="space-y-3 lg:max-h-[640px] lg:overflow-y-auto lg:pr-1">
          {visible.map((p) => (
            <DropPointCard key={p.slug} p={p} active={selected === p.slug} onHover={() => setSelected(p.slug)} />
          ))}
          {visible.length === 0 && initial.length > 0 && (
            <div className="card p-6 text-center text-base text-muted">ไม่พบจุดรับที่ตรงเงื่อนไข ลองเปลี่ยนประเภทหรือเอาเครื่องหมายตัวกรองออก</div>
          )}
        </div>
      </div>
    </div>
  );
}
