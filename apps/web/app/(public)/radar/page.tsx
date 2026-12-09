import type { Metadata } from "next";
import { Suspense } from "react";
import { RadarBody } from "@/components/radar-body";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("radar.metaTitle"), description: t("radar.metaDescription") };
}

export default function RadarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<div className="mx-auto max-w-6xl px-4 pt-10"><div className="h-[560px] animate-pulse rounded-[20px] bg-surface-2" /></div>}>
      <RadarBody searchParams={searchParams} />
    </Suspense>
  );
}
