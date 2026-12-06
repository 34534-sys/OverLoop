import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { TriangleAlert } from "lucide-react";
import { CategoryTile } from "@/components/icons";
import Link from "next/link";
import { Suspense } from "react";
import { getCategoriesOrNull } from "@/lib/server-api";

export const metadata: Metadata = {
  title: "คู่มือแยกและทิ้งขยะอิเล็กทรอนิกส์อย่างถูกวิธี",
  description: "วิธีเตรียมมือถือ คอมพิวเตอร์ แบตเตอรี่ หลอดไฟ และเครื่องใช้ไฟฟ้าก่อนนำไปทิ้ง ข้อควรระวังสารอันตราย และอัตราแต้มสะสม",
  alternates: { canonical: "/guide" },
};

async function List() {
  const cats = await getCategoriesOrNull();
  if (cats === null) {
    return <div className="card p-6" role="status">
      <h2 className="text-lg font-semibold">ยังโหลดประเภทอุปกรณ์ไม่ได้</h2>
      <p className="mt-2 text-sm text-muted">ระบบขัดข้องชั่วคราว กรุณาลองเปิดหน้านี้อีกครั้ง หรืออ่านวิธีใช้งานระหว่างรอ</p>
      <div className="mt-4 flex flex-wrap gap-3"><form action="/guide"><button type="submit" className="btn-primary">ลองใหม่</button></form><Link href="/help" className="btn-ghost">อ่านวิธีใช้งาน</Link></div>
    </div>;
  }
  if (cats.length === 0) {
    return <div className="card p-6" role="status">
      <h2 className="text-lg font-semibold">ยังไม่มีประเภทอุปกรณ์ในคู่มือ</h2>
      <p className="mt-2 text-sm text-muted">กลับมาตรวจอีกครั้งภายหลัง หากต้องการคำแนะนำเบื้องต้น ดูหน้าวิธีใช้งานได้</p>
      <Link href="/help" className="btn-primary mt-4">อ่านวิธีใช้งาน</Link>
    </div>;
  }
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {cats.map((c) => (
        <li key={c.slug}>
          <Link href={`/guide/${c.slug}`} className="card card-hover flex h-full gap-4 p-5">
            <CategoryTile slug={c.slug} size={52} className={c.hazardous ? "bg-danger-soft text-danger" : ""} />
            <div className="space-y-1">
              <h2 className="font-semibold">{c.name_th}</h2>
              <p className="text-sm text-muted">{c.summary_th}</p>
              {c.hazardous && <span className="badge-danger"><TriangleAlert size={12} aria-hidden /> มีสารอันตราย</span>}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function GuidePage() {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pt-6">
      <PageHeader kicker="ขั้นตอนที่ 1" title="คุณมีอุปกรณ์อะไรจะส่ง?"
        description="แตะประเภทที่ตรงกับของคุณ แล้วทำตามวิธีเตรียมทีละข้อ ยังไม่ต้องสมัครสมาชิก" />
      <Suspense fallback={<div className="h-60 animate-pulse rounded-2xl bg-surface-2" />}>
        <List />
      </Suspense>
    </div>
  );
}
