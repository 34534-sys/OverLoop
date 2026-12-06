import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { ChainDesk } from "@/components/chain-desk";

export const metadata: Metadata = { title: "รับ-ส่งล็อต", robots: { index: false } };

export default function ChainPage() {
  return (
    <>
      <PageHeader kicker="ขนส่งและโรงงาน" title="รับ-ส่งล็อต Waste Tag"
        description="สแกนป้ายล็อตหรือสติกเกอร์สินค้า ชั่งน้ำหนัก แล้วบันทึกการรับ-ส่งต่อ ระบบเทียบน้ำหนักกับช่วงก่อนหน้าให้อัตโนมัติ" />
      <ChainDesk />
    </>
  );
}
