"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { targetHref, targetTitle } from "@/lib/desk";
import { intlLocale, type T, type TKey } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";
import type { Overview, OverviewWeek } from "@/lib/types";

/** Sources shown as their own series; everything else folds into "other". */
export const SOURCES = ["hotspot", "air_anomaly", "report", "satellite_change", "other"] as const;
export type Source = (typeof SOURCES)[number];

// Validated for the dark control-room surface (#121c23): adjacent pairs pass CVD and contrast checks.
export const SOURCE_COLOR: Record<Source, string> = {
  hotspot: "#d95926",
  air_anomaly: "#3987e5",
  report: "#c98500",
  satellite_change: "#9085e9",
  other: "#8b98a3",
};
const CASES_COLOR = "#5fc3c9";

/** Signal counts per source, with unknown kinds summed into "other". */
export function bySource(counts: Record<string, number>): Record<Source, number> {
  const out = { hotspot: 0, air_anomaly: 0, report: 0, satellite_change: 0, other: 0 } as Record<Source, number>;
  for (const [k, n] of Object.entries(counts)) out[(SOURCES as readonly string[]).includes(k) ? (k as Source) : "other"] += n;
  return out;
}

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

/** Hours as "N ชม." under two days, else "N วัน" (one decimal). */
export function duration(hours: number | null, t: T): string {
  if (hours === null) return t("overview.noData");
  if (hours < 48) return t("overview.hours", { n: Math.round(hours) });
  return t("overview.days", { n: Math.round((hours / 24) * 10) / 10 });
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat-card">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-bold tabular-nums">{value}</dd>
      {sub && <dd className="mt-1 text-sm text-muted">{sub}</dd>}
    </div>
  );
}

const W = 600, H = 170, PAD_L = 32, PAD_B = 22, PAD_T = 8;

function niceMax(n: number) {
  if (n <= 4) return 4;
  const step = Math.pow(10, Math.floor(Math.log10(n)));
  return Math.ceil(n / step) * step;
}

