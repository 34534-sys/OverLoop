import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { HelpIllustration } from "@/components/help-illustration";
import { PrintButton } from "@/components/print-button";
import { TutorialVideo } from "@/components/tutorial-video";
import { tutorialFor } from "@/lib/tutorials";

export const metadata: Metadata = {
  title: "วิธีใช้ Over-Loop",
  description: "วิธีตรวจของ ส่งของ ติดตาม และขั้นตอนเจ้าหน้าที่ แบบมีรูปประกอบ พิมพ์เป็น A4 ได้",
  alternates: { canonical: "/help" },
};

const tasks = [
  { id: "scan", kind: "scan", title: "ตรวจของ", picture: "มือถือถ่ายรูปอุปกรณ์", steps: [
    "กดเมนู “ตรวจของ” แล้วเลือกประเภทอุปกรณ์",
    "กดปุ่มกล้องใหญ่ ถ่ายทีละมุมตามที่บอก (มุมที่มี ★ ต้องถ่าย)",
    "กด “ประเมิน” แล้วอ่านการ์ด “ทำอะไรต่อ” ที่อยู่บนสุด",
    "ผล AI เป็นเพียงคำแนะนำเบื้องต้น ตรวจว่ามีจุดรับที่เปิดจริงก่อนเดินทาง และให้เจ้าหน้าที่ตรวจสภาพซ้ำ",
  ], href: "/scan", action: "ไปตรวจของ" },
  { id: "drop", kind: "drop", title: "ส่งของ", picture: "หมุดแผนที่และกล่องรับของ", steps: [
    "กดเมนู “จุดรับ” ตรวจว่ามีจุดรับที่เปิดจริงและรับอุปกรณ์ประเภทนี้หรือยัง",
    "เลือกจุดที่เปิดอยู่ กด “โทร” ถามก่อนเดินทาง หรือ “นำทาง”",
    "ที่เคาน์เตอร์ เปิดหน้า “ของฉัน” แล้วยื่น QR ให้เจ้าหน้าที่สแกน",
    "เมื่อเจ้าหน้าที่บันทึกรับของจริง ให้เก็บใบรับและตรวจแต้มที่หน้า “ของฉัน”",
  ], href: "/drop-points", action: "หาจุดรับ" },
  { id: "track", kind: "track", title: "ติดตาม", picture: "เส้นทาง 3 ขั้น", steps: [
    "กดเมนู “ติดตาม” พิมพ์รหัสบนใบรับ หรือกดสแกน QR",
    "ดู 3 ขั้น: รับแล้ว → คัดแยก → ส่งรีไซเคิล/ซ่อม",
    "สมาชิกดูของทุกชิ้นได้ที่หน้า “ของฉัน”",
  ], href: "/tracking", action: "ติดตามของ" },
  { id: "staff", kind: "staff", title: "เจ้าหน้าที่", picture: "เจ้าหน้าที่ที่เคาน์เตอร์กับ QR", steps: [
    "เข้าระบบ แล้วเปิดแท็บ “รับของ”",
    "ขั้น 1 สมาชิก: สแกน QR บนบัตร หรือพิมพ์รหัสสมาชิก",
    "ขั้น 2 ของ: เลือกประเภท ชั่งน้ำหนัก ใส่จำนวน (กด “AI ช่วยประเมิน” ได้)",
    "ขั้น 3 ยืนยัน: กด “ยืนยันและให้แต้ม” แล้วพิมพ์ป้ายติดของทุกชิ้น",
  ], href: "/staff", action: "เปิดเคาน์เตอร์" },
] as const;

export default function HelpPage() {
  return (
    <div className="print-manual mx-auto max-w-4xl space-y-8 px-4 pt-6 print:max-w-none print:space-y-4 print:px-0 print:pt-0">
      <PageHeader kicker="คู่มือ" title="วิธีใช้ Over-Loop" description="ทำทีละการ์ด แต่ละการ์ดคือหนึ่งงาน"
        actions={<PrintButton />} />

      <div className="grid gap-5 md:grid-cols-2 print:grid-cols-2 print:gap-4">
        {tasks.map((t) => (
          <article key={t.id} id={t.id} aria-labelledby={`${t.id}-title`} className="card flex scroll-mt-24 flex-col gap-4 p-5 sm:p-6 print:break-inside-avoid print:shadow-none">
            <div className="flex items-center gap-4">
              <div className="w-28 shrink-0 sm:w-36"><HelpIllustration kind={t.kind} label={t.picture} /></div>
              <h2 id={`${t.id}-title`} className="text-2xl font-bold">{t.title}</h2>
            </div>
            {(() => {
              const clip = tutorialFor(t.id);
              return clip && <TutorialVideo id={clip.id} title={t.title} seconds={clip.seconds} />;
            })()}
            <ol className="flex-1 space-y-3">
              {t.steps.map((step, i) => (
                <li key={step} className="flex gap-3 text-lg leading-relaxed">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand text-base font-bold text-on-brand" aria-hidden>{i + 1}</span>
                  <span className="pt-0.5">{step}</span>
                </li>
              ))}
            </ol>
            <Link href={t.href} className="btn-ghost w-full print:hidden">{t.action} <ArrowRight size={20} aria-hidden /></Link>
          </article>
        ))}
      </div>

      <aside className="card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between print:hidden">
        <p className="text-lg">ยังไม่แน่ใจ? พิมพ์ถามได้เลย</p>
        <Link href="/chat" className="btn-primary"><MessageCircle size={20} aria-hidden /> ถามเรา</Link>
      </aside>
    </div>
  );
}
