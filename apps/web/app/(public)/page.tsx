import Link from "next/link";
import { Suspense } from "react";
import { Activity, MessageSquareWarning, Phone, Satellite, ShieldCheck, Truck, type LucideIcon } from "lucide-react";
import { HomeSignals } from "@/components/home-signals";
import type { TKey } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";

const sources: { Icon: LucideIcon; title: TKey; text: TKey }[] = [
  { Icon: Satellite, title: "home.sources.satellite", text: "home.sources.satelliteText" },
  { Icon: MessageSquareWarning, title: "home.sources.people", text: "home.sources.peopleText" },
  { Icon: Truck, title: "home.sources.transport", text: "home.sources.transportText" },
  { Icon: Activity, title: "home.sources.air", text: "home.sources.airText" },
];

export default async function Home() {
  const { t } = await getI18n();
  return (
    <div className="mx-auto max-w-6xl px-0 sm:px-4 sm:pt-4">
      {/* Hero: a labelled illustration (not a real place) behind the one thing to do. */}
      <section aria-labelledby="home-title" className="home-hero relative isolate overflow-hidden sm:rounded-[28px]">
        <div className="relative z-10 max-w-[740px] px-5 pt-11 pb-48 sm:px-[5.7%] sm:py-16 md:pb-20">
          <span className="eyebrow-caps">{t("home.eyebrow")}</span>
          <h1 id="home-title" className="display mt-3 mb-5">{t("home.title1")}<br />{t("home.title2")}</h1>
          <p className="lede md:max-w-[520px]">{t("home.lede")}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/report" className="btn-signal btn-lg min-h-14 px-7">{t("common.report")}</Link>
            <Link href="/radar" className="btn-outline btn-lg min-h-14 px-6">{t("home.seeMap")}</Link>
          </div>
        </div>
        <span className="hero-dot right-[28%] top-[76%] md:right-[24%] md:top-[39%]" aria-hidden />
        <span className="hero-dot right-[12%] top-[86%] scale-70 md:top-[62%]" aria-hidden />
        <span className="absolute right-4 bottom-4 z-10 rounded-[10px] bg-surface/90 px-3 py-1.5 text-sm text-muted">{t("home.illustration")}</span>
      </section>

      <div className="space-y-12 px-4 pt-8 sm:px-0 md:space-y-16 md:pt-12">
        <a href="tel:199" className="flex min-h-16 items-center gap-3 rounded-[18px] border-[1.5px] border-line bg-surface p-4 text-ink hover:border-brand md:max-w-md">
          <Phone size={24} className="shrink-0 text-signal" aria-hidden />
          <span><strong className="block text-base text-brand-strong">{t("home.fireTitle")}</strong><span className="text-sm text-muted">{t("home.fireText")}</span></span>
        </a>

        <section aria-labelledby="home-signals" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="eyebrow-caps">{t("home.signalsEyebrow")}</span>
              <h2 id="home-signals" className="section-title">{t("home.signalsTitle")}</h2>
            </div>
            <Link href="/radar" className="text-base font-semibold text-brand underline-offset-4 hover:underline">{t("home.fullMap")}</Link>
          </div>
          <Suspense fallback={<div className="h-[340px] animate-pulse rounded-[24px] bg-surface-2" />}>
            <HomeSignals />
          </Suspense>
        </section>

        <section aria-labelledby="home-how-label home-how" className="grid gap-8 md:grid-cols-[1fr_1.1fr] md:gap-12">
          <div>
            <span id="home-how-label" className="eyebrow-caps">{t("home.howEyebrow")}</span>
            <h2 id="home-how" className="section-title">{t("home.howTitle1")}<br />{t("home.howTitle2")}</h2>
            <p className="lede">{t("home.howLede")} <Link href="/radar-analysis" className="font-semibold text-brand underline underline-offset-4">{t("home.howLink")}</Link></p>
          </div>
          <ul>
            {sources.map(({ Icon, title, text }) => (
              <li key={title} className="flex items-center gap-4 border-b border-line py-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-brand/40 text-brand" aria-hidden><Icon size={20} /></span>
                <h3 className="text-xl font-semibold text-brand-strong">{t(title)}</h3>
                <p className="ml-auto text-right text-base text-muted">{t(text)}</p>
              </li>
            ))}
          </ul>
        </section>

        <p className="flex gap-3 rounded-[22px] bg-brand-soft p-5 text-base text-brand-strong">
          <ShieldCheck size={22} className="mt-0.5 shrink-0" aria-hidden />
          <span>{t("home.privacy")}</span>
        </p>
      </div>
    </div>
  );
}
