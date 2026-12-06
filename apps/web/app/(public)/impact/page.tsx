import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { formatKg, nf } from "@/lib/format";
import { getMonthlyImpact } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "รายงานผลการจัดการขยะอิเล็กทรอนิกส์รายเดือน",
  description: "ดูจำนวนอุปกรณ์ที่รับเข้า ส่งต่อเพื่อใช้ซ้ำ ใช้อะไหล่ซ่อม และวัสดุที่โรงงานแยกคืนในแต่ละเดือน",
  alternates: { canonical: "/impact" },
};

async function Report({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const now = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const current = `${now.find((p) => p.type === "year")?.value}-${now.find((p) => p.type === "month")?.value}`;
  const month = /^20[2-9][0-9]-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month! : current;
  const data = await getMonthlyImpact(month);
  return <div className="space-y-6">
    <form action="/impact" className="flex flex-wrap items-end gap-3">
      <label className="text-sm font-medium">เลือกเดือน
        <input type="month" name="month" className="input mt-1" defaultValue={month} min="2020-01" max="2099-12" />
      </label>
      <button className="btn-primary">ดูรายงาน</button>
      <a href={`/api/v1/impact/monthly.csv?month=${month}`} className="btn-ghost" download>ดาวน์โหลด CSV</a>
    </form>
    {!data ? <p className="card p-5 text-sm text-muted">ยังโหลดรายงานไม่ได้ โปรดลองอีกครั้ง</p> : <>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["รับเข้า", formatKg(data.received_kg)],
          ["ครั้งที่รับ", `${nf(data.intakes)} ครั้ง`],
          ["พาร์ทเนอร์รับเครื่องใช้ต่อ", `${nf(data.devices_received)} เครื่อง`],
          ["ใช้ซ้ำที่ตรวจยืนยันแล้ว", `${nf(data.devices_reused_verified)} เครื่อง`],
          ["อะไหล่ที่ใช้ซ่อม", `${nf(data.parts_used)} ชิ้น`],
          ["วัสดุที่โรงงานแยกคืน", formatKg(data.recovered_kg)],
          ["ล็อตที่แปรรูปเสร็จ", `${nf(data.completed_lots)} ล็อต`],
          ["ของที่รับเดือนนี้ ยังอยู่ในล็อต", `${nf(data.pending_items)} ชิ้น`],
          ["ส่งต่อแล้ว รอพาร์ทเนอร์ยืนยัน", `${nf(data.awaiting_partner)} เครื่อง`],
        ].map(([label, value]) => <div key={label} className="card p-5"><dt className="text-sm text-muted">{label}</dt><dd className="mt-2 text-2xl font-semibold">{value}</dd></div>)}
      </dl>
      <p className="text-sm text-muted">ผลรับเข้าและผลปลายทางนับตามวันที่เกิดแต่ละเหตุการณ์ในเดือนที่เลือก ตัวเลขของที่ยังอยู่ในล็อตและรอยืนยันเป็นสถานะปัจจุบันของรายการที่เริ่มในเดือนนั้น จึงไม่ควรนำทุกช่องมาบวกรวมกัน</p>
    </>}
    <Link href="/" className="text-sm font-semibold text-brand">กลับหน้าแรก</Link>
  </div>;
}

export default function ImpactPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  return <div className="mx-auto max-w-6xl space-y-8 px-4 pt-8">
    <PageHeader kicker="ผลการดำเนินงาน" title="รายงานผลรายเดือน" description="แยกของที่รับเข้า อุปกรณ์ที่ส่งต่อ และผลลัพธ์ที่ปลายทางยืนยัน" />
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-surface-2" />}>
      <Report searchParams={searchParams} />
    </Suspense>
  </div>;
}
