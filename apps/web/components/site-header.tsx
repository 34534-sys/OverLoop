"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useHydrated } from "@/lib/use-hydrated";
import { homeFor } from "@/lib/roles";
import { useT } from "@/lib/i18n/client";
import type { TKey } from "@/lib/i18n";
import { LanguageToggle } from "./language-toggle";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";

const links: { href: string; label: TKey }[] = [
  { href: "/radar", label: "nav.radar" },
  { href: "/radar-analysis", label: "nav.how" },
];

const WORK_LABEL: Record<string, TKey | undefined> = {
  admin: "nav.work.admin", officer: "nav.work.officer",
};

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
  const t = useT();
  const work = user ? WORK_LABEL[user.role] : undefined;

  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-bg/95 backdrop-blur-xl print:hidden">
      <div className="mx-auto flex h-[72px] max-w-6xl items-center gap-4 px-4 lg:gap-6">
        <Link href="/" className="flex items-center gap-2.5 font-semibold" aria-label={t("common.homeLink")}>
          <Logo size={30} />
          <span className="hidden leading-tight min-[400px]:block"><span className="block text-[22px] font-bold tracking-[-0.06em] text-brand-strong">OVER-<span className="text-signal">LOOP</span></span><span className="block text-sm text-muted">{t("common.brandTagline")}</span></span>
        </Link>
        <nav className="hidden items-center gap-1 lg:flex" aria-label={t("nav.main")}>
          {links.map((l) => (
            <NavLink key={l.href} href={l.href} label={t(l.label)} active={pathname.startsWith(l.href)} />
          ))}
          {user && work && (
            <NavLink href={homeFor(user.role)} label={t(work)} active={pathname.startsWith(homeFor(user.role))} />
          )}
          {user?.role === "admin" && <NavLink href="/desk" label={t("nav.work.officer")} active={pathname.startsWith("/desk")} />}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
          <LanguageToggle />
          <ThemeToggle compact />
          <Link href="/report" className="btn-signal hidden whitespace-nowrap px-5 sm:inline-flex">{t("common.report")}</Link>
          {loading ? (
            <div className="h-12 w-28 animate-pulse rounded-2xl bg-surface-2" />
          ) : user ? (
            <button type="button" onClick={() => auth.logout()} className="btn-ghost whitespace-nowrap px-3 sm:px-4">{t("common.logout")}</button>
          ) : (
            <Link href="/login" className="btn-secondary whitespace-nowrap px-4">{t("common.login")}</Link>
          )}
        </div>
      </div>
    </header>
  );
}
