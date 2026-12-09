import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { tTh, type T } from "@/lib/i18n";

/**
 * Page title block. Step pages (the 3-step citizen path) show a back button and
 * "ขั้นที่ N จาก 3" over the title; other pages show a short Thai kicker.
 */
export function PageHeader({
  kicker,
  title,
  description,
  actions,
  step,
  back,
  t = tTh,
}: {
  kicker: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  step?: 1 | 2 | 3;
  back?: string;
  /** Pass the page's t (server: getI18n, client: useT); Thai when left out. */
  t?: T;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5 md:pb-7">
      <div className="flex min-w-0 items-start gap-2">
        {back && (
          <Link href={back} aria-label={t("common.back")} className="-ml-2 grid h-12 w-12 shrink-0 place-items-center rounded-[12px] text-brand-strong hover:bg-surface-2">
            <ChevronLeft size={26} aria-hidden />
          </Link>
        )}
        <div className="min-w-0 space-y-1">
          <p className="kicker">{step ? t("common.stepOf", { n: step }) : kicker}</p>
          <h1 className="text-[28px] leading-tight font-bold tracking-tight text-brand-strong md:text-[34px]">{title}</h1>
          {description && <p className="max-w-2xl leading-relaxed text-muted">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
