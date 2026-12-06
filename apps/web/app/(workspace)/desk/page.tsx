"use client";

import { PageHeader } from "@/components/page-header";
import { RequireRole } from "@/components/require-role";
import { RadarQueue } from "@/components/desk/radar-queue";

export default function DeskPage() {
  return (
    <RequireRole roles={["officer", "admin"]}>{() => <>
      <PageHeader kicker="เรดาร์เจ้าหน้าที่" title="ควรตรวจก่อน" description="เรียงจากหลักฐานหลายแหล่ง กดดูเหตุผลและหลักฐานก่อนตัดสินใจลงพื้นที่" />
      <RadarQueue />
    </>}</RequireRole>
  );
}
