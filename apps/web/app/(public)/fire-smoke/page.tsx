import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { FireSmokeCheck } from "@/components/fire-smoke-check";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("fireSmoke.metaTitle"), description: t("fireSmoke.metaDescription"), alternates: { canonical: "/fire-smoke" } };
}

export default async function FireSmokePage() {
  const { t } = await getI18n();
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 pt-6">
      <PageHeader back="/radar" kicker={t("fireSmoke.kicker")} title={t("fireSmoke.title")}
        description={t("fireSmoke.description")} />
      <FireSmokeCheck />
      <p className="text-sm"><Link href="/radar" className="text-emerald-800 underline">{t("fireSmoke.mapLink")}</Link></p>
    </div>
  );
}
