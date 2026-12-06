import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { PartsDesk } from "@/components/parts-desk";

export const metadata: Metadata = { title: "คลังอะไหล่", robots: { index: false } };

export default function PartsPage() {
  return (
    <>
      <PageHeader kicker="ร้านซ่อม" title="คลังอะไหล่สำหรับร้านซ่อม"
        description="ชิ้นส่วนที่ถอดจากเครื่องที่ประชาชนส่งคืน ล้างข้อมูลแล้ว จองฟรี แล้วไปรับที่จุดรับ เมื่อใช้ซ่อมแล้วผู้ส่งได้แต้มโบนัส" />
      <PartsDesk />
    </>
  );
}
