"use client";

import { PageHeader } from "@/components/page-header";
import { RequireRole } from "@/components/require-role";
import { ProvinceOverview } from "@/components/desk/overview";
import { useT } from "@/lib/i18n/client";

export default function OverviewPage() {
  const t = useT();
  return (
    <RequireRole roles={["officer", "admin"]}>{(user) => <>
      <PageHeader t={t} kicker={t("desk.kicker")} title={t("overview.title")} description={t("overview.description")} />
      <ProvinceOverview isAdmin={user.role === "admin"} />
    </>}</RequireRole>
  );
}
