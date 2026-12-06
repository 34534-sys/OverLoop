import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { SiteHeader } from "@/components/site-header";

/** Public pages: top header + footer (and the global mobile bottom nav). */
export default function PublicLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      {/* Nav reads the URL (usePathname), so it streams in after the static shell. */}
      <Suspense fallback={<div className="h-[72px] border-b border-line bg-bg print:hidden" />}>
        <SiteHeader />
      </Suspense>
      <main className="flex-1 pb-28 lg:pb-10 print:p-0">{children}</main>
      <footer className="mt-16 hidden bg-sidebar py-6 text-base text-sidebar-ink lg:block print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-5 px-4">
          <p className="flex items-center gap-2 font-semibold"><Logo size={22} /> Over-Loop · เรดาร์ขยะอันตรายเพื่อชุมชน</p>
          <nav className="flex gap-6 text-sidebar-muted" aria-label="ลิงก์ท้ายเว็บ">
            <Link href="/radar" className="hover:text-sidebar-ink">แผนที่เรดาร์</Link>
            <Link href="/report" className="hover:text-sidebar-ink">แจ้งเหตุ</Link>
            <Link href="/radar-analysis" className="hover:text-sidebar-ink">วิธีที่เราทำงาน</Link>
          </nav>
          <p className="w-full text-sidebar-muted">AI ช่วยจัดลำดับเท่านั้น เจ้าหน้าที่เป็นผู้ตรวจและตัดสิน</p>
        </div>
      </footer>
    </>
  );
}
