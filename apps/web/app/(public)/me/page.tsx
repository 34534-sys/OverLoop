import type { Metadata } from "next";
import { MemberDashboard } from "@/components/member-dashboard";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = {
  title: "บัตรสมาชิกของฉัน",
  robots: { index: false },
};

export default function MePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 pt-8">
      <PageHeader kicker="บัตรสมาชิก" title="บัตรสมาชิกของฉัน" description="แสดง QR นี้ที่เคาน์เตอร์ ดูแต้ม และติดตามของทุกชิ้นที่คุณส่ง" />
      <MemberDashboard />
    </div>
  );
}
