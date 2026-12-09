"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, ChartColumn, ChevronRight, FolderOpen, LayoutDashboard, LogOut, MapPinned, MessageSquareWarning, Radar, TriangleAlert, type LucideIcon } from "lucide-react";
import { useAuth } from "@/lib/auth";
import type { NewCounts, Role } from "@/lib/types";
import { useNewCounts } from "@/lib/use-new-counts";
import { useT } from "@/lib/i18n/client";
import type { TKey } from "@/lib/i18n";
import { LanguageToggle } from "./language-toggle";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";

type NavItem = { href: string; label: TKey; Icon: LucideIcon; roles: Role[]; badge?: keyof NewCounts };

const WORKSPACE: NavItem[] = [
  { href: "/desk/overview", label: "workspace.overview", Icon: ChartColumn, roles: ["officer", "admin"] },
  { href: "/desk", label: "workspace.radar", Icon: Radar, roles: ["officer", "admin"] },
  { href: "/desk/reports", label: "workspace.citizenReports", Icon: MessageSquareWarning, roles: ["officer", "admin"], badge: "reports" },
  { href: "/desk/cases", label: "workspace.cases", Icon: FolderOpen, roles: ["officer", "admin"], badge: "cases" },
  { href: "/admin", label: "workspace.admin", Icon: LayoutDashboard, roles: ["admin"] },
];

const SHARED: NavItem[] = [
  { href: "/radar", label: "workspace.map", Icon: MapPinned, roles: ["citizen", "officer", "admin"] },
  { href: "/report", label: "common.report", Icon: TriangleAlert, roles: ["citizen", "officer", "admin"] },
];

// "/desk" must not light up on /desk/cases (or the overview): the radar is active on its own pages only.
const isActive = (pathname: string, href: string) =>
  pathname === href || (pathname.startsWith(`${href}/`) && !(href === "/desk" && /^\/desk\/(cases|reports|overview)/.test(pathname)));

/** Sidebar links for a role; the current page gets aria-current. */
export function WorkspaceNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const t = useT();
  const counts = useNewCounts(role === "officer" || role === "admin");
  const link = ({ href, label, Icon, badge }: NavItem) => {
    const active = isActive(pathname, href);
    const n = badge && counts ? counts[badge] : 0;
    return (
      <Link key={href} href={href} aria-current={active ? "page" : undefined}
        className={`flex min-h-12 items-center gap-3 rounded-[10px] px-3 py-2.5 text-base font-medium transition ${
          active ? "bg-sidebar-ink font-semibold text-sidebar" : "text-sidebar-ink hover:bg-sidebar-active"
        }`}>
        <Icon size={18} aria-hidden /> {t(label)}
        {n > 0 && <>{" "}<span className="ml-auto rounded-full bg-signal px-2 py-0.5 text-xs font-bold text-on-brand">{t("workspace.newBadge", { n: n > 99 ? "99+" : n })}</span></>}
      </Link>
    );
  };
  return (
    <nav className="space-y-6" aria-label={t("workspace.area")}>
      <div className="space-y-1">
        <p className="px-3 pb-1 text-sm font-semibold text-sidebar-muted">{t("workspace.mine")}</p>
        {WORKSPACE.filter((i) => i.roles.includes(role)).map(link)}
      </div>
      <div className="space-y-1">
        <p className="px-3 pb-1 text-sm font-semibold text-sidebar-muted">{t("workspace.general")}</p>
        {SHARED.filter((i) => i.roles.includes(role)).map(link)}
      </div>
    </nav>
  );
}

const CRUMB: [string, TKey][] = [
  ["/desk/overview", "workspace.overview"],
  ["/desk/cases", "workspace.cases"],
  ["/desk/reports", "workspace.citizenReports"],
  ["/desk", "workspace.crumbDesk"],
  ["/admin", "workspace.admin"],
];

/** Dark-green sidebar + breadcrumb top bar for officers and admins. */
export function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const t = useT();
  const crumb = t(CRUMB.find(([p]) => pathname.startsWith(p))?.[1] ?? "workspace.area");
  const demo = process.env.NEXT_PUBLIC_AUTH_MODE !== "supabase";
  // Officer desk pages are a dark control room (globals.css .control-room); other workspaces follow the theme.
  const room = pathname === "/desk" || pathname.startsWith("/desk/");

  return (
    <div className={`min-h-dvh lg:grid lg:grid-cols-[248px_1fr] ${room ? "control-room" : ""}`}>
      <aside className="hidden flex-col justify-between bg-sidebar p-4 text-sidebar-ink lg:sticky lg:top-0 lg:flex lg:h-dvh print:hidden">
        <div className="space-y-8">
          <Link href="/" className="flex items-center gap-3 px-2 pt-1">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/10"><Logo size={26} /></span>
            <span className="leading-tight">
              <span className="block text-lg font-bold text-white">Over-Loop</span>
              <span className="block text-sm text-sidebar-muted">{t("common.brandTagline")}</span>
            </span>
          </Link>
          {user && <WorkspaceNav role={user.role} />}
        </div>
        <div className="space-y-3 border-t border-white/10 px-2 pt-4 text-sm">
          <p className="text-sm text-sidebar-muted">{t("workspace.aiNote")}</p>
          {user && (
            <div className="flex items-center justify-between gap-2 rounded-[10px] bg-white/5 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-white">{user.display_name || user.email || user.phone || t(`roles.${user.role}`)}</span>
                <span className="block text-sm text-sidebar-muted">{t(`roles.${user.role}`)}</span>
              </span>
              <button type="button" onClick={() => logout()} className="grid h-12 w-12 place-items-center rounded-lg text-sidebar-muted hover:bg-white/10 hover:text-white" aria-label={t("common.logout")}>
                <LogOut size={20} aria-hidden />
              </button>
            </div>
          )}
        </div>
      </aside>

      <div className="min-w-0">
        <div className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-bg/90 px-4 backdrop-blur-md md:px-8 print:hidden">
          <Link href="/" className="flex items-center gap-2 font-bold lg:hidden" aria-label={t("common.homeLink")}><Logo size={26} /></Link>
          <nav aria-label={t("workspace.crumbs")} className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
            <Link href="/" className="hidden whitespace-nowrap hover:text-ink sm:inline">Over-Loop</Link>
            <ChevronRight size={14} aria-hidden className="hidden sm:block" />
            <span className="truncate font-medium text-ink">{crumb}</span>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {demo && <span className="badge-neutral whitespace-nowrap" title={t("workspace.demo")}><span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden /> <span className="sr-only sm:not-sr-only">{t("workspace.demo")}</span></span>}
            {user && <span className="hidden items-center gap-1.5 text-sm text-muted sm:flex"><Building2 size={14} aria-hidden /> {t(`roles.${user.role}`)}</span>}
            <LanguageToggle />
            {!room && <ThemeToggle />}
          </div>
        </div>
        <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 pb-28 md:px-8 lg:pb-12 print:p-0">{children}</main>
      </div>
    </div>
  );
}
