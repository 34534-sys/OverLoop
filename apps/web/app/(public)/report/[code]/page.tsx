import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportStatus } from "@/components/report-status";

export const metadata: Metadata = { title: "ความคืบหน้าเรื่องที่แจ้ง", robots: { index: false, follow: false } };

export default function ReportStatusPage({ params }: { params: Promise<{ code: string }> }) {
  return (
    <div className="mx-auto max-w-xl px-4 pt-6 pb-10">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-[20px] bg-surface-2" />}>
        <ReportStatus params={params} />
      </Suspense>
    </div>
  );
}