/** Bars per week. Series stack bottom-up in a fixed order with a 2 px gap; each bar has a native tooltip. */
function WeekBars({ weeks, series, label, alt, weekLabel }: {
  weeks: OverviewWeek[];
  series: { key: string; name: string; color: string; value: (w: OverviewWeek) => number }[];
  label: string; alt: string; weekLabel: (w: OverviewWeek) => string;
}) {
  const totals = weeks.map((w) => series.reduce((a, s) => a + s.value(w), 0));
  const max = niceMax(Math.max(0, ...totals));
  const plotH = H - PAD_T - PAD_B;
  const slot = (W - PAD_L) / Math.max(1, weeks.length);
  const bw = Math.min(28, slot * 0.6);
  const y = (v: number) => PAD_T + plotH - (v / max) * plotH;
  return (
    <figure className="space-y-2">
      <figcaption className="text-base font-semibold">{label}</figcaption>
      {series.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted" aria-hidden>
          {series.map((s) => <li key={s.key} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />{s.name}</li>)}
        </ul>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={alt} className="h-auto w-full text-muted">
        {[0, max / 2, max].map((v) => (
          <g key={v}>
            <line x1={PAD_L} x2={W} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.2} strokeWidth={1} />
            <text x={PAD_L - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="currentColor">{v}</text>
          </g>
        ))}
        {weeks.map((w, i) => {
          const x = PAD_L + i * slot + (slot - bw) / 2;
          let acc = 0;
          const tip = `${weekLabel(w)}: ${series.map((s) => `${s.name} ${s.value(w)}`).join(", ")}`;
          return (
            <g key={w.start}>
              <title>{tip}</title>
              <rect x={PAD_L + i * slot} y={PAD_T} width={slot} height={plotH} fill="transparent" />
              {series.map((s) => {
                const v = s.value(w);
                if (v <= 0) return null;
                const top = y(acc + v), bottom = y(acc);
                acc += v;
                const h = Math.max(1, bottom - top - 2); // 2 px surface gap between stacked segments
                return <rect key={s.key} x={x} y={top} width={bw} height={h} rx={2} fill={s.color} />;
              })}
              {(i % 2 === weeks.length % 2 || i === weeks.length - 1) && (
                <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="currentColor">{w.start.slice(8, 10)}/{w.start.slice(5, 7)}</text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export function ProvinceOverview({ isAdmin = false }: { isAdmin?: boolean }) {
  const { t, locale } = useI18n();
  const [province, setProvince] = useState("");
  const [data, setData] = useState<Overview | null>(null);
  const [provinces, setProvinces] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const q = isAdmin && province ? `?province=${encodeURIComponent(province)}` : "";
    api<Overview>(`/radar/overview${q}`).then((o) => {
      if (!live) return;
      setData(o);
      if (o.provinces?.length) setProvinces(o.provinces);
    }, (e: Error) => live && setError(e.message));
    return () => { live = false; };
  }, [isAdmin, province]);

  if (error) return <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>;
  if (!data) return <div className="h-96 animate-pulse rounded-[20px] bg-surface-2" />;

  const s7 = bySource(data.signals_7d), s30 = bySource(data.signals_30d);
  const kindName = (k: Source) => t(`overview.kind.${k}` as TKey);
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(intlLocale(locale), { day: "numeric", month: "short" });
  const weekLabel = (w: OverviewWeek) => t("overview.weekOf", { date: dateFmt(`${w.start}T00:00:00+07:00`) });
  const signalSeries = SOURCES.map((k) => ({ key: k, name: kindName(k), color: SOURCE_COLOR[k], value: (w: OverviewWeek) => bySource(w.signals)[k] }));
  const weekTotals = data.weeks.map((w) => sum(w.signals));
  const caseTotals = data.weeks.map((w) => w.cases_opened);
  const openNow = (data.open_cases.open ?? 0) + (data.open_cases.inspecting ?? 0);
  const { todo } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-base text-muted">
          {data.province ? t("overview.scope", { province: data.province }) : t("overview.allProvinces")} · {t("overview.updated", { date: new Date(data.generated_at).toLocaleString(intlLocale(locale), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) })}
        </p>
        {isAdmin && (
          <label className="flex items-center gap-2 text-base">
            {t("overview.province")}
            <select className="input w-auto" value={province} onChange={(e) => setProvince(e.target.value)}>
              <option value="">{t("overview.allProvinces")}</option>
              {(provinces.includes(province) || !province ? provinces : [province, ...provinces]).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
        )}
      </div>

      <section aria-labelledby="ov-kpis" className="space-y-3">
        <h2 id="ov-kpis" className="sr-only">{t("overview.kpis")}</h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label={t("overview.signals7")} value={String(sum(s7))} />
          <Kpi label={t("overview.signals30")} value={String(sum(s30))} />
          <Kpi label={t("overview.openCases")} value={String(openNow)} sub={t("overview.openCasesSub", { open: data.open_cases.open ?? 0, inspecting: data.open_cases.inspecting ?? 0 })} />
          <Kpi label={t("overview.closed30")} value={String(data.closed_30d)} />
          <Kpi label={t("overview.foundRate")} value={data.found_rate_pct === null ? t("overview.noResults") : `${data.found_rate_pct}%`}
            sub={t("overview.foundRateSub", { found: data.found_30d, notFound: data.not_found_30d })} />
          <Kpi label={t("overview.toCase")} value={duration(data.median_hours_to_case, t)} sub={t("overview.medianSub")} />
          <Kpi label={t("overview.toVisit")} value={duration(data.median_hours_to_visit, t)} sub={t("overview.medianSub")} />
        </dl>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <section aria-labelledby="ov-trend" className="space-y-4 rounded-[16px] border border-line bg-surface p-4">
            <h2 id="ov-trend" className="text-lg font-bold">{t("overview.trend")}</h2>
            <WeekBars weeks={data.weeks} series={signalSeries} label={t("overview.trendSignals")} weekLabel={weekLabel}
              alt={t("overview.trendSignalsAlt", { total: weekTotals.reduce((a, b) => a + b, 0), last: weekTotals.at(-1) ?? 0 })} />
            <WeekBars weeks={data.weeks} label={t("overview.trendCases")} weekLabel={weekLabel}
              series={[{ key: "cases", name: t("overview.cases"), color: CASES_COLOR, value: (w) => w.cases_opened }]}
              alt={t("overview.trendCasesAlt", { total: caseTotals.reduce((a, b) => a + b, 0), last: caseTotals.at(-1) ?? 0 })} />
            <details>
              <summary className="cursor-pointer text-base font-semibold text-brand">{t("overview.showTable")}</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead><tr className="text-left text-muted">
                    <th scope="col" className="py-1 pr-3 font-medium">{t("overview.weekOf", { date: "" }).trim()}</th>
                    {SOURCES.map((k) => <th key={k} scope="col" className="py-1 pr-3 font-medium">{kindName(k)}</th>)}
                    <th scope="col" className="py-1 pr-3 font-medium">{t("overview.total")}</th>
                    <th scope="col" className="py-1 font-medium">{t("overview.cases")}</th>
                  </tr></thead>
                  <tbody>
                    {data.weeks.map((w, i) => {
                      const b = bySource(w.signals);
                      return <tr key={w.start} className="border-t border-line">
                        <th scope="row" className="py-1 pr-3 text-left font-normal">{dateFmt(`${w.start}T00:00:00+07:00`)}</th>
                        {SOURCES.map((k) => <td key={k} className="py-1 pr-3">{b[k]}</td>)}
                        <td className="py-1 pr-3 font-semibold">{weekTotals[i]}</td>
                        <td className="py-1">{w.cases_opened}</td>
                      </tr>;
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          </section>

          <section aria-labelledby="ov-source" className="space-y-3 rounded-[16px] border border-line bg-surface p-4">
            <h2 id="ov-source" className="text-lg font-bold">{t("overview.bySource")}</h2>
            {sum(s30) === 0 ? <p className="text-base text-muted">{t("overview.noSignals")}</p> : (
              <table className="w-full text-base tabular-nums">
                <thead><tr className="text-left text-sm text-muted">
                  <th scope="col" className="py-1 font-medium">{t("overview.source")}</th>
                  <th scope="col" className="py-1 text-right font-medium">{t("overview.last7")}</th>
                  <th scope="col" className="py-1 text-right font-medium">{t("overview.last30")}</th>
                </tr></thead>
                <tbody>
                  {SOURCES.filter((k) => s30[k] > 0 || s7[k] > 0).map((k) => (
                    <tr key={k} className="border-t border-line">
                      <th scope="row" className="py-1.5 text-left font-normal"><span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: SOURCE_COLOR[k] }} aria-hidden />{kindName(k)}</th>
                      <td className="py-1.5 text-right">{s7[k]}</td>
                      <td className="py-1.5 text-right">{s30[k]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <section aria-labelledby="ov-todo" className="space-y-4 self-start rounded-[16px] border border-line bg-surface p-4">
          <h2 id="ov-todo" className="text-lg font-bold">{t("overview.todo")}</h2>
          <div className="space-y-2">
            <h3 className="text-base font-semibold">{todo.new_reports_count > 0 ? t("overview.todoNewReports", { n: todo.new_reports_count }) : t("overview.todoNewReportsNone")}</h3>
            {todo.new_reports.length > 0 && (
              <ul className="space-y-1 text-sm text-muted">
                {todo.new_reports.map((r) => <li key={r.code}><span className="mono-code">{r.code}</span> · {r.district} · {dateFmt(r.created_at)}</li>)}
              </ul>
            )}
            {todo.new_reports_count > 0 && <Link href="/desk/reports" className="text-base font-semibold text-brand underline-offset-4 hover:underline">{t("overview.todoOpenReports")}</Link>}
          </div>
          <div className="space-y-2 border-t border-line pt-3">
            <h3 className="text-base font-semibold">{t("overview.todoWaiting")}</h3>
            {todo.waiting_cases.length === 0 ? <p className="text-sm text-muted">{t("overview.todoWaitingNone")}</p> : (
              <ul className="space-y-1">
                {todo.waiting_cases.map((c) => (
                  <li key={c.code}><Link href={`/desk/cases/${c.code}`} className="flex min-h-11 flex-col justify-center rounded-[10px] px-2 hover:bg-surface-2">
                    <span className="mono-code font-semibold">{c.code}</span>
                    <span className="text-sm text-muted">{t("overview.todoWaitingLine", { days: c.days, province: c.province })}</span>
                  </Link></li>
                ))}
              </ul>
            )}
          </div>
          <div className="space-y-2 border-t border-line pt-3">
            <h3 className="text-base font-semibold">{t("overview.todoHigh")}</h3>
            {todo.high_targets.length === 0 ? <p className="text-sm text-muted">{t("overview.todoHighNone")}</p> : (
              <ul className="space-y-1">
                {todo.high_targets.map((tg) => (
                  <li key={tg.key}><Link href={targetHref(tg.key)} className="flex min-h-11 flex-col justify-center rounded-[10px] px-2 hover:bg-surface-2">
                    <span className="font-semibold">{targetTitle(tg, t)}</span>
                    <span className="text-sm text-muted">{t("overview.todoHighLine", { score: tg.score, n: tg.signal_count })}</span>
                  </Link></li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      <p className="text-sm text-muted">{t("overview.note")}</p>
    </div>
  );
}
