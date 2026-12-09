"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { RequireRole } from "@/components/require-role";
import { TargetView } from "@/components/desk/target-view";

function Body() {
  const key = useSearchParams().get("key") ?? "";
  return <TargetView targetKey={key} />;
}

export default function TargetPage() {
  return <RequireRole roles={["officer", "admin"]}>{() => <Suspense fallback={null}><Body /></Suspense>}</RequireRole>;
}
