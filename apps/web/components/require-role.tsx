"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { homeFor, ROLE_LABEL } from "@/lib/lots";
import type { Role, User } from "@/lib/types";

/** Renders children(user) only for the given roles; sends guests to login. */
export function RequireRole({ roles, children }: { roles: Role[]; children: (user: User) => React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [loading, user, router, pathname]);

  if (loading || !user) return <div className="h-72 animate-pulse rounded-2xl bg-surface-2" />;
  if (!roles.includes(user.role)) {
    return (
      <div className="card space-y-3 p-6 text-center">
        <p className="font-semibold">หน้านี้สำหรับ{roles.map((r) => ROLE_LABEL[r]).join(" / ")}</p>
        <p className="text-sm text-muted">บัญชีของคุณเป็น{ROLE_LABEL[user.role]}</p>
        <Link href={homeFor(user.role)} className="btn-primary">ไปหน้าของฉัน</Link>
      </div>
    );
  }
  return <>{children(user)}</>;
}
