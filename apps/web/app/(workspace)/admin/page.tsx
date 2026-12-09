import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { getI18n } from "@/lib/i18n/server";
import { AdminConsole } from "@/components/admin-console";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("admin.metaTitle"), robots: { index: false } };
}

export default async function AdminPage() {
  const { t } = await getI18n();
  return (
    <>
      <PageHeader t={t} kicker={t("admin.kicker")} title={t("admin.title")}
        description={t("admin.description")} />
      <AdminConsole />
    </>
  );
}
