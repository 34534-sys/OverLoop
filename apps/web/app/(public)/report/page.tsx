import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { ReportFlow } from "@/components/report-flow";

export const metadata: Metadata = {
  title: "แจ้งเหตุเผาหรือลักลอบทิ้งขยะอันตราย",
  description: "ถ่ายรูป ปักหมุด ส่งถึงเจ้าหน้าที่ในจังหวัด ไม่ต้องสมัคร เลือกไม่เปิดเผยชื่อได้",
};

export default function ReportPage() {
  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-4 pt-4 pb-6 md:grid-cols-[0.8fr_1.2fr] md:gap-10 md:pt-12">
      <aside className="order-2 space-y-4 md:order-1 md:pt-6">
        <span className="eyebrow-caps hidden md:inline">แจ้งเหตุ · ประชาชน</span>
        <h2 className="section-title hidden md:block">แจ้งอย่างมั่นใจ</h2>
        <ul className="space-y-3 text-base text-muted">
          <li className="flex gap-2"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-brand" aria-hidden />เลือกไม่เปิดเผยตัวได้ ไม่ต้องสมัครสมาชิก</li>
          <li className="flex gap-2"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-brand" aria-hidden />ระบบลบตำแหน่ง GPS และรุ่นมือถือออกจากรูป และเก็บรูปไว้ให้เจ้าหน้าที่เท่านั้น</li>
          <li className="flex gap-2"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-brand" aria-hidden />หลังส่งจะได้รหัส RP ไว้ดูความคืบหน้า</li>
        </ul>
        <p className="rounded-r-[10px] border-l-4 border-signal bg-signal-soft p-3 text-base text-ink">เรื่องส่งถึงเจ้าหน้าที่ในจังหวัดของจุดที่ปักหมุด เจ้าหน้าที่จังหวัดอื่นเปิดดูไม่ได้</p>
      </aside>
      <div className="order-1 md:order-2 md:rounded-[24px] md:bg-surface md:p-8 md:shadow-[0_15px_35px_rgb(23_54_35/7%)]">
        <ReportFlow />
      </div>
    </div>
  );
}
