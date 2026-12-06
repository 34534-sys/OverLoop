import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { StaffWorkspace } from "@/components/staff-workspace";

export const metadata: Metadata = {
  title: "เคาน์เตอร์รับของ",
  robots: { index: false },
};

export default function StaffPage() {
  return (
    <>
      <PageHeader kicker="เจ้าหน้าที่จุดรับ" title="เคาน์เตอร์รับขยะ"
        description="ค้นหาสมาชิก บันทึกรายการ ให้แต้ม และพิมพ์ป้ายรหัสสินค้า ของที่รับจะเข้าล็อตของจุดนี้อัตโนมัติ" />
      <StaffWorkspace />
    </>
  );
}
