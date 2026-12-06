"use client";

import { useParams } from "next/navigation";
import { RequireRole } from "@/components/require-role";
import { CaseView } from "@/components/desk/case-view";

export default function CasePage() {
  const { code } = useParams<{ code: string }>();
  return <RequireRole roles={["officer", "admin"]}>{(user) => <CaseView code={code} canReview={user.role === "admin"} />}</RequireRole>;
}
