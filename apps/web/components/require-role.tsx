"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { homeFor } from "@/lib/roles";
import { useT } from "@/lib/i18n/client";
import type { Role, User } from "@/lib/types";

/** Renders children(user) only for the given roles; sends guests to login. */
export function RequireRole({ roles, children }: { roles: Role[]; children: (user: User) => React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const t = useT();

  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [loading, user, router, pathname]);

  if (loading || !user) return <div className="h-72 animate-pulse rounded-2xl bg-surface-2" />;
  if (!roles.includes(user.role)) {
    return (
      <div className="card space-y-3 p-6 text-center">
        <p className="font-semibold">{t("workspace.onlyFor", { roles: roles.map((r) => t(`roles.${r}`)).join(" / ") })}</p>
        <p className="text-sm text-muted">{t("workspace.yourRole", { role: t(`roles.${user.role}`) })}</p>
        <Link href={homeFor(user.role)} className="btn-primary">{t("workspace.myPage")}</Link>
      </div>
    );
  }
  return <>{children(user)}</>;
}
