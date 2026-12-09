"use client";

import { PageHeader } from "@/components/page-header";
import { RequireRole } from "@/components/require-role";
import { RadarQueue } from "@/components/desk/radar-queue";
import { useT } from "@/lib/i18n/client";

export default function DeskPage() {
  const t = useT();
  return (
    <RequireRole roles={["officer", "admin"]}>{() => <>
      <PageHeader t={t} kicker={t("desk.kicker")} title={t("desk.title")} description={t("desk.description")} />
      <RadarQueue />
    </>}</RequireRole>
  );
}
