import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { FireSmokeCheck } from "@/components/fire-smoke-check";

export const metadata: Metadata = {
  title: "ตรวจควัน ไฟ และกองขยะในภาพ",
  description: "ใช้โมเดลภาพรุ่นล่าสุดตรวจสัญญาณควัน ไฟ และกองขยะที่มองเห็น",
  alternates: { canonical: "/fire-smoke" },
};

export default function FireSmokePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 pt-6">
      <PageHeader back="/scan" kicker="เครื่องมือตรวจภาพ" title="ตรวจควัน ไฟ และกองขยะในภาพ"
        description="อัปโหลดภาพ JPG หรือ PNG เพื่อให้โมเดลภาพที่เทรนล่าสุดประเมินสัญญาณที่มองเห็น" />
      <FireSmokeCheck />
      <p className="text-sm"><Link href="/radar" className="text-emerald-800 underline">เปิดแผนที่สัญญาณ</Link></p>
    </div>
  );
}
