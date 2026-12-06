import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { AuditorDetails, PlainTimeline } from "@/components/lot-ui";
import Link from "next/link";
import { TrackingForm } from "@/components/tracking-form";

export const metadata: Metadata = {
  title: "ติดตามขยะอิเล็กทรอนิกส์ด้วย Waste Tag",
  description:
    "ตรวจสอบว่าขยะอิเล็กทรอนิกส์ที่คุณส่งไปถึงไหน ตั้งแต่จุดรับคืน ผู้ขนส่ง จนถึงโรงงานรีไซเคิล พร้อมน้ำหนักทุกช่วงและข้อมูลที่ตรวจสอบได้ว่าไม่ถูกแก้ไข",
  alternates: { canonical: "/tracking" },
};

export default function TrackingPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 pt-6">
      <section className="space-y-5">
        <PageHeader step={3} back="/" kicker="ขั้นที่ 3 · ติดตาม" title="ของที่ส่งไปถึงไหนแล้ว?"
          description="พิมพ์รหัสบนใบรับหรือป้าย หรือกดสแกน QR" />
        <div className="card p-4 sm:p-5"><TrackingForm /></div>
        <p className="text-base text-muted">เป็นสมาชิก? ดูของทุกชิ้นที่ส่งได้ที่ <Link href="/me" className="font-semibold text-brand underline underline-offset-2">บัตรของฉัน</Link></p>
      </section>

      <section aria-labelledby="how-title" className="card space-y-5 p-5 sm:p-6">
        <h2 id="how-title" className="text-xl font-bold">ของจะผ่าน 3 ขั้น</h2>
        <PlainTimeline status="open" />
      </section>

      <AuditorDetails>
        <div className="space-y-3 p-5 text-base text-muted">
          <p>ของทุกชิ้นได้ป้าย IT ของตัวเอง แล้วเข้าล็อต (Waste Tag) ผู้ขนส่งและโรงงานสแกนป้ายและชั่งน้ำหนักซ้ำทุกช่วง</p>
          <p>ทุกขั้นตอนบันทึกต่อกันเป็นสายด้วย hash (SHA-256) ถ้ามีใครแก้น้ำหนักหรือข้อมูลย้อนหลัง หน้าติดตามจะแจ้งทันที น้ำหนักที่ต่างเกินเกณฑ์จะส่งให้ผู้ดูแลตรวจสอบพร้อมบันทึกเหตุผล</p>
        </div>
      </AuditorDetails>
    </div>
  );
}
