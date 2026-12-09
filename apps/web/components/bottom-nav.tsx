"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BriefcaseBusiness, House, Info, LogIn, MapPinned, TriangleAlert, type LucideIcon } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useHydrated } from "@/lib/use-hydrated";
import { homeFor } from "@/lib/roles";
import { useT } from "@/lib/i18n/client";

/** Mobile navigation for the radar: report first, then the map. */
export function BottomNav() {
  const pathname = usePathname();
  const auth = useAuth();
  const t = useT();
  const user = useHydrated() ? auth.user : null;
  const work = user && user.role !== "citizen" ? (user.role === "admin" ? "/desk" : homeFor(user.role)) : null;

  const item = (href: string, label: string, Icon: LucideIcon, signal = false) => {
    const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
    return (
      <Link href={href} aria-current={active ? "page" : undefined}
        className={`flex min-h-16 flex-1 flex-col items-center justify-center gap-1 py-2 text-sm leading-tight font-medium transition ${
          signal ? "font-semibold text-signal" : active ? "font-semibold text-brand-strong" : "text-muted"}`}>
        <Icon size={24} strokeWidth={active || signal ? 2.2 : 1.75} aria-hidden />
        {label}
      </Link>
    );
  };

  return (
    <nav className={`fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden print:hidden ${
      /^\/desk(\/|$)/.test(pathname) ? "control-room" : ""}`} aria-label={t("nav.main")}>
      <div className="mx-auto flex max-w-md items-end">
        {item("/", t("nav.mobile.home"), House)}
        {item("/report", t("common.report"), TriangleAlert, true)}
        {item("/radar", t("nav.mobile.map"), MapPinned)}
        {item("/radar-analysis", t("nav.mobile.how"), Info)}
        {work ? item(work, t("nav.mobile.work"), BriefcaseBusiness) : item("/login", t("nav.mobile.login"), LogIn)}
      </div>
    </nav>
  );
}
