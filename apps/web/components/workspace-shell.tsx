"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, ChevronRight, FolderOpen, IdCard, LayoutDashboard, LogOut, MapPin, MessageSquareWarning, Radar, ReceiptText, Route, Truck, Wrench, type LucideIcon } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/lots";
import type { Role } from "@/lib/types";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";

type NavItem = { href: string; label: string; Icon: LucideIcon; roles: Role[] };

const WORKSPACE: NavItem[] = [
  { href: "/desk", label: "เรดาร์", Icon: Radar, roles: ["officer", "admin"] },
  { href: "/desk/reports", label: "เรื่องจากประชาชน", Icon: MessageSquareWarning, roles: ["officer", "admin"] },
  { href: "/desk/cases", label: "เคส", Icon: FolderOpen, roles: ["officer", "admin"] },
  { href: "/admin", label: "ศูนย์ควบคุม", Icon: LayoutDashboard, roles: ["admin"] },
  { href: "/staff", label: "เคาน์เตอร์รับของ", Icon: ReceiptText, roles: ["staff", "admin"] },
  { href: "/chain", label: "รับ-ส่งล็อต", Icon: Truck, roles: ["transporter", "recycler", "admin"] },
  { href: "/parts", label: "คลังอะไหล่", Icon: Wrench, roles: ["repairer", "admin"] },
];

const SHARED: NavItem[] = [
  { href: "/tracking", label: "ติดตามรหัส", Icon: Route, roles: ["staff", "admin", "transporter", "recycler", "repairer", "citizen"] },
  { href: "/drop-points", label: "แผนที่จุดรับ", Icon: MapPin, roles: ["staff", "admin", "transporter", "recycler", "repairer", "citizen"] },
  { href: "/me", label: "บัตรของฉัน", Icon: IdCard, roles: ["staff", "admin", "transporter", "recycler", "repairer", "citizen"] },
];

// "/desk" must not light up on /desk/cases: the radar is active on its own pages only.
const isActive = (pathname: string, href: string) =>
  pathname === href || (pathname.startsWith(`${href}/`) && !(href === "/desk" && /^\/desk\/(cases|reports)/.test(pathname)));

/** Sidebar links for a role; the current page gets aria-current. */
export function WorkspaceNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const link = ({ href, label, Icon }: NavItem) => {
    const active = isActive(pathname, href);
    return (
      <Link key={href} href={href} aria-current={active ? "page" : undefined}
        className={`flex min-h-12 items-center gap-3 rounded-[10px] px-3 py-2.5 text-base font-medium transition ${
          active ? "bg-sidebar-ink font-semibold text-sidebar" : "text-sidebar-ink hover:bg-sidebar-active"
        }`}>
        <Icon size={18} aria-hidden /> {label}
      </Link>
    );
  };
  return (
    <nav className="space-y-6" aria-label="พื้นที่ทำงาน">
      <div className="space-y-1">
        <p className="px-3 pb-1 text-sm font-semibold text-sidebar-muted">งานของฉัน</p>
        {WORKSPACE.filter((i) => i.roles.includes(role)).map(link)}
      </div>
      <div className="space-y-1">
        <p className="px-3 pb-1 text-sm font-semibold text-sidebar-muted">หน้าทั่วไป</p>
        {SHARED.filter((i) => i.roles.includes(role)).map(link)}
      </div>
    </nav>
  );
}

const CRUMB: [string, string][] = [
  ["/desk/cases", "เคส"],
  ["/desk/reports", "เรื่องจากประชาชน"],
  ["/desk", "เรดาร์เจ้าหน้าที่"],
  ["/staff/intakes", "พิมพ์ป้ายสินค้า"],
  ["/staff/lots", "ป้ายล็อต (Waste Tag)"],
  ["/staff", "เคาน์เตอร์รับของ"],
  ["/parts", "คลังอะไหล่"],
  ["/chain", "รับ-ส่งล็อต"],
  ["/admin", "ศูนย์ควบคุม"],
];

/** Dark-green sidebar + breadcrumb top bar for staff, transporters, recyclers and admins. */
export function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const crumb = CRUMB.find(([p]) => pathname.startsWith(p))?.[1] ?? "พื้นที่ทำงาน";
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
              <span className="block text-sm text-sidebar-muted">เรดาร์ขยะอันตราย</span>
            </span>
          </Link>
          {user && <WorkspaceNav role={user.role} />}
        </div>
        <div className="space-y-3 border-t border-white/10 px-2 pt-4 text-sm">
          <p className="text-sm text-sidebar-muted">AI จัดลำดับ เจ้าหน้าที่ตัดสิน</p>
          {user && (
            <div className="flex items-center justify-between gap-2 rounded-[10px] bg-white/5 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-white">{user.display_name || user.member_code}</span>
                <span className="block text-sm text-sidebar-muted">{ROLE_LABEL[user.role]}</span>
              </span>
              <button type="button" onClick={() => logout()} className="grid h-12 w-12 place-items-center rounded-lg text-sidebar-muted hover:bg-white/10 hover:text-white" aria-label="ออกจากระบบ">
                <LogOut size={20} aria-hidden />
              </button>
            </div>
          )}
        </div>
      </aside>

      <div className="min-w-0">
        <div className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-bg/90 px-4 backdrop-blur-md md:px-8 print:hidden">
          <Link href="/" className="flex items-center gap-2 font-bold lg:hidden" aria-label="Over-Loop หน้าแรก"><Logo size={26} /></Link>
          <nav aria-label="ตำแหน่งหน้า" className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
            <Link href="/" className="hover:text-ink">Over-Loop</Link>
            <ChevronRight size={14} aria-hidden />
            <span className="truncate font-medium text-ink">{crumb}</span>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {demo && <span className="badge-neutral"><span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden /> โหมดทดลอง</span>}
            {user && <span className="hidden items-center gap-1.5 text-sm text-muted sm:flex"><Building2 size={14} aria-hidden /> {ROLE_LABEL[user.role]}</span>}
            {!room && <ThemeToggle />}
          </div>
        </div>
        <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 pb-28 md:px-8 lg:pb-12 print:p-0">{children}</main>
      </div>
    </div>
  );
}
