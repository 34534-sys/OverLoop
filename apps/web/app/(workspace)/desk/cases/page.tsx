"use client";

import { PageHeader } from "@/components/page-header";
import { RequireRole } from "@/components/require-role";
import { CasesList } from "@/components/desk/cases-list";
import { DownloadCsv } from "@/components/desk/download-csv";
import { useT } from "@/lib/i18n/client";

export default function CasesPage() {
  const t = useT();
  return <RequireRole roles={["officer", "admin"]}>{() => <>
    <PageHeader t={t} kicker={t("desk.kicker")} title={t("desk.casesTitle")}
      actions={<DownloadCsv path="/radar/cases.csv" filename="overloop-cases.csv" />} />
    <CasesList />
  </>}</RequireRole>;
}
