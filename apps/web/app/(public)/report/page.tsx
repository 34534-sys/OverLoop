import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { ReportFlow } from "@/components/report-flow";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("reportPage.metaTitle"), description: t("reportPage.metaDescription") };
}

export default async function ReportPage() {
  const { t } = await getI18n();
  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-4 pt-4 pb-6 md:grid-cols-[0.8fr_1.2fr] md:gap-10 md:pt-12">
      <aside className="order-2 space-y-4 md:order-1 md:pt-6">
        <span className="eyebrow-caps hidden md:inline">{t("reportPage.eyebrow")}</span>
        <h2 className="section-title hidden md:block">{t("reportPage.title")}</h2>
        <ul className="space-y-3 text-base text-muted">
          <li className="flex gap-2"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-brand" aria-hidden />{t("reportPage.point1")}</li>
          <li className="flex gap-2"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-brand" aria-hidden />{t("reportPage.point2")}</li>
          <li className="flex gap-2"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-brand" aria-hidden />{t("reportPage.point3")}</li>
        </ul>
        <p className="rounded-r-[10px] border-l-4 border-signal bg-signal-soft p-3 text-base text-ink">{t("reportPage.routing")}</p>
      </aside>
      <div className="order-1 md:order-2 md:rounded-[24px] md:bg-surface md:p-8 md:shadow-[0_15px_35px_rgb(23_54_35/7%)]">
        <ReportFlow />
      </div>
    </div>
  );
}
