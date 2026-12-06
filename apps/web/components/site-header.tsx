"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useHydrated } from "@/lib/use-hydrated";
import { homeFor } from "@/lib/lots";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";

const links = [
  { href: "/radar", label: "แผนที่เรดาร์" },
  { href: "/radar-analysis", label: "วิธีที่เราทำงาน" },
];

const WORK_LABEL = { staff: "เคาน์เตอร์", transporter: "รับ-ส่งล็อต", recycler: "รับ-ส่งล็อต", repairer: "คลังอะไหล่", admin: "ผู้ดูแล", officer: "เรดาร์เจ้าหน้าที่", citizen: "" } as const;

function NavLink({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`relative inline-flex min-h-12 items-center rounded-full px-3.5 text-base font-semibold transition hover:text-signal ${active ? "bg-brand-soft text-brand-strong" : "text-brand-strong/85"}`}
    >
      {label}
    </Link>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  const auth = useAuth();
  const hydrated = useHydrated();
  const user = hydrated ? auth.user : null;
  const loading = !hydrated || auth.loading;

  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-bg/95 backdrop-blur-xl print:hidden">
      <div className="mx-auto flex h-[72px] max-w-6xl items-center gap-4 px-4 lg:gap-6">
        <Link href="/" className="flex items-center gap-2.5 font-semibold" aria-label="Over-Loop หน้าแรก">
          <Logo size={30} />
          <span className="hidden leading-tight min-[400px]:block"><span className="block text-[22px] font-bold tracking-[-0.06em] text-brand-strong">OVER-<span className="text-signal">LOOP</span></span><span className="block text-sm text-muted">เรดาร์ขยะอันตราย</span></span>
        </Link>
        <nav className="hidden items-center gap-1 lg:flex" aria-label="เมนูหลัก">
          {links.map((l) => (
            <NavLink key={l.href} href={l.href} label={l.label} active={pathname.startsWith(l.href)} />
          ))}
          {user && user.role !== "citizen" && (
            <NavLink href={homeFor(user.role)} label={WORK_LABEL[user.role]} active={pathname.startsWith(homeFor(user.role))} />
          )}
          {user?.role === "admin" && <NavLink href="/desk" label="เรดาร์เจ้าหน้าที่" active={pathname.startsWith("/desk")} />}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle />
          <Link href="/report" className="btn-signal hidden whitespace-nowrap px-5 sm:inline-flex">แจ้งเหตุ</Link>
          {loading ? (
            <div className="h-12 w-28 animate-pulse rounded-2xl bg-surface-2" />
          ) : user ? (
            <button type="button" onClick={() => auth.logout()} className="btn-ghost whitespace-nowrap px-4">ออกจากระบบ</button>
          ) : (
            <Link href="/login" className="btn-secondary whitespace-nowrap px-4">เข้าสู่ระบบ</Link>
          )}
        </div>
      </div>
    </header>
  );
}
