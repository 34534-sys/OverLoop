import type { Metadata } from "next";
import { Suspense } from "react";
import { RadarBody } from "@/components/radar-body";

export const metadata: Metadata = {
  title: "แผนที่จุดสัญญาณขยะอันตราย",
  description: "ไฟจากดาวเทียมและเรื่องที่ประชาชนแจ้ง รายพื้นที่ ไม่ระบุชื่อโรงงานหรือผู้แจ้ง",
};

export default function RadarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<div className="mx-auto max-w-6xl px-4 pt-10"><div className="h-[560px] animate-pulse rounded-[20px] bg-surface-2" /></div>}>
      <RadarBody searchParams={searchParams} />
    </Suspense>
  );
}
