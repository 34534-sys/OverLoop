import Link from "next/link";
import { Radar } from "lucide-react";
import { getPublicRadar } from "@/lib/server-api";
import { provinceRows } from "@/lib/signals";
import { SignalMapLazy } from "./signal-map-lazy";
import { SignalLegend } from "./signal-legend";
import { intlLocale } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";

const RANGES = [7, 30, 90] as const;
type Search = Promise<Record<string, string | string[] | undefined>>;

/** The page body reads the request (range) and the API, so it streams inside Suspense. */
export async function RadarBody({ searchParams }: { searchParams: Search }) {
  const raw = Number((await searchParams).days);
  const days = (RANGES as readonly number[]).includes(raw) ? raw : 30;
  const [map, { t, locale }] = await Promise.all([getPublicRadar(days), getI18n()]);
  const nf = new Intl.NumberFormat(intlLocale(locale));

  const total = map ? map.provinces.reduce((n, p) => n + p.cells, 0) : 0;
  const closed = map ? map.provinces.reduce((n, p) => n + p.closed, 0) : 0;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-10">
      <header className="pt-8 pb-6 md:pt-12 md:pb-8">
        <span className="eyebrow-caps">{t("radar.eyebrow")}</span>
        <h1 className="mt-2 mb-3 text-[38px] leading-[1.13] font-bold tracking-[-0.05em] text-brand-strong md:text-[56px]">{t("radar.title")}</h1>
        <p className="lede">{t("radar.lede")}</p>
      </header>
      <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <section aria-label={t("radar.mapRegion")} className="space-y-3">
          {map === null ? (
            <div className="card space-y-2 p-8 text-center" role="status">
              <span className="icon-tile mx-auto h-14 w-14"><Radar size={28} aria-hidden /></span>
              <p className="text-lg font-semibold">{t("radar.down")}</p>
              <p className="text-base text-muted">{t("radar.downText")}</p>
            </div>
          ) : (
            <>
              <div className="h-[420px] overflow-hidden rounded-[24px] border border-line md:h-[600px]"><SignalMapLazy cells={map.cells} height={600} /></div>
              {map.cells.length === 0 && <p className="text-sm text-muted" role="status">{t("radar.empty", { days })}</p>}
            </>
          )}
          <SignalLegend t={t} />
          <p className="text-sm"><Link href="/fire-smoke" className="text-brand underline">{locale === "en" ? "Check smoke, fire and waste in a photo" : "ตรวจควัน ไฟ และกองขยะในภาพ"}</Link></p>
          <p className="rounded-r-[10px] border-l-4 border-signal bg-signal-soft p-3 text-sm text-ink">{t("radar.caution")}</p>
        </section>
        <aside className="space-y-6 rounded-[24px] bg-surface p-5 shadow-[0_15px_40px_rgb(16_46_32/6%)] md:p-7">
          <div role="group" aria-label={t("radar.range")} className="grid grid-cols-3 rounded-full bg-surface-2 p-1">
            {RANGES.map((d) => (
              <Link key={d} href={`/radar?days=${d}`} aria-current={d === days ? "page" : undefined}
                className={`flex min-h-11 items-center justify-center rounded-full text-base font-semibold ${d === days ? "bg-brand text-on-brand" : "text-muted"}`}>
                {t("radar.days", { n: d })}
              </Link>
            ))}
          </div>
          {map && (
            <section aria-labelledby="radar-summary">
              <span id="radar-summary" className="eyebrow-caps">{t("radar.summary", { days })}</span>
              <dl className="mt-3 grid grid-cols-3 gap-4">
                {[[total, t("radar.statSignals")], [map.provinces.length, t("radar.statProvinces")], [closed, t("radar.statClosed")]].map(([n, label]) => (
                  <div key={label} className="flex flex-col-reverse border-t border-line pt-2">
                    <dt className="text-sm text-muted">{label}</dt>
                    <dd className="text-[34px] leading-tight font-bold text-brand-strong tabular-nums md:text-[40px]">{nf.format(Number(n))}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {map && map.provinces.length > 0 && (
            <table className="w-full text-base">
              <caption className="mb-2 text-left font-semibold text-brand-strong">{t("radar.byProvince")}</caption>
              <thead><tr className="border-b border-line text-sm text-muted"><th scope="col" className="py-2 text-left font-semibold">{t("radar.colProvince")}</th><th scope="col" className="py-2 text-right font-semibold">{t("radar.colPoints")}</th><th scope="col" className="py-2 text-right font-semibold">{t("radar.colClosed")}</th></tr></thead>
              <tbody>
                {provinceRows(map.provinces).slice(0, 15).map((p) => (
                  <tr key={p.province} className="border-b border-line/60">
                    <th scope="row" className="py-2 text-left font-normal">{p.province}<span className="mt-1 block h-1.5 rounded-full bg-signal/80" style={{ width: `${Math.max(p.share * 100, 6)}%` }} aria-hidden /></th>
                    <td className="py-2 text-right font-semibold text-brand-strong tabular-nums">{nf.format(p.cells)}</td>
                    <td className="py-2 text-right tabular-nums">{nf.format(p.closed)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-base text-muted">{t("radar.note")}</p>
          <Link href="/report" className="btn-signal btn-lg w-full">{t("radar.reportHere")}</Link>
        </aside>
      </div>
    </div>
  );
}
