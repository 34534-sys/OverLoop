"use client";

import { PageHeader } from "@/components/page-header";
import { RequireRole } from "@/components/require-role";
import { CasesList } from "@/components/desk/cases-list";

export default function CasesPage() {
  return <RequireRole roles={["officer", "admin"]}>{() => <><PageHeader kicker="เรดาร์เจ้าหน้าที่" title="เคสในพื้นที่" /><CasesList /></>}</RequireRole>;
}
