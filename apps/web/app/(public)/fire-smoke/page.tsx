import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { FireSmokeCheck } from "@/components/fire-smoke-check";

export const metadata: Metadata = {
  title: "ตรวจควันและไฟในภาพ",
  description: "ใช้โมเดล D-Fire ตรวจสัญญาณควันและไฟที่มองเห็นในภาพ",
  alternates: { canonical: "/fire-smoke" },
};

export default function FireSmokePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 pt-6">
      <PageHeader back="/scan" kicker="เครื่องมือตรวจภาพ" title="ตรวจควันและไฟในภาพ"
        description="อัปโหลดภาพ JPG หรือ PNG เพื่อให้โมเดล D-Fire ประเมินสัญญาณควันและไฟที่มองเห็น" />
      <FireSmokeCheck />
    </div>
  );
}
