"use client";

import { PageHeader } from "@/components/page-header";
import { RequireRole } from "@/components/require-role";
import { DownloadCsv } from "@/components/desk/download-csv";
import { ReportsList } from "@/components/desk/reports-list";
import { useT } from "@/lib/i18n/client";

export default function ReportsPage() {
  const t = useT();
  return <RequireRole roles={["officer", "admin"]}>{() => <>
    <PageHeader t={t} kicker={t("desk.kicker")} title={t("desk.reportsTitle")} description={t("desk.reportsDescription")}
      actions={<DownloadCsv path="/radar/reports.csv" filename="overloop-reports.csv" />} />
    <ReportsList />
  </>}</RequireRole>;
}
