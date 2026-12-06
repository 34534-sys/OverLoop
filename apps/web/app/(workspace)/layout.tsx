import { Suspense } from "react";
import { WorkspaceShell } from "@/components/workspace-shell";

/** Staff, transporter, recycler and admin pages: dark-green sidebar workspace. */
export default function WorkspaceLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-bg" />}>
      <WorkspaceShell>{children}</WorkspaceShell>
    </Suspense>
  );
}
