"use client";

import { PageHeader } from "@/components/page-header";
import { RequireRole } from "@/components/require-role";
import { ReportsList } from "@/components/desk/reports-list";

export default function ReportsPage() {
  return <RequireRole roles={["officer", "admin"]}>{() => <>
    <PageHeader kicker="เรดาร์เจ้าหน้าที่" title="เรื่องจากประชาชน" description="รูปและเรื่องที่เล่าเห็นได้เฉพาะเจ้าหน้าที่ในจังหวัดนี้ ผู้แจ้งที่ไม่เปิดเผยชื่อจะไม่มีข้อมูลติดต่อ" />
    <ReportsList />
  </>}</RequireRole>;
}
