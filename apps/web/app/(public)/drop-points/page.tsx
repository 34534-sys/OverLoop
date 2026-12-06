import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { MapPin, ArrowRight } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { getCategories, getDropPointsOrNull } from "@/lib/server-api";
import { DropPointFinder } from "@/components/drop-point-finder";

export const metadata: Metadata = {
  title: "ค้นหาจุดรับคืนขยะอิเล็กทรอนิกส์ใกล้ฉัน",
  description: "แผนที่จุดรับคืนขยะอิเล็กทรอนิกส์ ค้นหาด้วย GPS ดูเวลาเปิด-ปิด ประเภทที่รับ และนำทางด้วย Google Maps",
  alternates: { canonical: "/drop-points" },
};

async function FinderAndDirectory({ searchParams }: { searchParams: Promise<{ category?: string; near?: string }> }) {
  const [points, categories, sp] = await Promise.all([getDropPointsOrNull(), getCategories(), searchParams]);
  if (points === null) return <div className="card mx-auto max-w-2xl space-y-3 px-6 py-10 text-center" role="alert">
    <h2 className="text-xl font-bold">ตรวจข้อมูลจุดรับไม่ได้ชั่วคราว</h2>
    <p className="text-sm text-muted">กรุณาลองเปิดหน้านี้อีกครั้งภายหลัง และอย่าเพิ่งเดินทางไปจุดรับ</p>
    <Link href="/guide" className="btn-primary">ดูวิธีเตรียมอุปกรณ์</Link>
  </div>;
  const byProvince = Map.groupBy(points, (p) => p.province);
  return <>
    {points.length === 0 ? (
      <div className="card mx-auto max-w-2xl space-y-4 px-6 py-10 text-center" role="status">
        <span className="icon-tile mx-auto h-16 w-16"><MapPin size={30} aria-hidden /></span>
        <h2 className="text-xl font-bold">กำลังเตรียมจุดรับที่ยืนยันแล้ว</h2>
        <p className="mx-auto max-w-md text-sm leading-relaxed text-muted">ตอนนี้ยังไม่มีจุดรับที่เปิดให้บริการในระบบ ระหว่างนี้เตรียมและแยกอุปกรณ์ให้ปลอดภัยได้จากคู่มือ</p>
        <Link href="/guide" className="btn-primary">ดูวิธีเตรียมอุปกรณ์ <ArrowRight size={16} aria-hidden /></Link>
      </div>
    ) : <>
      <DropPointFinder initial={points} categories={categories} initialCategory={sp.category ?? ""} near={sp.near === "1"} />
    </>}
    {points.length > 0 && <section aria-labelledby="dir" className="border-t border-line pt-8">
      <h2 id="dir" className="mb-4 text-lg font-bold">รายชื่อจุดรับคืนทั้งหมด</h2>
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {[...byProvince].map(([province, list]) => (
          <div key={province}>
            <h3 className="mb-2 font-semibold">{province}</h3>
            <ul className="space-y-1 text-base">
              {list.map((p) => (
                <li key={p.slug}>
                  <Link href={`/drop-points/${p.slug}`} className="text-muted hover:text-brand">{p.name} · {p.district}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>}
  </>;
}

export default function DropPointsPage({ searchParams }: PageProps<"/drop-points">) {
  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 pt-6">
      <PageHeader step={2} back="/" kicker="ขั้นที่ 2 · ส่งที่ไหน" title="จุดรับคืนขยะอิเล็กทรอนิกส์ใกล้คุณ"
        description="กด “ใกล้ฉัน” เพื่อเรียงจากใกล้ที่สุด แล้วโทรถามก่อนเดินทาง" />
      <Suspense fallback={<div className="h-[520px] animate-pulse rounded-2xl bg-surface-2" />}>
        <FinderAndDirectory searchParams={searchParams as Promise<{ category?: string; near?: string }>} />
      </Suspense>
    </div>
  );
}
