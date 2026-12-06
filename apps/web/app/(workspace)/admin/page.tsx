import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { AdminConsole } from "@/components/admin-console";

export const metadata: Metadata = { title: "ศูนย์ควบคุม", robots: { index: false } };

export default function AdminPage() {
  return (
    <>
      <PageHeader kicker="ผู้ดูแลระบบ" title="ศูนย์ควบคุม Over-Loop"
        description="ตรวจน้ำหนักที่ไม่ตรง ติดตามล็อต จัดการจุดรับ พาร์ทเนอร์ และสิทธิ์ผู้ใช้" />
      <AdminConsole />
    </>
  );
}
