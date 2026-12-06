import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { ScanFlow } from "@/components/scan-flow";
import Link from "next/link";

export const metadata: Metadata = {
  title: "AI ประเมินสภาพอุปกรณ์อิเล็กทรอนิกส์",
  description: "เลือกประเภทและถ่ายรูปอุปกรณ์ ให้ AI ช่วยดูสภาพ ความเสี่ยง และแต้มโดยประมาณ",
  alternates: { canonical: "/scan" },
};

export default function ScanPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 pt-6">
      <PageHeader step={1} back="/" kicker="ขั้นที่ 1 · ส่งได้ไหม" title="ถ่ายรูป แล้วให้ AI ช่วยประเมิน"
        description="เลือกประเภทอุปกรณ์ก่อนถ่ายรูป แล้วดูสภาพ ความเสี่ยง และแต้มโดยประมาณ" />
      <ScanFlow />
      <p className="text-sm"><Link href="/fire-smoke" className="text-emerald-800 underline">ตรวจควัน ไฟ และกองขยะในภาพด้วยโมเดลล่าสุด</Link></p>
    </div>
  );
}
