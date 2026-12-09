import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportStatus } from "@/components/report-status";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("status.metaTitle"), robots: { index: false, follow: false } };
}

export default function ReportStatusPage({ params }: { params: Promise<{ code: string }> }) {
  return (
    <div className="mx-auto max-w-xl px-4 pt-6 pb-10">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-[20px] bg-surface-2" />}>
        <ReportStatus params={params} />
      </Suspense>
    </div>
  );
}
